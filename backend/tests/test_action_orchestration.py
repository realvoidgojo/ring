"""Tests for unified action orchestration, multi-turn action state, suggestions, and receipts."""
from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app.api.deps import UserInfo, get_current_user
from app.api.routes import assistant
from app.core.config import settings
from app.main import app
from app.services.assistant import action_state
from app.services.assistant.drive_evidence import requested_action, requested_tools_for_message
from app.services.assistant.planning import Turn
from app.services.assistant.provider import GroqAssistantAdapter, ProviderTurn


def test_multiline_send_and_tool_resolution():
    assert requested_action("Your Name was Fior\n\nsend this email to him") == "mail_send"
    assert requested_action("compose email to a@example.com") is None
    caps = {"integrations": {"mail": True, "calendar": True, "drive": True}}
    assert requested_tools_for_message("What is on my calendar?", caps) == ("calendar_list",)
    assert requested_tools_for_message("Schedule a calendar event tomorrow at 10am", caps) == ("calendar_create",)
    assert requested_tools_for_message("Add a task to finish chapters 4-6", caps) == ("task_create",)
    assert requested_tools_for_message("When is the renewal date?", caps) == ()


def test_extract_suggested_actions_preserves_verified_recipient_and_citations():
    reply = (
        "**Subject:** Day 5 Reminder\n"
        "**To:** dir.harishsivaraman@gmail.com\n\n"
        "Hi Harish,\n\nPlease complete chapters 4-6 [2].\n\nBest regards,\nFior"
    )
    citations = [{"id": 2, "document_id": "doc-1", "chunk_number": 1, "name": "Roadmap.pdf", "url": "https://drive.google.com/open?id=f1", "page": 2, "heading": None}]
    caps = {"integrations": {"mail": True, "calendar": True, "drive": True}}

    # Verified recipient in user turns
    suggestions = action_state.extract_suggested_actions(
        reply,
        "compose email to dir.harishsivaraman@gmail.com",
        citations,
        caps,
        ["You: compose email to dir.harishsivaraman@gmail.com"],
    )
    assert [s["action"] for s in suggestions] == ["mail_send", "draft_create", "copy"]
    assert suggestions[0]["args"]["to"] == "dir.harishsivaraman@gmail.com"
    assert suggestions[0]["missing_fields"] == []
    assert suggestions[0]["citations"] == citations
    assert "[2]" not in suggestions[0]["args"]["body"]

    # Untrusted recipient not supplied by user is stripped
    untrusted_reply = reply.replace("dir.harishsivaraman@gmail.com", "evil@attacker.test")
    untrusted_suggestions = action_state.extract_suggested_actions(
        untrusted_reply,
        "compose email about Day 5",
        citations,
        caps,
        ["You: compose email about Day 5"],
    )
    assert untrusted_suggestions[0]["args"]["to"] == ""
    assert untrusted_suggestions[0]["missing_fields"] == ["to"]


def test_build_execution_receipt_includes_gmail_provider_id():
    receipt = action_state.build_execution_receipt(
        "mail_send",
        {"to": "a@example.com", "subject": "Hello", "body": "Body"},
        {"id": "18f123abc", "threadId": "thr1"},
    )
    assert receipt["status"] == "succeeded"
    assert receipt["title"] == "Email sent"
    assert receipt["provider_id"] == "18f123abc"
    assert "a@example.com" in receipt["summary"]


