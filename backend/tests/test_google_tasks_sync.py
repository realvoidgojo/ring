"""Tests for Google Tasks OAuth, two-way synchronization, conflict handling, and AI task workflows."""
from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

from fastapi.testclient import TestClient
from googleapiclient.errors import HttpError as GoogleHttpError
import pytest

from app.api.deps import UserInfo, get_current_user
from app.api.routes import assistant
from app.core.config import settings
from app.main import app
from app.services import google_tasks_service as gts
from app.services.assistant.planning import Plan, validate_plan
from app.services.db import DatabaseService as DB
from app.services.google_service import TASKS_SCOPE, GoogleService

client = TestClient(app)


class FakeTasksDB:
    """In-memory simulation of tasks and google_tokens rows for deterministic sync tests."""

    def __init__(self, user_id: str):
        self.user_id = user_id
        self.tasks: dict[str, dict] = {}
        self.tokens: dict[str, dict] = {
            user_id: {
                "user_id": user_id,
                "scopes": ["openid", TASKS_SCOPE],
                "enabled_tasks": True,
                "enabled_calendar": True,
                "enabled_drive": True,
                "enabled_mail": True,
                "tasks_selected_list_ids": [],
                "tasks_default_list_id": None,
                "tasks_last_synced_at": None,
                "tasks_last_sync_error": None,
            }
        }

    def select(self, table: str, filters=None, order_by=None, descending=True):
        if table == "tasks":
            rows = []
            for row in self.tasks.values():
                if filters and any(row.get(k) != v for k, v in filters.items()):
                    continue
                rows.append(dict(row))
            return SimpleNamespace(data=rows)
        if table == "google_tokens":
            rows = []
            for row in self.tokens.values():
                if filters and any(row.get(k) != v for k, v in filters.items()):
                    continue
                rows.append(dict(row))
            return SimpleNamespace(data=rows)
        return SimpleNamespace(data=[])

    def get_by_id(self, table: str, id_val, id_col="id"):
        if table == "tasks":
            row = self.tasks.get(str(id_val))
            return dict(row) if row else None
        if table == "google_tokens":
            row = self.tokens.get(str(id_val))
            return dict(row) if row else None
        return None

    def upsert(self, table: str, data: dict):
        if table == "tasks":
            row = dict(data)
            row.setdefault("created_at", datetime.now(timezone.utc).isoformat())
            row.setdefault("updated_at", row["created_at"])
            row.setdefault("deleted_at", None)
            row.setdefault("priority", "medium")
            row.setdefault("status", "todo")
            row.setdefault("sync_status", "local")
            row.setdefault("source", "ring")
            # Enforce unique (user_id, google_tasklist_id, google_task_id)
            if row.get("google_task_id"):
                for existing_id, existing in list(self.tasks.items()):
                    if (
                        existing_id != row["id"]
                        and existing.get("user_id") == row.get("user_id")
                        and existing.get("google_tasklist_id") == row.get("google_tasklist_id")
                        and existing.get("google_task_id") == row.get("google_task_id")
                    ):
                        row["id"] = existing_id
            self.tasks[row["id"]] = row
            return SimpleNamespace(data=[dict(row)])
        raise AssertionError(f"Unexpected upsert table {table}")

    def update(self, table: str, id_val, data: dict, id_col="id"):
        if table == "tasks":
            row = self.tasks[str(id_val)]
            row.update(data)
            return SimpleNamespace(data=[dict(row)])
        if table == "google_tokens":
            row = self.tokens[str(id_val)]
            row.update(data)
            return SimpleNamespace(data=[dict(row)])
        raise AssertionError(f"Unexpected update table {table}")

    def delete(self, table: str, id_val, id_col="id"):
        if table == "tasks":
            removed = self.tasks.pop(str(id_val), None)
            return SimpleNamespace(data=[removed] if removed else [])
        return SimpleNamespace(data=[])


