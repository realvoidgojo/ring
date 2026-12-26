from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import threading
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import UUID, uuid4

import httpx
import pytest

from app.api.deps import UserInfo, get_current_user
from app.api.routes import assistant
from app.core.config import settings
from app.main import app
from app.services import pending
from app.services.google_service import GOOGLE_API_TIMEOUT_SECONDS, GOOGLE_REFRESH_TIMEOUT_SECONDS, GoogleService, _TimeoutRequest
from app.services.llm_service import _get_client


def _fake_completion(content: str = "", tool_calls=None):
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content, tool_calls=tool_calls or []))])


def _fake_tool_call(name: str, args_json: str = "{}", call_id: str = "call_1"):
    return SimpleNamespace(id=call_id, type="function", function=SimpleNamespace(name=name, arguments=args_json))


def _fake_stream(chunks: list[str] | None = None, tool_call_parts: list[tuple[int, str | None, str | None, str | None]] | None = None):
    async def _gen():
        for text in chunks or []:
            yield SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=text, tool_calls=None))])
        for idx, tc_id, fn_name, fn_args in tool_call_parts or []:
            part = SimpleNamespace(
                index=idx,
                id=tc_id,
                function=SimpleNamespace(name=fn_name, arguments=fn_args),
            )
            yield SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=None, tool_calls=[part]))])

    return _gen()


@pytest.mark.asyncio
async def test_blocked_provider_in_turn_and_stream_does_not_block_event_loop(monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "test-key")
    uid = uuid4()

    # 1. Non-streaming /api/assistant/turn with blocked Google read
    entered = threading.Event()
    release = threading.Event()

    def slow_execute(_svc, action, _args):
        entered.set()
        assert release.wait(timeout=3.0), "provider block timed out"
        return [{"id": "m1", "snippet": "Hello"}]

    llm = MagicMock()
    llm.chat.completions.create = AsyncMock(
        return_value=_fake_completion(
            "Checking emails.",
            tool_calls=[_fake_tool_call("mail_list", "{}")],
        )
    )

    app.dependency_overrides[get_current_user] = lambda: UserInfo(uid, "user@example.com")
    try:
        with (
            patch.object(assistant, "_get_client", return_value=llm),
            patch.object(assistant, "execute", side_effect=slow_execute),
            patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
        ):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://testserver",
            ) as ac:
                turn_task = asyncio.create_task(
                    ac.post("/api/assistant/turn", json={"message": "List my emails"})
                )
                await asyncio.to_thread(lambda: entered.wait(timeout=2.0))
                assert entered.is_set()

                # Unrelated async request finishes promptly while slow provider thread is blocked
                health_res = await asyncio.wait_for(ac.get("/health"), timeout=1.0)
                assert health_res.status_code == 200
                assert not turn_task.done()

                release.set()
                turn_res = await asyncio.wait_for(turn_task, timeout=2.0)
                assert turn_res.status_code == 200
                assert turn_res.json()["action"] == "mail_list"
                assert turn_res.json()["result"] == [{"id": "m1", "snippet": "Hello"}]

        # 2. Streaming /api/assistant/turn/stream with blocked DB reserve (propose)
        reserve_entered = threading.Event()
        reserve_release = threading.Event()

        def slow_reserve(_uid, _kind, _op):
            reserve_entered.set()
            assert reserve_release.wait(timeout=3.0), "reserve block timed out"
            return str(uuid4())

        stream_llm = MagicMock()
        stream_llm.chat.completions.create = AsyncMock(
            return_value=_fake_stream(
                chunks=["Ready to add Pay rent — confirm below."],
                tool_call_parts=[
                    (0, "call_task", "task_create", '{"title":'),
                    (0, None, None, '"Pay rent"}'),
                ],
            )
        )

        with (
            patch.object(assistant, "_get_client", return_value=stream_llm),
            patch.object(assistant, "reserve", side_effect=slow_reserve),
            patch.object(assistant, "execute") as execute_mock,
            patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
        ):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://testserver",
            ) as ac:
                stream_task = asyncio.create_task(
                    ac.post("/api/assistant/turn/stream", json={"message": "Add a task to pay rent"})
                )
                await asyncio.to_thread(lambda: reserve_entered.wait(timeout=2.0))
                assert reserve_entered.is_set()

                health_res = await asyncio.wait_for(ac.get("/health"), timeout=1.0)
                assert health_res.status_code == 200
                assert not stream_task.done()

                reserve_release.set()
                stream_res = await asyncio.wait_for(stream_task, timeout=2.0)
                assert stream_res.status_code == 200
                assert "event: done" in stream_res.text
                assert "Pay rent" in stream_res.text
                execute_mock.assert_not_called()
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_streaming_turn_emits_deltas_and_preserves_done_payload(monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "test-key")
    uid = uuid4()
    stream_llm = MagicMock()
    stream_llm.chat.completions.create = AsyncMock(
        return_value=_fake_stream(chunks=["Hello, ", "how can I help?"])
    )

    app.dependency_overrides[get_current_user] = lambda: UserInfo(uid, "user@example.com")
    try:
        with (
            patch.object(assistant, "_get_client", return_value=stream_llm),
            patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
        ):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://testserver",
            ) as ac:
                res = await ac.post("/api/assistant/turn/stream", json={"message": "Hi Ring"})
                assert res.status_code == 200
                assert "event: delta" in res.text
                assert "event: done" in res.text
                assert "Hello, how can I help?" in res.text
    finally:
        app.dependency_overrides.clear()


