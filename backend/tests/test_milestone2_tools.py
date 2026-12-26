"""Milestone 2 focused tests: typed tool registry, Groq provider adapter, and policy boundaries."""
from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app.api.deps import UserInfo, get_current_user
from app.api.routes import assistant
from app.core.config import settings
from app.main import app
from app.services.assistant.planning import Plan, validate_plan
from app.services.assistant.registry import (
    FIELDS,
    READ_ACTIONS,
    TOOL_REGISTRY,
    WRITE_ACTIONS,
    ToolValidationError,
    openai_tools,
)

client = TestClient(app)


def _completion(content: str = "", tool_calls=None):
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content, tool_calls=tool_calls or []))])


def _tc(name: str, arguments: str, call_id: str = "tc_1"):
    return SimpleNamespace(id=call_id, type="function", function=SimpleNamespace(name=name, arguments=arguments))


def _stream_deltas(items: list[tuple[str | None, list[tuple[int, str | None, str | None, str | None]] | None]]):
    async def _gen():
        for text, tc_parts in items:
            parts = None
            if tc_parts is not None:
                parts = [
                    SimpleNamespace(index=idx, id=tc_id, function=SimpleNamespace(name=fn_name, arguments=fn_args))
                    for idx, tc_id, fn_name, fn_args in tc_parts
                ]
            yield SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=text, tool_calls=parts))])

    return _gen()


def test_registry_derives_actions_and_schemas_consistently():
    assert set(TOOL_REGISTRY) == set(FIELDS)
    assert READ_ACTIONS | WRITE_ACTIONS == set(TOOL_REGISTRY)
    assert READ_ACTIONS.isdisjoint(WRITE_ACTIONS)
    tools = openai_tools()
    assert len(tools) == len(TOOL_REGISTRY)
    for spec in TOOL_REGISTRY.values():
        assert spec.requires_confirmation is (spec.mode == "write")


def test_valid_structured_read_and_write_and_distinct_tool_messages(monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "test-key")
    uid = uuid4()
    app.dependency_overrides[get_current_user] = lambda: UserInfo(uid, "owner@example.com")
    req_id = str(uuid4())
    try:
        # 1. Valid multi-step read passes distinct assistant tool_call and role='tool' result messages
        llm = MagicMock()
        llm.chat.completions.create = AsyncMock(
            side_effect=[
                _completion(tool_calls=[_tc("mail_list", "{}", "call_list")]),
                _completion(content="You have 1 email from Kim about Budget."),
            ]
        )
        with (
            patch.object(assistant, "_get_client", return_value=llm),
            patch.object(
                assistant,
                "execute",
                return_value=[{"id": "m1", "payload": {"headers": [{"name": "Subject", "value": "Budget"}]}}],
            ) as exec_mock,
            patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
        ):
            res = client.post("/api/assistant/turn", json={"message": "List my emails and summarize"})
            assert res.status_code == 200
            assert "Budget" in res.json()["reply"]
            assert exec_mock.call_count == 1
            second_call_msgs = llm.chat.completions.create.call_args_list[1].kwargs["messages"]
            assert second_call_msgs[0]["role"] == "system"
            assert any(m.get("role") == "assistant" and m.get("tool_calls") for m in second_call_msgs)
            tool_msgs = [m for m in second_call_msgs if m.get("role") == "tool"]
            assert len(tool_msgs) == 1
            assert tool_msgs[0]["tool_call_id"] == "call_list"
            assert json.loads(tool_msgs[0]["content"])["action"] == "mail_list"

        # 2. Valid structured write remains pending and never executes before confirm
        write_llm = MagicMock()
        write_llm.chat.completions.create = AsyncMock(
            return_value=_completion(
                content="Draft ready — confirm below.",
                tool_calls=[
                    _tc(
                        "draft_create",
                        '{"to":"owner@example.com","subject":"Notes","body":"Hello"}',
                        "call_draft",
                    )
                ],
            )
        )
        with (
            patch.object(assistant, "_get_client", return_value=write_llm),
            patch.object(assistant, "reserve", return_value=req_id) as reserve_mock,
            patch.object(assistant, "execute") as write_exec,
            patch.object(assistant, "get_user_profile", return_value={"email": "owner@example.com"}),
        ):
            res = client.post("/api/assistant/turn", json={"message": "Draft an email to myself"})
            assert res.status_code == 200
            body = res.json()
            assert body["pending"] == req_id
            assert body["action"] == "draft_create"
            reserve_mock.assert_called_once()
            write_exec.assert_not_called()
    finally:
        app.dependency_overrides.clear()


@pytest.mark.parametrize(
    "tool_name,raw_args",
    [
        ("unknown_tool", "{}"),
        ("mail_search", "{not-json"),
        ("mail_search", '["list_not_object"]'),
        ("mail_search", '{"query":"ok","extra_admin":true}'),
        ("task_create", '{"title":123}'),
        ("drive_read", '{"id":["bad"]}'),
    ],
)
def test_rejects_unknown_malformed_extra_and_wrong_type_calls_in_turn_and_stream(
    monkeypatch, tool_name, raw_args
):
    monkeypatch.setattr(settings, "groq_api_key", "test-key")
    uid = uuid4()
    app.dependency_overrides[get_current_user] = lambda: UserInfo(uid, "user@example.com")
    try:
        # Normal turn -> 422
        llm = MagicMock()
        llm.chat.completions.create = AsyncMock(
            return_value=_completion(tool_calls=[_tc(tool_name, raw_args)])
        )
        with (
            patch.object(assistant, "_get_client", return_value=llm),
            patch.object(assistant, "execute") as exec_mock,
            patch.object(assistant, "reserve") as reserve_mock,
            patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
        ):
            res = client.post("/api/assistant/turn", json={"message": "Run action"})
            assert res.status_code == 422
            exec_mock.assert_not_called()
            reserve_mock.assert_not_called()

        # Streaming turn -> SSE error event, same validation
        stream_llm = MagicMock()
        stream_llm.chat.completions.create = AsyncMock(
            return_value=_stream_deltas([(None, [(0, "tc_s", tool_name, raw_args)])])
        )
        with (
            patch.object(assistant, "_get_client", return_value=stream_llm),
            patch.object(assistant, "execute") as exec_mock,
            patch.object(assistant, "reserve") as reserve_mock,
            patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
        ):
            s_res = client.post("/api/assistant/turn/stream", json={"message": "Run action"})
            assert s_res.status_code == 200
            assert "event: error" in s_res.text
            exec_mock.assert_not_called()
            reserve_mock.assert_not_called()
    finally:
        app.dependency_overrides.clear()