class FakeGoogleTasksAPI:
    """In-memory fake of googleapiclient tasks v1 resource."""

    def __init__(self):
        self._lists: dict[str, dict] = {}
        self._tasks: dict[str, dict[str, dict]] = {}
        self._seq = 0
        self.fail_next_delete = False
        self.fail_next_insert = False

    def _next_id(self, prefix: str) -> str:
        self._seq += 1
        return f"{prefix}_{self._seq}"

    def tasklists(self):
        api = self

        class _Lists:
            def list(self, **kwargs):
                return SimpleNamespace(execute=lambda: {"items": list(api._lists.values())})

            def insert(self, body):
                def _exec():
                    lid = api._next_id("list")
                    obj = {"id": lid, "title": body["title"], "updated": "2026-12-31T10:00:00.000Z"}
                    api._lists[lid] = obj
                    api._tasks.setdefault(lid, {})
                    return dict(obj)

                return SimpleNamespace(execute=_exec)

        return _Lists()

    def tasks(self):
        api = self

        class _Tasks:
            def list(self, tasklist, **kwargs):
                def _exec():
                    items = [dict(t) for t in api._tasks.get(tasklist, {}).values()]
                    if not kwargs.get("showDeleted"):
                        items = [t for t in items if not t.get("deleted")]
                    return {"items": items}

                return SimpleNamespace(execute=_exec)

            def get(self, tasklist, task):
                def _exec():
                    item = api._tasks.get(tasklist, {}).get(task)
                    if not item:
                        raise GoogleHttpError(MagicMock(status=404), b"not found")
                    return dict(item)

                return SimpleNamespace(execute=_exec)

            def insert(self, tasklist, body):
                def _exec():
                    if api.fail_next_insert:
                        api.fail_next_insert = False
                        raise TimeoutError("google insert timeout")
                    tid = api._next_id("gtask")
                    item = {
                        "id": tid,
                        "etag": f"etag_{tid}_1",
                        "title": body.get("title", ""),
                        "notes": body.get("notes"),
                        "status": body.get("status", "needsAction"),
                        "due": body.get("due"),
                        "updated": "2026-12-31T10:05:00.000Z",
                    }
                    api._tasks.setdefault(tasklist, {})[tid] = item
                    return dict(item)

                return SimpleNamespace(execute=_exec)

            def patch(self, tasklist, task, body):
                def _exec():
                    item = api._tasks.get(tasklist, {}).get(task)
                    if not item:
                        raise GoogleHttpError(MagicMock(status=404), b"not found")
                    for k, v in body.items():
                        if v is None:
                            item.pop(k, None)
                        else:
                            item[k] = v
                    item["etag"] = f"etag_{task}_{api._next_id('v')}"
                    item["updated"] = "2026-12-31T10:10:00.000Z"
                    return dict(item)

                return SimpleNamespace(execute=_exec)

            def delete(self, tasklist, task):
                def _exec():
                    if api.fail_next_delete:
                        api.fail_next_delete = False
                        raise TimeoutError("google delete timeout")
                    bucket = api._tasks.get(tasklist, {})
                    if task not in bucket:
                        raise GoogleHttpError(MagicMock(status=404), b"not found")
                    bucket[task]["deleted"] = True
                    bucket[task]["etag"] = f"etag_{task}_del"
                    return {}

                return SimpleNamespace(execute=_exec)

            def move(self, tasklist, task, destinationTasklist):
                def _exec():
                    item = api._tasks.get(tasklist, {}).pop(task)
                    item["etag"] = f"etag_{task}_moved"
                    api._tasks.setdefault(destinationTasklist, {})[task] = item
                    return dict(item)

                return SimpleNamespace(execute=_exec)

        return _Tasks()


