"""Google Tasks API integration and two-way synchronization with Ring's PostgreSQL tasks."""
from __future__ import annotations

from datetime import date, datetime, timezone
import logging
import uuid
from typing import Any

from fastapi import HTTPException
from googleapiclient.errors import HttpError as GoogleHttpError

from app.core.config import settings
from app.services.db import DatabaseService as DB
from app.services.google_service import GoogleService

logger = logging.getLogger(__name__)

RING_DEFAULT_LIST_TITLE = "Ring"


def ring_status_to_google(status: str | None) -> str:
    return "completed" if status == "done" else "needsAction"


def google_status_to_ring(google_status: str | None, local_status: str | None = None) -> str:
    if google_status == "completed":
        return "done"
    if local_status == "in_progress":
        return "in_progress"
    return "todo"


def due_date_to_google(value: date | str | None) -> str | None:
    if not value:
        return None
    if isinstance(value, datetime):
        return f"{value.date().isoformat()}T00:00:00.000Z"
    if isinstance(value, date):
        return f"{value.isoformat()}T00:00:00.000Z"
    raw = str(value).strip()
    if not raw:
        return None
    day_part = raw[:10]
    date.fromisoformat(day_part)
    return f"{day_part}T00:00:00.000Z"


def google_due_to_date(value: str | None) -> str | None:
    if not value or not isinstance(value, str):
        return None
    day_part = value.strip()[:10]
    if len(day_part) != 10:
        return None
    try:
        return date.fromisoformat(day_part).isoformat()
    except ValueError:
        return None


def _parse_iso_dt(value: Any) -> datetime | None:
    if not value:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _safe_error_text(exc: Exception) -> str:
    if isinstance(exc, GoogleHttpError):
        status = getattr(getattr(exc, "resp", None), "status", None)
        if status in (401, 403):
            return "Google Tasks authorization denied. Reconnect in Apps."
        if status == 404:
            return "Google task or list was not found."
        if status == 429:
            return "Google Tasks rate limit reached. Retry shortly."
        return f"Google Tasks error (HTTP {status or 'unknown'})."
    if isinstance(exc, TimeoutError):
        return "Google Tasks request timed out."
    return "Could not reach Google Tasks."


def _is_not_found_error(exc: Exception) -> bool:
    return isinstance(exc, GoogleHttpError) and getattr(getattr(exc, "resp", None), "status", None) in (404, 410)


def _get_tasks_api(user_id: uuid.UUID, tasks_api: Any = None):
    if tasks_api is not None:
        return tasks_api
    return GoogleService(user_id).get_tasks_service()


def _fetch_remote_lists(api: Any) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    page_token: str | None = None
    while True:
        kwargs: dict[str, Any] = {"maxResults": 100}
        if page_token:
            kwargs["pageToken"] = page_token
        resp = api.tasklists().list(**kwargs).execute() or {}
        batch = resp.get("items") or []
        items.extend(it for it in batch if isinstance(it, dict) and it.get("id"))
        page_token = resp.get("nextPageToken")
        if not page_token:
            break
    return items


