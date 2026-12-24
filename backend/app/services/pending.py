from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID

from fastapi import HTTPException
from psycopg.types.json import Jsonb

from app.services.db import DatabaseService as DB


def reserve(user_id: UUID | str | None, kind: str, payload: dict) -> str:
    DB.execute(
        "DELETE FROM pending_requests WHERE expires_at < %s",
        (datetime.now(timezone.utc),),
    )
    rows = DB.query(
        "INSERT INTO pending_requests (user_id, kind, payload) "
        "VALUES (%s, %s, %s) RETURNING id",
        (str(user_id) if user_id is not None else None, kind, Jsonb(payload)),
    )
    return rows[0]["id"]


def consume(user_id: UUID | str | None, kind: str, request_id: UUID) -> dict:
    now = datetime.now(timezone.utc)
    if user_id is None:
        rows = DB.query(
            "DELETE FROM pending_requests "
            "WHERE id = %s AND kind = %s AND user_id IS NULL AND expires_at > %s "
            "RETURNING payload",
            (str(request_id), kind, now),
        )
    else:
        rows = DB.query(
            "DELETE FROM pending_requests "
            "WHERE id = %s AND kind = %s AND user_id = %s AND expires_at > %s "
            "RETURNING payload",
            (str(request_id), kind, str(user_id), now),
        )
    if not rows:
        raise HTTPException(400, "Request expired or already used")
    return rows[0]["payload"]