@pytest.mark.asyncio
async def test_multiturn_slot_fill_and_refinement_with_active_action(monkeypatch):
    uid = uuid4()
    cid = uuid4()
    act_id = uuid4()
    citations = [{"id": 2, "document_id": "d1", "chunk_number": 0, "name": "Roadmap.pdf", "url": "https://drive.google.com/open?id=f1", "page": 2, "heading": None}]

    # 1. Missing recipient slot-fill
    active_missing = {
        "id": act_id,
        "action": "mail_send",
        "status": "awaiting_fields",
        "args": {"to": "", "subject": "Day 5", "body": "Finish chapters 4-6."},
        "missing_fields": ["to"],
        "citations": citations,
    }
    monkeypatch.setattr(assistant, "get_active_action", lambda u, c: active_missing)
    monkeypatch.setattr(assistant, "reserve", lambda u, kind, op: "pending-123")
    monkeypatch.setattr(assistant, "save_action_state", lambda *a, **kw: {"id": act_id})

    body = Turn(conversation_id=cid, message="dir.harishsivaraman@gmail.com")
    res = await assistant._try_active_action_turn(uid, body, {"integrations": {"mail": True}})
    assert res is not None
    assert res["pending"] == "pending-123"
    assert res["args"]["to"] == "dir.harishsivaraman@gmail.com"
    assert res["citations"] == citations

    # 2. Refinement + send ("Your Name was Fior\n\nsend this email to him")
    active_draft = {
        "id": act_id,
        "action": "mail_send",
        "status": "drafting",
        "args": {"to": "dir.harishsivaraman@gmail.com", "subject": "Day 5", "body": "Best regards,\n[Your Name]"},
        "missing_fields": [],
        "citations": citations,
    }
    monkeypatch.setattr(assistant, "get_active_action", lambda u, c: active_draft)
    monkeypatch.setattr(
        GroqAssistantAdapter,
        "complete_turn",
        AsyncMock(return_value=ProviderTurn('{"subject":"Day 5","body":"Best regards,\\nFior"}')),
    )
    res2 = await assistant._try_active_action_turn(
        uid,
        Turn(conversation_id=cid, message="Your Name was Fior\n\nsend this email to him"),
        {"integrations": {"mail": True}},
    )
    assert res2 is not None
    assert res2["pending"] == "pending-123"
    assert res2["args"]["to"] == "dir.harishsivaraman@gmail.com"
    assert "Fior" in res2["args"]["body"]
    assert res2["citations"] == citations


def test_confirm_action_record_is_idempotent_and_preserves_on_failure(monkeypatch):
    uid = uuid4()
    act_id = uuid4()
    store = {
        "id": act_id,
        "user_id": uid,
        "action": "mail_send",
        "status": "awaiting_confirmation",
        "args": {"to": "a@example.com", "subject": "Sub", "body": "Hi"},
        "citations": [],
        "provider_result": None,
    }

    def fake_query(sql, params=()):
        if "SELECT * FROM conversation_actions" in sql:
            return [dict(store)]
        if "SET status = 'executing'" in sql:
            if store["status"] in ("drafting", "awaiting_fields", "awaiting_confirmation", "failed"):
                store["status"] = "executing"
                store["args"] = params[0].obj
                return [dict(store)]
            return []
        return []

    def fake_execute(sql, params=()):
        if "SET status = 'failed'" in sql:
            store["status"] = "failed"
        elif "SET status = 'succeeded'" in sql:
            store["status"] = "succeeded"
            store["provider_result"] = params[0].obj

    monkeypatch.setattr(action_state.DB, "query", fake_query)
    monkeypatch.setattr(action_state.DB, "execute", fake_execute)

    calls = 0

    def fail_then_succeed(action, args):
        nonlocal calls
        calls += 1
        if calls == 1:
            raise RuntimeError("transient error")
        return {"id": "msg-99"}

    with pytest.raises(Exception):
        action_state.confirm_action_record(uid, act_id, None, fail_then_succeed)
    assert store["status"] == "failed"

    out1 = action_state.confirm_action_record(uid, act_id, {"subject": "Edited"}, fail_then_succeed)
    assert out1["receipt"]["provider_id"] == "msg-99"
    assert store["args"]["subject"] == "Edited"
    assert calls == 2

    # Second confirm replays cached receipt without executing again
    out2 = action_state.confirm_action_record(uid, act_id, None, fail_then_succeed)
    assert out2["receipt"]["provider_id"] == "msg-99"
    assert calls == 2


def test_capabilities_endpoint(monkeypatch):
    client = TestClient(app)
    uid = uuid4()
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: UserInfo(uid))
    monkeypatch.setattr(settings, "database_url", "postgresql://fake")
    monkeypatch.setattr(
        action_state.DB,
        "query",
        lambda sql, params=(): [{"enabled_calendar": True, "enabled_drive": True, "enabled_mail": False, "enabled_tasks": True, "refresh_token": "tok"}],
    )
    res = client.get("/api/assistant/capabilities")
    assert res.status_code == 200
    data = res.json()
    assert data["google_connected"] is True
    assert data["integrations"] == {"mail": False, "calendar": True, "drive": True, "tasks": True}
    by_action = {a["action"]: a["available"] for a in data["actions"]}
    assert by_action["mail_send"] is False
    assert by_action["calendar_create"] is True
    assert by_action["task_create"] is True