def _fetch_remote_tasks_for_list(api: Any, list_id: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    page_token: str | None = None
    while True:
        kwargs: dict[str, Any] = {
            "tasklist": list_id,
            "showCompleted": True,
            "showHidden": True,
            "showDeleted": True,
            "maxResults": 100,
        }
        if page_token:
            kwargs["pageToken"] = page_token
        resp = api.tasks().list(**kwargs).execute() or {}
        batch = resp.get("items") or []
        items.extend(it for it in batch if isinstance(it, dict) and it.get("id"))
        page_token = resp.get("nextPageToken")
        if not page_token:
            break
    return items


def _get_token_row(user_id: uuid.UUID) -> dict[str, Any] | None:
    if not settings.database_url:
        return None
    try:
        return DB.get_by_id("google_tokens", str(user_id), "user_id")
    except Exception:
        return None


def _update_token_task_meta(user_id: uuid.UUID, updates: dict[str, Any]) -> None:
    if not settings.database_url or not updates:
        return
    try:
        DB.update("google_tokens", str(user_id), updates, "user_id")
    except Exception:
        logger.warning("Failed to update google_tokens task metadata for user %s", user_id)


def ensure_default_ring_list(
    user_id: uuid.UUID,
    api: Any,
    remote_lists: list[dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    lists = list(remote_lists) if remote_lists is not None else _fetch_remote_lists(api)
    token_row = _get_token_row(user_id) or {}
    stored_default_id = token_row.get("tasks_default_list_id")

    by_id = {item["id"]: item for item in lists if item.get("id")}
    default_list = by_id.get(stored_default_id) if stored_default_id else None

    if default_list is None:
        default_list = next(
            (item for item in lists if str(item.get("title") or "").strip().lower() == RING_DEFAULT_LIST_TITLE.lower()),
            None,
        )

    if default_list is None:
        created = api.tasklists().insert(body={"title": RING_DEFAULT_LIST_TITLE}).execute()
        if isinstance(created, dict) and created.get("id"):
            default_list = created
            lists.append(created)

    if default_list and default_list.get("id"):
        updates: dict[str, Any] = {}
        if token_row.get("tasks_default_list_id") != default_list["id"]:
            updates["tasks_default_list_id"] = default_list["id"]
        selected = [lid for lid in (token_row.get("tasks_selected_list_ids") or []) if lid in {l["id"] for l in lists}]
        if not selected:
            updates["tasks_selected_list_ids"] = [default_list["id"]]
        if updates:
            _update_token_task_meta(user_id, updates)

    return default_list or {"id": "@default", "title": RING_DEFAULT_LIST_TITLE}, lists


def get_task_lists_with_state(user_id: uuid.UUID, *, tasks_api: Any = None) -> dict[str, Any]:
    api = _get_tasks_api(user_id, tasks_api)
    if not api:
        raise HTTPException(status_code=409, detail="Google Tasks not connected")

    default_list, remote_lists = ensure_default_ring_list(user_id, api)
    token_row = _get_token_row(user_id) or {}
    valid_ids = {item["id"] for item in remote_lists if item.get("id")}
    selected_ids = [lid for lid in (token_row.get("tasks_selected_list_ids") or []) if lid in valid_ids]
    if not selected_ids and default_list.get("id"):
        selected_ids = [default_list["id"]]
    selected_set = set(selected_ids)

    formatted = [
        {
            "id": item["id"],
            "title": item.get("title") or "Untitled list",
            "updated": item.get("updated"),
            "selected": item["id"] in selected_set,
            "is_default": item["id"] == default_list.get("id"),
        }
        for item in remote_lists
    ]
    return {
        "lists": formatted,
        "selected_list_ids": selected_ids,
        "default_list_id": default_list.get("id"),
    }


def create_google_task_list(user_id: uuid.UUID, title: str, *, tasks_api: Any = None) -> dict[str, Any]:
    clean_title = (title or "").strip()
    if not clean_title:
        raise HTTPException(status_code=422, detail="List title is required")
    api = _get_tasks_api(user_id, tasks_api)
    if not api:
        raise HTTPException(status_code=409, detail="Google Tasks not connected")

    created = api.tasklists().insert(body={"title": clean_title[:200]}).execute()
    token_row = _get_token_row(user_id) or {}
    selected = list(token_row.get("tasks_selected_list_ids") or [])
    if created.get("id") and created["id"] not in selected:
        selected.append(created["id"])
        _update_token_task_meta(user_id, {"tasks_selected_list_ids": selected})
    return {
        "id": created.get("id"),
        "title": created.get("title") or clean_title,
        "updated": created.get("updated"),
        "selected": True,
        "is_default": False,
    }


def select_google_task_lists(
    user_id: uuid.UUID,
    selected_list_ids: list[str],
    default_list_id: str | None = None,
    *,
    tasks_api: Any = None,
) -> dict[str, Any]:
    api = _get_tasks_api(user_id, tasks_api)
    if not api:
        raise HTTPException(status_code=409, detail="Google Tasks not connected")
    remote_lists = _fetch_remote_lists(api)
    valid_ids = {item["id"] for item in remote_lists if item.get("id")}
    cleaned_selected = [lid for lid in dict.fromkeys(selected_list_ids) if lid in valid_ids]
    if not cleaned_selected:
        default_list, remote_lists = ensure_default_ring_list(user_id, api, remote_lists)
        if default_list.get("id"):
            cleaned_selected = [default_list["id"]]

    updates: dict[str, Any] = {"tasks_selected_list_ids": cleaned_selected}
    if default_list_id:
        if default_list_id not in valid_ids:
            raise HTTPException(status_code=422, detail="Invalid default task list")
        updates["tasks_default_list_id"] = default_list_id
        if default_list_id not in cleaned_selected:
            cleaned_selected.append(default_list_id)
            updates["tasks_selected_list_ids"] = cleaned_selected
    _update_token_task_meta(user_id, updates)
    return get_task_lists_with_state(user_id, tasks_api=api)


def _google_task_body(
    *,
    title: str | None = None,
    description: str | None = None,
    status: str | None = None,
    due_date: date | str | None = None,
    clear_due_date: bool = False,
) -> dict[str, Any]:
    body: dict[str, Any] = {}
    if title is not None:
        body["title"] = title
    if description is not None:
        body["notes"] = description
    if status is not None:
        g_status = ring_status_to_google(status)
        body["status"] = g_status
        if g_status == "needsAction":
            body["completed"] = None
    if clear_due_date:
        body["due"] = None
    elif due_date is not None:
        body["due"] = due_date_to_google(due_date)
    return body


def _active_local_rows(user_id: uuid.UUID, status: str | None = None) -> list[dict[str, Any]]:
    filters: dict[str, Any] = {"user_id": str(user_id)}
    if status:
        filters["status"] = status
    res = DB.select("tasks", filters=filters)
    return [row for row in res.data if row.get("deleted_at") is None]


def list_user_tasks(
    user_id: uuid.UUID,
    *,
    status: str | None = None,
    tasklist_id: str | None = None,
    due_filter: str | None = None,
) -> list[dict[str, Any]]:
    rows = _active_local_rows(user_id, status=status)
    if tasklist_id:
        if tasklist_id == "local":
            rows = [r for r in rows if not r.get("google_tasklist_id")]
        else:
            rows = [r for r in rows if r.get("google_tasklist_id") == tasklist_id]
    if due_filter and due_filter != "all":
        today_iso = date.today().isoformat()
        if due_filter == "today":
            rows = [r for r in rows if r.get("due_date") == today_iso and r.get("status") != "done"]
        elif due_filter == "upcoming":
            rows = [r for r in rows if r.get("due_date") and r.get("due_date") >= today_iso and r.get("status") != "done"]
        elif due_filter == "completed":
            rows = [r for r in rows if r.get("status") == "done"]
    return rows


def create_task_with_sync(
    user_id: uuid.UUID,
    *,
    title: str,
    description: str | None = None,
    due_date: date | str | None = None,
    priority: str = "medium",
    status: str = "todo",
    linked_conversation_id: uuid.UUID | None = None,
    google_tasklist_id: str | None = None,
    tasks_api: Any = None,
) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat()
    due_iso = due_date.isoformat() if isinstance(due_date, date) else (str(due_date)[:10] if due_date else None)
    row: dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "user_id": str(user_id),
        "title": title.strip(),
        "description": description,
        "due_date": due_iso,
        "priority": priority or "medium",
        "status": status or "todo",
        "source_conversation_id": str(linked_conversation_id) if linked_conversation_id else None,
        "source": "ring",
        "sync_status": "local",
        "updated_at": now_iso,
    }

    api = _get_tasks_api(user_id, tasks_api)
    if api:
        try:
            default_list, remote_lists = ensure_default_ring_list(user_id, api)
            list_map = {item["id"]: item.get("title") or RING_DEFAULT_LIST_TITLE for item in remote_lists if item.get("id")}
            target_list_id = google_tasklist_id if google_tasklist_id in list_map else default_list["id"]
            target_list_title = list_map.get(target_list_id, default_list.get("title") or RING_DEFAULT_LIST_TITLE)

            body = _google_task_body(
                title=row["title"],
                description=description,
                status=row["status"],
                due_date=due_iso,
            )
            created = api.tasks().insert(tasklist=target_list_id, body=body).execute() or {}
            row.update(
                {
                    "google_task_id": created.get("id"),
                    "google_tasklist_id": target_list_id,
                    "google_tasklist_title": target_list_title,
                    "google_etag": created.get("etag"),
                    "google_updated_at": created.get("updated"),
                    "last_synced_at": datetime.now(timezone.utc).isoformat(),
                    "sync_status": "synced",
                    "sync_error": None,
                }
            )
        except Exception as exc:
            logger.warning("Google Tasks insert failed (%s); keeping pending task locally", type(exc).__name__)
            row.update(
                {
                    "google_tasklist_id": google_tasklist_id,
                    "sync_status": "pending",
                    "sync_error": _safe_error_text(exc),
                }
            )

    if settings.database_url:
        res = DB.upsert("tasks", row)
        return res.data[0]
    return row


def _move_remote_task(
    api: Any,
    *,
    source_list_id: str,
    dest_list_id: str,
    google_task_id: str,
    fallback_body: dict[str, Any],
) -> dict[str, Any]:
    try:
        moved = (
            api.tasks()
            .move(tasklist=source_list_id, task=google_task_id, destinationTasklist=dest_list_id)
            .execute()
        )
        if isinstance(moved, dict) and moved.get("id"):
            return moved
    except Exception:
        logger.debug("tasks.move fallback to insert+delete", exc_info=True)
    created = api.tasks().insert(tasklist=dest_list_id, body=fallback_body).execute() or {}
    try:
        api.tasks().delete(tasklist=source_list_id, task=google_task_id).execute()
    except Exception as exc:
        if not _is_not_found_error(exc):
            logger.warning("Could not remove old Google task after move (%s)", type(exc).__name__)
    return created


def update_task_with_sync(
    user_id: uuid.UUID,
    task_id: uuid.UUID | str,
    updates: dict[str, Any],
    *,
    clear_due_date: bool = False,
    tasks_api: Any = None,
) -> dict[str, Any]:
    existing = DB.get_by_id("tasks", str(task_id))
    if not existing or existing.get("user_id") != str(user_id) or existing.get("deleted_at") is not None:
        raise HTTPException(status_code=404, detail="Task not found")

    db_updates = dict(updates)
    if clear_due_date:
        db_updates["due_date"] = None
    elif "due_date" in db_updates and isinstance(db_updates["due_date"], date):
        db_updates["due_date"] = db_updates["due_date"].isoformat()
    db_updates["updated_at"] = datetime.now(timezone.utc).isoformat()

    new_list_id = db_updates.get("google_tasklist_id")
    is_synced_task = bool(existing.get("google_task_id")) or existing.get("sync_status") in ("pending", "failed")
    api = _get_tasks_api(user_id, tasks_api)

    if is_synced_task and api:
        merged_title = db_updates.get("title", existing.get("title"))
        merged_desc = db_updates.get("description", existing.get("description"))
        merged_status = db_updates.get("status", existing.get("status"))
        merged_due = None if clear_due_date else db_updates.get("due_date", existing.get("due_date"))
        try:
            default_list, remote_lists = ensure_default_ring_list(user_id, api)
            list_map = {item["id"]: item.get("title") or RING_DEFAULT_LIST_TITLE for item in remote_lists if item.get("id")}
            cur_list_id = existing.get("google_tasklist_id") or default_list["id"]
            g_id = existing.get("google_task_id")

            if not g_id:
                target_list = new_list_id if new_list_id in list_map else cur_list_id
                body = _google_task_body(
                    title=merged_title,
                    description=merged_desc,
                    status=merged_status,
                    due_date=merged_due,
                )
                remote = api.tasks().insert(tasklist=target_list, body=body).execute() or {}
                db_updates.update(
                    {
                        "google_task_id": remote.get("id"),
                        "google_tasklist_id": target_list,
                        "google_tasklist_title": list_map.get(target_list, RING_DEFAULT_LIST_TITLE),
                        "google_etag": remote.get("etag"),
                        "google_updated_at": remote.get("updated"),
                        "last_synced_at": datetime.now(timezone.utc).isoformat(),
                        "sync_status": "synced",
                        "sync_error": None,
                    }
                )
            else:
                target_list = cur_list_id
                if new_list_id and new_list_id != cur_list_id and new_list_id in list_map:
                    moved = _move_remote_task(
                        api,
                        source_list_id=cur_list_id,
                        dest_list_id=new_list_id,
                        google_task_id=g_id,
                        fallback_body=_google_task_body(
                            title=merged_title,
                            description=merged_desc,
                            status=merged_status,
                            due_date=merged_due,
                        ),
                    )
                    g_id = moved.get("id") or g_id
                    target_list = new_list_id
                    db_updates["google_task_id"] = g_id
                    db_updates["google_tasklist_id"] = target_list
                    db_updates["google_tasklist_title"] = list_map.get(target_list, RING_DEFAULT_LIST_TITLE)

                patch_body = _google_task_body(
                    title=db_updates.get("title"),
                    description=db_updates.get("description") if "description" in db_updates else None,
                    status=db_updates.get("status"),
                    due_date=db_updates.get("due_date") if "due_date" in db_updates and not clear_due_date else None,
                    clear_due_date=clear_due_date,
                )
                if patch_body:
                    remote = api.tasks().patch(tasklist=target_list, task=g_id, body=patch_body).execute() or {}
                    db_updates.update(
                        {
                            "google_etag": remote.get("etag"),
                            "google_updated_at": remote.get("updated"),
                        }
                    )
                db_updates.update(
                    {
                        "last_synced_at": datetime.now(timezone.utc).isoformat(),
                        "sync_status": "synced",
                        "sync_error": None,
                    }
                )
        except Exception as exc:
            logger.warning("Google Tasks patch failed (%s); marking task failed/pending", type(exc).__name__)
            db_updates.update(
                {
                    "sync_status": "failed",
                    "sync_error": _safe_error_text(exc),
                }
            )
    elif existing.get("google_task_id"):
        # Google disconnected or disabled: preserve local edit and mark pending for future reconnect
        db_updates["sync_status"] = "pending"

    res = DB.update("tasks", str(task_id), db_updates)
    return res.data[0]


def delete_task_with_sync(user_id: uuid.UUID, task_id: uuid.UUID | str, *, tasks_api: Any = None) -> dict[str, Any]:
    existing = DB.get_by_id("tasks", str(task_id))
    if not existing or existing.get("user_id") != str(user_id) or existing.get("deleted_at") is not None:
        raise HTTPException(status_code=404, detail="Task not found")

    g_id = existing.get("google_task_id")
    g_list = existing.get("google_tasklist_id")
    api = _get_tasks_api(user_id, tasks_api)

    if g_id and g_list:
        if api:
            try:
                api.tasks().delete(tasklist=g_list, task=g_id).execute()
                DB.delete("tasks", str(task_id))
                return {"ok": True, "deleted": "remote_and_local"}
            except Exception as exc:
                if _is_not_found_error(exc):
                    DB.delete("tasks", str(task_id))
                    return {"ok": True, "deleted": "local"}
                DB.update(
                    "tasks",
                    str(task_id),
                    {
                        "deleted_at": datetime.now(timezone.utc).isoformat(),
                        "sync_status": "failed",
                        "sync_error": _safe_error_text(exc),
                    },
                )
                return {"ok": True, "deleted": "tombstone"}
        # Disconnected: keep tombstone so it doesn't silently reappear if reconnected later
        DB.update(
            "tasks",
            str(task_id),
            {
                "deleted_at": datetime.now(timezone.utc).isoformat(),
                "sync_status": "pending",
            },
        )
        return {"ok": True, "deleted": "tombstone"}

    DB.delete("tasks", str(task_id))
    return {"ok": True, "deleted": "local"}


def sync_google_tasks(user_id: uuid.UUID, *, tasks_api: Any = None) -> dict[str, Any]:
    api = _get_tasks_api(user_id, tasks_api)
    if not api:
        raise HTTPException(status_code=409, detail="Connect Google Tasks in Apps to synchronize")

    now_iso = datetime.now(timezone.utc).isoformat()
    stats = {
        "synced": True,
        "synced_at": now_iso,
        "created_local": 0,
        "updated_local": 0,
        "deleted_local": 0,
        "pushed_google": 0,
        "conflicts": 0,
        "errors": [],
        "lists": [],
    }

    try:
        default_list, remote_lists = ensure_default_ring_list(user_id, api)
        list_titles = {item["id"]: item.get("title") or RING_DEFAULT_LIST_TITLE for item in remote_lists if item.get("id")}
        token_row = _get_token_row(user_id) or {}
        selected_ids = [lid for lid in (token_row.get("tasks_selected_list_ids") or []) if lid in list_titles]
        if not selected_ids and default_list.get("id"):
            selected_ids = [default_list["id"]]

        # Fetch all remote items per selected list
        remote_by_list: dict[str, list[dict[str, Any]]] = {}
        remote_index: dict[tuple[str, str], dict[str, Any]] = {}
        remote_by_id: dict[str, tuple[str, dict[str, Any]]] = {}
        for lid in selected_ids:
            items = _fetch_remote_tasks_for_list(api, lid)
            remote_by_list[lid] = items
            for item in items:
                remote_index[(lid, item["id"])] = item
                remote_by_id[item["id"]] = (lid, item)

        stats["lists"] = [
            {
                "id": item["id"],
                "title": item.get("title") or "Untitled list",
                "selected": item["id"] in selected_ids,
                "is_default": item["id"] == default_list.get("id"),
            }
            for item in remote_lists
        ]

        local_rows = DB.select("tasks", filters={"user_id": str(user_id)}).data

        # 1. Push pending / failed local changes and tombstones (Ring -> Google)
        newly_pushed_gids: set[str] = set()
        for row in local_rows:
            if row.get("sync_status") not in ("pending", "failed") and row.get("deleted_at") is None:
                continue

            row_id = row["id"]
            g_id = row.get("google_task_id")
            g_list = row.get("google_tasklist_id") or default_list["id"]

            if row.get("deleted_at") is not None:
                if g_id and g_list:
                    try:
                        api.tasks().delete(tasklist=g_list, task=g_id).execute()
                    except Exception as exc:
                        if not _is_not_found_error(exc):
                            err = _safe_error_text(exc)
                            DB.update("tasks", row_id, {"sync_status": "failed", "sync_error": err})
                            stats["errors"].append(err)
                            continue
                DB.delete("tasks", row_id)
                stats["pushed_google"] += 1
                continue

            if not g_id:
                target_list = g_list if g_list in list_titles else default_list["id"]
                try:
                    body = _google_task_body(
                        title=row["title"],
                        description=row.get("description"),
                        status=row.get("status"),
                        due_date=row.get("due_date"),
                    )
                    created = api.tasks().insert(tasklist=target_list, body=body).execute() or {}
                    if created.get("id"):
                        newly_pushed_gids.add(created["id"])
                    DB.update(
                        "tasks",
                        row_id,
                        {
                            "google_task_id": created.get("id"),
                            "google_tasklist_id": target_list,
                            "google_tasklist_title": list_titles.get(target_list, RING_DEFAULT_LIST_TITLE),
                            "google_etag": created.get("etag"),
                            "google_updated_at": created.get("updated"),
                            "last_synced_at": now_iso,
                            "sync_status": "synced",
                            "sync_error": None,
                        },
                    )
                    stats["pushed_google"] += 1
                except Exception as exc:
                    err = _safe_error_text(exc)
                    DB.update("tasks", row_id, {"sync_status": "failed", "sync_error": err})
                    stats["errors"].append(err)
                continue

            # Existing linked task with local pending/failed update: check for conflict
            remote_match = remote_index.get((g_list, g_id)) or (remote_by_id.get(g_id)[1] if g_id in remote_by_id else None)
            if remote_match and remote_match.get("deleted"):
                DB.update(
                    "tasks",
                    row_id,
                    {
                        "sync_status": "failed",
                        "sync_error": "Conflict: task was deleted in Google Tasks",
                    },
                )
                stats["conflicts"] += 1
                continue

            if remote_match and row.get("google_etag") and remote_match.get("etag") != row.get("google_etag"):
                remote_updated = _parse_iso_dt(remote_match.get("updated"))
                last_synced = _parse_iso_dt(row.get("last_synced_at"))
                if remote_updated and last_synced and remote_updated > last_synced:
                    DB.update(
                        "tasks",
                        row_id,
                        {
                            "sync_status": "failed",
                            "sync_error": "Conflict: modified in both Ring and Google Tasks",
                        },
                    )
                    stats["conflicts"] += 1
                    continue

            try:
                patch_body = _google_task_body(
                    title=row["title"],
                    description=row.get("description") or "",
                    status=row.get("status"),
                    due_date=row.get("due_date"),
                    clear_due_date=row.get("due_date") is None,
                )
                patched = api.tasks().patch(tasklist=g_list, task=g_id, body=patch_body).execute() or {}
                DB.update(
                    "tasks",
                    row_id,
                    {
                        "google_tasklist_title": list_titles.get(g_list, RING_DEFAULT_LIST_TITLE),
                        "google_etag": patched.get("etag"),
                        "google_updated_at": patched.get("updated"),
                        "last_synced_at": now_iso,
                        "sync_status": "synced",
                        "sync_error": None,
                    },
                )
                stats["pushed_google"] += 1
            except Exception as exc:
                err = _safe_error_text(exc)
                DB.update("tasks", row_id, {"sync_status": "failed", "sync_error": err})
                stats["errors"].append(err)

        # Reload local tasks after pushes
        local_rows = DB.select("tasks", filters={"user_id": str(user_id)}).data
        local_by_key = {
            (r.get("google_tasklist_id"), r.get("google_task_id")): r
            for r in local_rows
            if r.get("google_task_id")
        }
        local_by_gid = {r.get("google_task_id"): r for r in local_rows if r.get("google_task_id")}

        # 2. Pull remote changes (Google -> Ring)
        seen_remote_gids: set[str] = set(newly_pushed_gids)
        for lid in selected_ids:
            ltitle = list_titles.get(lid, RING_DEFAULT_LIST_TITLE)
            for remote in remote_by_list.get(lid, []):
                gid = remote.get("id")
                if not gid:
                    continue
                local = local_by_key.get((lid, gid)) or local_by_gid.get(gid)

                if remote.get("deleted"):
                    if local and local.get("deleted_at") is None and local.get("sync_status") == "synced":
                        DB.delete("tasks", local["id"])
                        stats["deleted_local"] += 1
                    continue

                seen_remote_gids.add(gid)
                title = (remote.get("title") or "").strip()
                if not title and local is None:
                    continue

                due_iso = google_due_to_date(remote.get("due"))
                notes = remote.get("notes")

                if local is None:
                    new_row = {
                        "id": str(uuid.uuid4()),
                        "user_id": str(user_id),
                        "title": title or "Untitled task",
                        "description": notes,
                        "due_date": due_iso,
                        "priority": "medium",
                        "status": google_status_to_ring(remote.get("status")),
                        "google_task_id": gid,
                        "google_tasklist_id": lid,
                        "google_tasklist_title": ltitle,
                        "google_etag": remote.get("etag"),
                        "google_updated_at": remote.get("updated"),
                        "last_synced_at": now_iso,
                        "sync_status": "synced",
                        "source": "google",
                        "updated_at": now_iso,
                    }
                    DB.upsert("tasks", new_row)
                    stats["created_local"] += 1
                else:
                    if local.get("deleted_at") is not None or local.get("sync_status") in ("pending", "failed"):
                        continue
                    next_status = google_status_to_ring(remote.get("status"), local.get("status"))
                    changed = (
                        remote.get("etag") != local.get("google_etag")
                        or local.get("google_tasklist_id") != lid
                        or (title and title != local.get("title"))
                        or notes != local.get("description")
                        or due_iso != local.get("due_date")
                        or next_status != local.get("status")
                    )
                    if changed:
                        DB.update(
                            "tasks",
                            local["id"],
                            {
                                "title": title or local.get("title"),
                                "description": notes,
                                "due_date": due_iso,
                                "status": next_status,
                                "google_tasklist_id": lid,
                                "google_tasklist_title": ltitle,
                                "google_etag": remote.get("etag"),
                                "google_updated_at": remote.get("updated"),
                                "last_synced_at": now_iso,
                                "sync_status": "synced",
                                "sync_error": None,
                                "updated_at": now_iso,
                            },
                        )
                        stats["updated_local"] += 1

        # Remove synced local tasks from selected lists that disappeared completely on Google
        selected_set = set(selected_ids)
        for local in local_rows:
            if (
                local.get("sync_status") == "synced"
                and local.get("deleted_at") is None
                and local.get("google_tasklist_id") in selected_set
                and local.get("google_task_id")
                and local.get("google_task_id") not in seen_remote_gids
            ):
                DB.delete("tasks", local["id"])
                stats["deleted_local"] += 1

        _update_token_task_meta(
            user_id,
            {
                "tasks_last_synced_at": now_iso,
                "tasks_last_sync_error": stats["errors"][0] if stats["errors"] else None,
            },
        )
        return stats
    except HTTPException:
        raise
    except Exception as exc:
        err = _safe_error_text(exc)
        logger.warning("Google Tasks sync failed (%s)", type(exc).__name__)
        _update_token_task_meta(user_id, {"tasks_last_sync_error": err})
        raise HTTPException(status_code=502, detail=err) from None


def migrate_local_tasks_to_google(user_id: uuid.UUID, *, tasks_api: Any = None) -> dict[str, Any]:
    api = _get_tasks_api(user_id, tasks_api)
    if not api:
        raise HTTPException(status_code=409, detail="Connect Google Tasks in Apps first")

    default_list, _ = ensure_default_ring_list(user_id, api)
    rows = _active_local_rows(user_id)
    local_only = [r for r in rows if r.get("sync_status") == "local" and not r.get("google_task_id")]
    for r in local_only:
        DB.update(
            "tasks",
            r["id"],
            {
                "sync_status": "pending",
                "google_tasklist_id": default_list["id"],
                "google_tasklist_title": default_list.get("title") or RING_DEFAULT_LIST_TITLE,
            },
        )
    sync_report = sync_google_tasks(user_id, tasks_api=api)
    return {"migrated_count": len(local_only), **sync_report}


def resolve_task_conflict(
    user_id: uuid.UUID,
    task_id: uuid.UUID | str,
    resolution: str,
    *,
    tasks_api: Any = None,
) -> dict[str, Any]:
    if resolution not in ("keep_ring", "use_google"):
        raise HTTPException(status_code=422, detail="Resolution must be 'keep_ring' or 'use_google'")
    existing = DB.get_by_id("tasks", str(task_id))
    if not existing or existing.get("user_id") != str(user_id) or existing.get("deleted_at") is not None:
        raise HTTPException(status_code=404, detail="Task not found")

    api = _get_tasks_api(user_id, tasks_api)
    if not api:
        raise HTTPException(status_code=409, detail="Connect Google Tasks in Apps first")

    now_iso = datetime.now(timezone.utc).isoformat()
    g_id = existing.get("google_task_id")
    g_list = existing.get("google_tasklist_id")

    if resolution == "keep_ring":
        if not g_id or not g_list:
            default_list, _ = ensure_default_ring_list(user_id, api)
            g_list = g_list or default_list["id"]
            body = _google_task_body(
                title=existing["title"],
                description=existing.get("description"),
                status=existing.get("status"),
                due_date=existing.get("due_date"),
            )
            remote = api.tasks().insert(tasklist=g_list, body=body).execute() or {}
        else:
            patch_body = _google_task_body(
                title=existing["title"],
                description=existing.get("description") or "",
                status=existing.get("status"),
                due_date=existing.get("due_date"),
                clear_due_date=existing.get("due_date") is None,
            )
            try:
                remote = api.tasks().patch(tasklist=g_list, task=g_id, body=patch_body).execute() or {}
            except Exception as exc:
                if _is_not_found_error(exc):
                    remote = api.tasks().insert(tasklist=g_list, body=patch_body).execute() or {}
                else:
                    raise HTTPException(status_code=502, detail=_safe_error_text(exc)) from None
        res = DB.update(
            "tasks",
            str(task_id),
            {
                "google_task_id": remote.get("id") or g_id,
                "google_tasklist_id": g_list,
                "google_etag": remote.get("etag"),
                "google_updated_at": remote.get("updated"),
                "last_synced_at": now_iso,
                "sync_status": "synced",
                "sync_error": None,
                "updated_at": now_iso,
            },
        )
        return res.data[0]

    # resolution == "use_google"
    if not g_id or not g_list:
        raise HTTPException(status_code=400, detail="Task is not linked to Google Tasks")
    try:
        remote = api.tasks().get(tasklist=g_list, task=g_id).execute() or {}
    except Exception as exc:
        if _is_not_found_error(exc):
            DB.delete("tasks", str(task_id))
            return {"deleted": True, "id": str(task_id)}
        raise HTTPException(status_code=502, detail=_safe_error_text(exc)) from None

    if remote.get("deleted"):
        DB.delete("tasks", str(task_id))
        return {"deleted": True, "id": str(task_id)}

    next_status = google_status_to_ring(remote.get("status"), existing.get("status"))
    res = DB.update(
        "tasks",
        str(task_id),
        {
            "title": (remote.get("title") or existing["title"]).strip(),
            "description": remote.get("notes"),
            "due_date": google_due_to_date(remote.get("due")),
            "status": next_status,
            "google_etag": remote.get("etag"),
            "google_updated_at": remote.get("updated"),
            "last_synced_at": now_iso,
            "sync_status": "synced",
            "sync_error": None,
            "updated_at": now_iso,
        },
    )
    return res.data[0]