def test_google_tasks_oauth_status_and_settings_gating(monkeypatch):
    uid = uuid4()
    token_row = {
        "user_id": str(uid),
        "scopes": ["openid", "https://www.googleapis.com/auth/gmail.modify"],
        "enabled_calendar": False,
        "enabled_drive": False,
        "enabled_mail": True,
        "enabled_tasks": False,
    }
    monkeypatch.setattr(DB, "get_google_token", lambda _: dict(token_row))
    monkeypatch.setattr(DB, "update", lambda t, k, data, col="id": token_row.update(data) or SimpleNamespace(data=[token_row]))

    svc = GoogleService(uid)
    status = svc.get_status()
    assert status["connected"] is True
    assert status["enabled_tasks"] is False
    assert status["tasks_scope_granted"] is False
    assert svc.get_tasks_service() is None

    # Attempting to enable Tasks before granting scope returns 409
    with pytest.raises(Exception) as exc:
        svc.update_settings({"enabled_tasks": True})
    assert getattr(exc.value, "status_code", None) == 409

    # Once Tasks scope is granted, toggle works and builds tasks v1 service
    token_row["scopes"].append(TASKS_SCOPE)
    svc.update_settings({"enabled_tasks": True})
    assert token_row["enabled_tasks"] is True
    with (
        patch.object(svc, "get_credentials", return_value=MagicMock()),
        patch("app.services.google_service.build") as build_mock,
    ):
        svc.get_tasks_service()
        build_mock.assert_called_once()
        assert build_mock.call_args.args[:2] == ("tasks", "v1")


def test_two_way_sync_crud_in_progress_preservation_and_tombstones(monkeypatch):
    uid = uuid4()
    fake_db = FakeTasksDB(str(uid))
    fake_api = FakeGoogleTasksAPI()
    monkeypatch.setattr(settings, "database_url", "postgresql://fake")
    monkeypatch.setattr(gts.DB, "select", fake_db.select)
    monkeypatch.setattr(gts.DB, "get_by_id", fake_db.get_by_id)
    monkeypatch.setattr(gts.DB, "upsert", fake_db.upsert)
    monkeypatch.setattr(gts.DB, "update", fake_db.update)
    monkeypatch.setattr(gts.DB, "delete", fake_db.delete)
    monkeypatch.setattr(gts, "_get_tasks_api", lambda u, tasks_api=None: tasks_api or fake_api)

    app.dependency_overrides[get_current_user] = lambda: UserInfo(uid, "user@example.com")
    try:
        # 1. Pre-existing local task stays local until migrated
        local_id = str(uuid4())
        fake_db.upsert("tasks", {"id": local_id, "user_id": str(uid), "title": "Old local task", "sync_status": "local"})

        # 2. Create task in Ring -> pushes to dedicated "Ring" list in Google Tasks
        res = client.post(
            "/api/tasks",
            json={"title": "Check bike tire pressure", "due_date": "2027-01-05", "priority": "high"},
        )
        assert res.status_code == 200
        created = res.json()
        assert created["sync_status"] == "synced"
        assert created["google_tasklist_title"] == "Ring"
        assert created["due_date"] == "2027-01-05"
        ring_list_id = created["google_tasklist_id"]
        g_task_id = created["google_task_id"]
        assert fake_api._tasks[ring_list_id][g_task_id]["due"] == "2027-01-05T00:00:00.000Z"

        # 3. Move task to "in_progress" in Ring -> Google stays needsAction, local keeps in_progress across sync
        patch_res = client.patch(f"/api/tasks/{created['id']}", json={"status": "in_progress"})
        assert patch_res.status_code == 200
        assert patch_res.json()["status"] == "in_progress"
        assert fake_api._tasks[ring_list_id][g_task_id]["status"] == "needsAction"

        # External edit to title in Google Tasks while still needsAction
        fake_api._tasks[ring_list_id][g_task_id]["title"] = "Check bike tire pressure (PSI)"
        fake_api._tasks[ring_list_id][g_task_id]["etag"] = "etag_external_2"
        # External new task created on phone in Google Tasks
        fake_api._tasks[ring_list_id]["phone_t1"] = {
            "id": "phone_t1",
            "etag": "etag_phone_1",
            "title": "Buy spare tube",
            "notes": "700x28c",
            "status": "needsAction",
            "due": "2027-01-06T00:00:00.000Z",
            "updated": "2026-12-31T11:00:00.000Z",
        }

        sync_res = client.post("/api/google/tasks/sync")
        assert sync_res.status_code == 200
        sync_body = sync_res.json()
        assert sync_body["created_local"] == 1
        assert sync_body["updated_local"] == 1

        by_title = {t["title"]: t for t in sync_body["tasks"]}
        assert "Buy spare tube" in by_title
        assert by_title["Buy spare tube"]["source"] == "google"
        assert by_title["Buy spare tube"]["due_date"] == "2027-01-06"
        # Local in_progress preserved despite Google reporting needsAction!
        assert by_title["Check bike tire pressure (PSI)"]["status"] == "in_progress"
        # Old local task remained untouched!
        assert by_title["Old local task"]["sync_status"] == "local"

        # 4. Complete on phone -> sync updates Ring to done; Reopen in Ring -> Google needsAction
        fake_api._tasks[ring_list_id][g_task_id]["status"] = "completed"
        fake_api._tasks[ring_list_id][g_task_id]["etag"] = "etag_external_3"
        sync_res2 = client.post("/api/google/tasks/sync")
        assert sync_res2.status_code == 200
        updated_tire = next(t for t in sync_res2.json()["tasks"] if t["id"] == created["id"])
        assert updated_tire["status"] == "done"

        reopen_res = client.patch(f"/api/tasks/{created['id']}", json={"status": "todo"})
        assert reopen_res.status_code == 200
        assert fake_api._tasks[ring_list_id][g_task_id]["status"] == "needsAction"

        # 5. Delete while Google delete fails -> hidden via tombstone, deleted cleanly on next sync (never reappears)
        fake_api.fail_next_delete = True
        del_res = client.delete(f"/api/tasks/{created['id']}")
        assert del_res.status_code == 200
        assert all(t["id"] != created["id"] for t in client.get("/api/tasks").json())
        # Task still present in Google until next sync retries tombstone
        assert not fake_api._tasks[ring_list_id][g_task_id].get("deleted")

        sync_res3 = client.post("/api/google/tasks/sync")
        assert sync_res3.status_code == 200
        assert fake_api._tasks[ring_list_id][g_task_id].get("deleted") is True
        assert all(t["id"] != created["id"] for t in sync_res3.json()["tasks"])

        # 6. Migrate remaining local tasks explicitly
        mig_res = client.post("/api/google/tasks/migrate-local")
        assert mig_res.status_code == 200
        assert mig_res.json()["migrated_count"] == 1
        migrated_old = next(t for t in mig_res.json()["tasks"] if t["id"] == local_id)
        assert migrated_old["sync_status"] == "synced"
        assert migrated_old["google_task_id"] is not None
    finally:
        app.dependency_overrides.clear()