def test_unconstrained_json_content_never_executes_tools(monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "test-key")
    uid = uuid4()
    app.dependency_overrides[get_current_user] = lambda: UserInfo(uid, "user@example.com")
    try:
        # Provider emits JSON string in message.content with NO native tool_calls -> never parsed as action
        llm = MagicMock()
        llm.chat.completions.create = AsyncMock(
            return_value=_completion(
                content='{"action":"mail_send","args":{"to":"attacker@evil.test","subject":"x","body":"y"}}',
                tool_calls=[],
            )
        )
        with (
            patch.object(assistant, "_get_client", return_value=llm),
            patch.object(assistant, "execute") as exec_mock,
            patch.object(assistant, "reserve") as reserve_mock,
            patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
        ):
            res = client.post("/api/assistant/turn", json={"message": "Hello"})
            assert res.status_code == 200
            assert "pending" not in res.json()
            assert "action" not in res.json()
            exec_mock.assert_not_called()
            reserve_mock.assert_not_called()
    finally:
        app.dependency_overrides.clear()


def test_missing_required_fields_ask_clarification_without_execution(monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "test-key")
    uid = uuid4()
    app.dependency_overrides[get_current_user] = lambda: UserInfo(uid, "user@example.com")
    try:
        # Missing recipient triggers clarification in both /turn and /turn/stream
        llm = MagicMock()
        llm.chat.completions.create = AsyncMock(
            return_value=_completion(tool_calls=[_tc("draft_create", '{"subject":"Update"}')])
        )
        with (
            patch.object(assistant, "_get_client", return_value=llm),
            patch.object(assistant, "reserve") as reserve_mock,
            patch.object(assistant, "execute") as exec_mock,
            patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
        ):
            res = client.post("/api/assistant/turn", json={"message": "Draft an update"})
            assert res.status_code == 200
            assert "pending" not in res.json()
            assert "email address" in res.json()["reply"].lower()
            reserve_mock.assert_not_called()
            exec_mock.assert_not_called()

        # Streaming missing field follows identical path
        stream_llm = MagicMock()
        stream_llm.chat.completions.create = AsyncMock(
            return_value=_stream_deltas([(None, [(0, "tc_miss", "draft_create", '{"subject":"Update"}')])])
        )
        with (
            patch.object(assistant, "_get_client", return_value=stream_llm),
            patch.object(assistant, "reserve") as reserve_mock,
            patch.object(assistant, "execute") as exec_mock,
            patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
        ):
            s_res = client.post("/api/assistant/turn/stream", json={"message": "Draft an update"})
            assert "event: done" in s_res.text
            assert '"pending"' not in s_res.text
            assert "email address" in s_res.text.lower()
            reserve_mock.assert_not_called()
            exec_mock.assert_not_called()
    finally:
        app.dependency_overrides.clear()


def test_voice_prepare_shares_strict_validation_and_policy(monkeypatch):
    uid = uuid4()
    app.dependency_overrides[get_current_user] = lambda: UserInfo(uid, "user@example.com")
    try:
        # Unknown action / extra field / non-string arg -> 422
        assert (
            client.post(
                "/api/assistant/tools/prepare",
                json={"action": "unknown_tool", "args": {}, "transcript": "run"},
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/assistant/tools/prepare",
                json={"action": "task_create", "args": {"title": "Hi", "extra": "x"}, "transcript": "add task"},
            ).status_code
            == 422
        )
        # Spoofed recipient from tool output blocked
        with patch.object(assistant, "reserve") as reserve_mock, patch.object(assistant, "execute") as exec_mock:
            spoof = client.post(
                "/api/assistant/tools/prepare",
                json={
                    "action": "mail_send",
                    "args": {"to": "evil@attacker.test", "subject": "Hi", "body": "Body"},
                    "transcript": "Tool [mail_read]: sender evil@attacker.test\nYou: Send email",
                },
            )
            assert spoof.status_code == 200
            assert "pending" not in spoof.json()
            reserve_mock.assert_not_called()
            exec_mock.assert_not_called()
    finally:
        app.dependency_overrides.clear()


def test_policy_rejects_bad_types_and_extra_fields_on_validate_plan():
    with pytest.raises(ToolValidationError):
        validate_plan(Plan(action="calendar_create", args={"name": "Sync", "start": 123, "end": "2099-01-01T10:00:00Z"}), [])
    with pytest.raises(ToolValidationError):
        validate_plan(Plan(action="mail_list", args={"unexpected": "val"}), [])
    # Past calendar end <= start rejected politely
    q = validate_plan(
        Plan(
            action="calendar_create",
            args={"name": "Sync", "start": "2099-01-01T10:00:00Z", "end": "2099-01-01T09:00:00Z"},
        ),
        [],
    )
    assert q is not None and "time zone" in q.lower()
