from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Any
from uuid import UUID

from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

from app.core.config import settings

_TABLE_COLUMNS: dict[str, set[str]] = {
    "users": {"id", "google_sub", "email", "display_name", "avatar_url", "onboarded", "created_at", "updated_at"},
    "conversations": {
        "id",
        "user_id",
        "transcript",
        "summary",
        "messages",
        "duration_seconds",
        "tags",
        "index_status",
        "index_error",
        "persona_status",
        "indexed_at",
        "created_at",
        "updated_at",
    },
    "tasks": {
        "id",
        "user_id",
        "title",
        "description",
        "due_date",
        "priority",
        "status",
        "source_conversation_id",
        "created_at",
        "google_task_id",
        "google_tasklist_id",
        "google_tasklist_title",
        "google_updated_at",
        "last_synced_at",
        "sync_status",
        "source",
        "google_etag",
        "sync_error",
        "updated_at",
        "deleted_at",
    },
    "reminders": {"id", "user_id", "title", "body", "remind_at", "status", "source_conversation_id", "created_at"},
    "briefings": {"id", "user_id", "event_id", "brief_text", "attendees", "created_at"},
    "google_tokens": {
        "user_id",
        "access_token",
        "refresh_token",
        "scopes",
        "expiry",
        "enabled_calendar",
        "enabled_drive",
        "enabled_mail",
        "enabled_tasks",
        "tasks_selected_list_ids",
        "tasks_default_list_id",
        "tasks_last_synced_at",
        "tasks_last_sync_error",
        "created_at",
    },
    "pending_requests": {"id", "user_id", "kind", "payload", "expires_at"},
    "memory_profiles": {"user_id", "profile"},
    "memory_vectors": {"user_id", "kind", "id", "payload", "embedding", "created_at"},
    "workflows": {
        "id",
        "user_id",
        "status",
        "goal",
        "plan",
        "active_approval_id",
        "waiting_step_id",
        "error_summary",
        "lease_owner",
        "lease_expires_at",
        "cancel_requested",
        "expires_at",
        "created_at",
        "updated_at",
    },
    "workflow_steps": {
        "workflow_id",
        "step_id",
        "user_id",
        "step_order",
        "action",
        "args",
        "depends_on",
        "mode",
        "idempotency_key",
        "status",
        "attempts",
        "approval_id",
        "result_summary",
        "error_message",
        "created_at",
        "updated_at",
    },
}

_CONFLICT_KEYS: dict[str, tuple[str, ...]] = {
    "users": ("google_sub",),
    "conversations": ("id",),
    "tasks": ("id",),
    "reminders": ("id",),
    "briefings": ("id",),
    "google_tokens": ("user_id",),
    "pending_requests": ("id",),
    "memory_profiles": ("user_id",),
    "memory_vectors": ("user_id", "kind", "id"),
    "workflows": ("id",),
    "workflow_steps": ("workflow_id", "step_id"),
}

_JSONB_COLUMNS = {"attendees", "messages", "payload", "profile", "plan", "args", "result_summary"}
_VECTOR_COLUMNS = {"embedding"}


@dataclass
class QueryResult:
    data: list[dict[str, Any]]


def _validate_table(table: str) -> str:
    if table not in _TABLE_COLUMNS:
        raise ValueError(f"Unsupported table: {table}")
    return table


def _validate_column(table: str, col: str) -> str:
    if col not in _TABLE_COLUMNS[table]:
        raise ValueError(f"Unsupported column {col!r} for table {table!r}")
    return col


def _encode_value(col: str, val: Any) -> Any:
    if val is None:
        return None
    if col in _VECTOR_COLUMNS and isinstance(val, list):
        return "[" + ",".join(str(float(x)) for x in val) + "]"
    if col in _JSONB_COLUMNS:
        return Jsonb(val)
    if isinstance(val, UUID):
        return str(val)
    return val