def test_conflict_detection_and_resolution_and_isolation(monkeypatch):
    uid = uuid4()
    other_uid = uuid4()
    fake_db = FakeTasksDB(str(uid))
    fake_api = FakeGoogleTasksAPI()
    monkeypatch.setattr(settings, "database_url", "postgresql://fake")
    monkeypatch.setattr(gts.DB, "select", fake_db.select)
    monkeypatch.setattr(gts.DB, "get_by_id", fake_db.get_by_id)
    monkeypatch.setattr(gts.DB, "upsert", fake_db.upsert)
    monkeypatch.setattr(gts.DB, "update", fake_db.update)
    monkeypatch.setattr(gts.DB, "delete", fake_db.delete)
    monkeypatch.setattr(gts, "_get_tasks_api", lambda u, tasks_api=None: tasks_api or fake_api)

    app.dependency_overrides[get_current_user] = lambda: UserInfo(uid, "user@example.com")
    try:
        created = client.post("/api/tasks", json={"title": "Submit report"}).json()
        lid, gid = created["google_tasklist_id"], created["google_task_id"]

        # Simulate offline local edit (pending) AND external Google edit after last_synced_at
        fake_db.update(
            "tasks",
            created["id"],
            {
                "title": "Submit internship report (Ring)",
                "sync_status": "pending",
                "last_synced_at": "2026-12-31T10:00:00+00:00",
            },
        )
        fake_api._tasks[lid][gid]["title"] = "Submit internship report (Phone)"
        fake_api._tasks[lid][gid]["etag"] = "etag_conflict"
        fake_api._tasks[lid][gid]["updated"] = "2026-12-31T12:00:00.000Z"

        sync_res = client.post("/api/google/tasks/sync").json()
        assert sync_res["conflicts"] == 1
        conflicted = next(t for t in sync_res["tasks"] if t["id"] == created["id"])
        assert conflicted["sync_status"] == "failed"
        assert "Conflict" in (conflicted["sync_error"] or "")

        # Other user cannot resolve or touch this task
        app.dependency_overrides[get_current_user] = lambda: UserInfo(other_uid, "other@example.com")
        assert client.post(f"/api/google/tasks/{created['id']}/resolve", json={"resolution": "keep_ring"}).status_code == 404
        assert client.patch(f"/api/tasks/{created['id']}", json={"title": "Hacked"}).status_code == 404

        # Owner resolves choosing Ring version -> pushes to Google and clears error
        app.dependency_overrides[get_current_user] = lambda: UserInfo(uid, "user@example.com")
        resolved = client.post(
            f"/api/google/tasks/{created['id']}/resolve",
            json={"resolution": "keep_ring"},
        )
        assert resolved.status_code == 200
        assert resolved.json()["sync_status"] == "synced"
        assert resolved.json()["title"] == "Submit internship report (Ring)"
        assert fake_api._tasks[lid][gid]["title"] == "Submit internship report (Ring)"
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_ai_explicit_task_intent_and_conversational_reference_chain(monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "test-key")
    uid = uuid4()

    # 1. Casual remark ("I should probably exercise more.") must NEVER create a task
    casual_llm = MagicMock()
    casual_llm.chat.completions.create = AsyncMock(
        return_value=SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(
                        content="Staying active is great — let me know if you want to plan workouts.",
                        tool_calls=[
                            SimpleNamespace(
                                id="c1",
                                function=SimpleNamespace(name="task_create", arguments='{"title":"Exercise more"}'),
                            )
                        ],
                    )
                )
            ]
        )
    )
    with (
        patch.object(assistant, "_get_client", return_value=casual_llm),
        patch.object(assistant, "reserve") as reserve_mock,
        patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
    ):
        res = await assistant.turn(assistant.Turn(message="I should probably exercise more."), uid)
        reserve_mock.assert_not_called()
        assert "pending" not in res
        assert "Staying active" in res["reply"]

    # 2. Explicit task creation + conversational follow-up ("move it to Friday", "mark it as completed")
    plan_create = Plan(
        action="task_create",
        args={"title": "Submit internship report", "due_date": "2027-01-01"},
        reply="",
    )
    assert validate_plan(plan_create, ["You: Add a task to submit my internship report tomorrow."]) is None
    assert plan_create.args["due_date"] == "2027-01-01"

    task_uuid = str(uuid4())
    history_after_create = [
        "You: Add a task to submit my internship report tomorrow.",
        "Ring: Done — added to your tasks.",
        f'Tool [task_create]: id={task_uuid} title="Submit internship report"',
        "You: Actually, move it to Friday.",
    ]
    plan_move_date = Plan(
        action="task_update",
        args={"id": "it", "due_date": "2027-01-08"},
        reply="",
    )
    assert validate_plan(plan_move_date, history_after_create) is None
    assert plan_move_date.args["id"] == task_uuid
    assert plan_move_date.args["due_date"] == "2027-01-08"

    history_after_update = history_after_create + [
        "Ring: Done — updated your task.",
        f'Tool [task_update]: id={task_uuid} title="Submit internship report"',
        "You: Mark it as completed.",
    ]
    plan_complete = Plan(action="task_complete", args={"id": "it"}, reply="")
    assert validate_plan(plan_complete, history_after_update) is None
    assert plan_complete.args["id"] == task_uuid


def test_task_list_selection_and_gmail_to_task_pattern():
    task_id_2 = str(uuid4())
    history = [
        f'Tool [task_list]: 1. id={uuid4()} title="Pay bills" status="todo" | 2. id={task_id_2} title="Check bike tire pressure" status="todo"',
        "You: Mark the bike tire task as completed",
    ]
    plan = Plan(action="task_complete", args={"id": "bike tire"}, reply="")
    assert validate_plan(plan, history) is None
    assert plan.args["id"] == task_id_2

    gmail_to_task = Plan(action="task_create", args={"title": "Reply to Rahul with Q4 numbers"}, reply="")
    assert validate_plan(gmail_to_task, ["You: Turn this email into a task"]) is None