def test_confirmation_user_binding_expiry_and_one_time_consumption():
    owner = uuid4()
    attacker = uuid4()
    store: dict[str, dict] = {}

    def fake_execute(sql_text, params=()):
        if "DELETE FROM pending_requests WHERE expires_at" in sql_text:
            cutoff = params[0]
            for k in [k for k, v in store.items() if v["expires_at"] < cutoff]:
                del store[k]

    def fake_query(sql_text, params=()):
        if sql_text.startswith("INSERT INTO pending_requests"):
            uid_val, kind, payload_json = params
            req_id = str(uuid4())
            store[req_id] = {
                "id": req_id,
                "user_id": uid_val,
                "kind": kind,
                "payload": payload_json.obj,
                "expires_at": datetime.now(timezone.utc) + timedelta(minutes=10),
            }
            return [{"id": req_id}]
        if sql_text.startswith("DELETE FROM pending_requests WHERE id = %s"):
            req_id, kind, uid_val, now = params
            row = store.get(req_id)
            if (
                row
                and row["kind"] == kind
                and row["user_id"] == uid_val
                and row["expires_at"] > now
            ):
                del store[req_id]
                return [{"payload": row["payload"]}]
            return []
        raise AssertionError(f"Unexpected SQL: {sql_text}")

    with (
        patch.object(pending.DB, "execute", side_effect=fake_execute),
        patch.object(pending.DB, "query", side_effect=fake_query),
        patch.object(assistant, "execute", return_value={"id": "draft_1"}) as exec_mock,
    ):
        req_id = UUID(
            pending.reserve(
                owner,
                "action",
                {"action": "draft_create", "args": {"to": "a@b.com", "subject": "Hi", "body": "Body"}},
            )
        )
        # No write happened on reserve
        exec_mock.assert_not_called()

        # Wrong user cannot confirm or cancel owner's pending request
        with pytest.raises(assistant.HTTPException) as wrong_user_exc:
            assistant.confirm(req_id, attacker)
        assert wrong_user_exc.value.status_code == 400
        exec_mock.assert_not_called()

        # Owner confirms once -> executes once
        confirmed = assistant.confirm(req_id, owner)
        assert confirmed["reply"].startswith("Done")
        assert exec_mock.call_count == 1

        # Replay fails (one-time consumption)
        with pytest.raises(assistant.HTTPException) as replay_exc:
            assistant.confirm(req_id, owner)
        assert replay_exc.value.status_code == 400
        assert exec_mock.call_count == 1

        # Expired request cannot be consumed
        expired_id = UUID(
            pending.reserve(owner, "action", {"action": "mail_trash", "args": {"id": "m1"}})
        )
        store[str(expired_id)]["expires_at"] = datetime.now(timezone.utc) - timedelta(seconds=5)
        with pytest.raises(assistant.HTTPException) as exp_exc:
            assistant.confirm(expired_id, owner)
        assert exp_exc.value.status_code == 400
        assert exec_mock.call_count == 1

        # Cancelled request is deleted without executing provider write
        cancel_id = UUID(
            pending.reserve(owner, "action", {"action": "mail_trash", "args": {"id": "m2"}})
        )
        assert assistant.cancel(cancel_id, owner) == {"ok": True}
        assert exec_mock.call_count == 1
        with pytest.raises(assistant.HTTPException):
            assistant.confirm(cancel_id, owner)


def test_explicit_timeouts_and_provider_timeout_surface_504(monkeypatch):
    uid = uuid4()
    monkeypatch.setattr(settings, "groq_api_key", "test-key")
    from app.services import llm_service

    llm_service._async_client = None
    client = _get_client()
    assert isinstance(client.timeout, httpx.Timeout)
    assert client.timeout.read == 30.0
    llm_service._async_client = None

    # Google service builder enforces explicit httplib2 timeout
    svc = GoogleService(uid)
    with (
        patch.object(svc, "get_status", return_value={"connected": True, "enabled_drive": True}),
        patch.object(svc, "get_credentials", return_value=MagicMock()),
        patch("app.services.google_service.build") as build_mock,
    ):
        svc.get_drive_service()
        authed_http = build_mock.call_args.kwargs["http"]
        assert authed_http.http.timeout == GOOGLE_API_TIMEOUT_SECONDS

    # OAuth refresh request sets explicit bounded timeout
    req = _TimeoutRequest()
    with patch("google.auth.transport.requests.Request.__call__", return_value="ok") as super_call:
        req("https://oauth2.googleapis.com/token")
        assert super_call.call_args.kwargs["timeout"] == GOOGLE_REFRESH_TIMEOUT_SECONDS

    # Read action TimeoutError maps to explicit 504 instead of silent fallback
    with patch.object(assistant, "execute", side_effect=TimeoutError("timed out")):
        with pytest.raises(assistant.HTTPException) as exc:
            assistant.run_or_propose(uid, assistant.Plan(action="mail_list", args={}, reply=""))
        assert exc.value.status_code == 504