def _normalize_row(row: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in row.items():
        if isinstance(v, UUID):
            out[k] = str(v)
        elif isinstance(v, datetime):
            out[k] = v.isoformat()
        elif isinstance(v, date):
            out[k] = v.isoformat()
        else:
            out[k] = v
    return out


class DatabaseService:
    _pool: ConnectionPool | None = None
    _pool_dsn: str | None = None

    @classmethod
    def get_pool(cls) -> ConnectionPool:
        if not settings.database_url:
            raise ValueError("DATABASE_URL must be set to use DatabaseService")
        if cls._pool is None or cls._pool_dsn != settings.database_url:
            if cls._pool is not None:
                cls._pool.close()
            cls._pool = ConnectionPool(
                conninfo=settings.database_url,
                min_size=0,
                max_size=5,
                max_idle=60,
                timeout=15.0,
                kwargs={"row_factory": dict_row, "autocommit": True, "connect_timeout": 10},
                open=True,
            )
            cls._pool_dsn = settings.database_url
        return cls._pool

    @classmethod
    def close_pool(cls) -> None:
        if cls._pool is not None:
            cls._pool.close()
            cls._pool = None
            cls._pool_dsn = None

    @classmethod
    def query(cls, query_sql: Any, params: tuple[Any, ...] | dict[str, Any] = ()) -> list[dict[str, Any]]:
        with cls.get_pool().connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query_sql, params)
                if cur.description is None:
                    return []
                return [_normalize_row(dict(row)) for row in cur.fetchall()]

    @classmethod
    def execute(cls, query_sql: Any, params: tuple[Any, ...] | dict[str, Any] = ()) -> None:
        with cls.get_pool().connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query_sql, params)

    @classmethod
    def upsert(cls, table: str, data: dict[str, Any] | list[dict[str, Any]]) -> QueryResult:
        _validate_table(table)
        rows = [data] if isinstance(data, dict) else list(data)
        if not rows:
            return QueryResult(data=[])

        conflict_cols = _CONFLICT_KEYS[table]
        results: list[dict[str, Any]] = []

        with cls.get_pool().connection() as conn:
            with conn.cursor() as cur:
                for row in rows:
                    cols = [_validate_column(table, k) for k in row.keys()]
                    placeholders = [
                        sql.SQL("%s::vector") if c in _VECTOR_COLUMNS else sql.SQL("%s")
                        for c in cols
                    ]
                    update_cols = [c for c in cols if c not in conflict_cols]
                    if update_cols:
                        set_clause = sql.SQL(", ").join(
                            sql.SQL("{col} = EXCLUDED.{col}").format(col=sql.Identifier(c))
                            for c in update_cols
                        )
                        conflict_action = sql.SQL("DO UPDATE SET {}").format(set_clause)
                    else:
                        conflict_action = sql.SQL("DO NOTHING")

                    stmt = sql.SQL(
                        "INSERT INTO {table} ({cols}) VALUES ({vals}) "
                        "ON CONFLICT ({conflict}) {action} RETURNING *"
                    ).format(
                        table=sql.Identifier(table),
                        cols=sql.SQL(", ").join(sql.Identifier(c) for c in cols),
                        vals=sql.SQL(", ").join(placeholders),
                        conflict=sql.SQL(", ").join(sql.Identifier(c) for c in conflict_cols),
                        action=conflict_action,
                    )
                    params = tuple(_encode_value(c, row[c]) for c in cols)
                    cur.execute(stmt, params)
                    fetched = cur.fetchall()
                    results.extend(_normalize_row(dict(r)) for r in fetched)

        return QueryResult(data=results)

    @classmethod
    def update(cls, table: str, id_val: Any, data: dict[str, Any], id_col: str = "id") -> QueryResult:
        _validate_table(table)
        _validate_column(table, id_col)
        if not data:
            existing = cls.get_by_id(table, id_val, id_col)
            return QueryResult(data=[existing] if existing else [])

        payload = dict(data)
        if table == "google_tokens":
            from app.core.crypto import encrypt_token

            for field in ("access_token", "refresh_token"):
                if field in payload and payload[field] is not None:
                    payload[field] = encrypt_token(str(payload[field]))

        cols = [_validate_column(table, k) for k in payload.keys()]
        assignments = sql.SQL(", ").join(
            sql.SQL("{col} = %s::vector" if c in _VECTOR_COLUMNS else "{col} = %s").format(
                col=sql.Identifier(c)
            )
            for c in cols
        )
        stmt = sql.SQL("UPDATE {table} SET {assignments} WHERE {id_col} = %s RETURNING *").format(
            table=sql.Identifier(table),
            assignments=assignments,
            id_col=sql.Identifier(id_col),
        )
        params = tuple(_encode_value(c, payload[c]) for c in cols) + (_encode_value(id_col, id_val),)
        rows = cls.query(stmt, params)
        return QueryResult(data=rows)

    @classmethod
    def select(
        cls,
        table: str,
        filters: dict[str, Any] | None = None,
        order_by: str | None = "created_at",
        descending: bool = True,
    ) -> QueryResult:
        _validate_table(table)
        parts = [sql.SQL("SELECT * FROM {table}").format(table=sql.Identifier(table))]
        params: list[Any] = []
        if filters:
            clauses = []
            for k, v in filters.items():
                _validate_column(table, k)
                clauses.append(sql.SQL("{col} = %s").format(col=sql.Identifier(k)))
                params.append(_encode_value(k, v))
            parts.append(sql.SQL("WHERE ") + sql.SQL(" AND ").join(clauses))

        if order_by and order_by in _TABLE_COLUMNS[table]:
            direction = sql.SQL("DESC") if descending else sql.SQL("ASC")
            parts.append(sql.SQL("ORDER BY {col} {dir}").format(col=sql.Identifier(order_by), dir=direction))

        stmt = sql.SQL(" ").join(parts)
        return QueryResult(data=cls.query(stmt, tuple(params)))

    @classmethod
    def get_by_id(cls, table: str, id_val: Any, id_col: str = "id") -> dict[str, Any] | None:
        res = cls.select(table, filters={id_col: id_val}, order_by=None)
        return res.data[0] if res.data else None

    @classmethod
    def delete(cls, table: str, id_val: Any, id_col: str = "id") -> QueryResult:
        _validate_table(table)
        _validate_column(table, id_col)
        stmt = sql.SQL("DELETE FROM {table} WHERE {id_col} = %s RETURNING *").format(
            table=sql.Identifier(table),
            id_col=sql.Identifier(id_col),
        )
        return QueryResult(data=cls.query(stmt, (_encode_value(id_col, id_val),)))

    @classmethod
    def sync_google_token(cls, user_id: str, data: dict[str, Any]) -> QueryResult:
        from app.core.crypto import encrypt_token

        payload = dict(data)
        for field in ("access_token", "refresh_token"):
            if field in payload and payload[field] is not None:
                payload[field] = encrypt_token(str(payload[field]))
        return cls.upsert("google_tokens", {"user_id": user_id, **payload})

    @classmethod
    def get_google_token(cls, user_id: str) -> dict[str, Any] | None:
        from app.core.crypto import decrypt_token

        row = cls.get_by_id("google_tokens", user_id, "user_id")
        if not row:
            return None
        out = dict(row)
        for field in ("access_token", "refresh_token"):
            if out.get(field) is not None:
                out[field] = decrypt_token(str(out[field]))
        return out
