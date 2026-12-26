from unittest.mock import patch
from uuid import uuid4

import pytest

from app.api.routes import assistant
from app.services.chunking import chunk_transcript
from app.services.vector_store import DB, search_user_context

MAIL = 'Tool [mail_list]: 1. id=aa subject="Budget" from="Kim" | 2. id=bb subject="Proposal" from="Kim"'
FILES = 'Tool [drive_search]: 1. id=ff name="Budget"'


@pytest.mark.parametrize("text,expected", [
    ("open the second email", "bb"), ("read the email from Kim", None),
    ("read the proposal", "bb"), ("read the sixth email", None),
    ("read #1", "aa"), ("read the last one", "bb"),
])
def test_selection(text, expected):
    plan = assistant.Plan(action="mail_read", args={"id": "aa"}, reply="")
    question = assistant.validate_plan(plan, [MAIL, FILES, text])
    if expected:
        assert question is None and plan.args["id"] == expected
    else:
        assert "Which email" in question


def test_follow_up_and_confirmation():
    uid = uuid4()
    with patch.object(assistant, "execute", return_value={"text": "hello"}) as execute:
        result = assistant.direct_read([MAIL, FILES, "read the second email"], uid)
        assert result["result"]["id"] == "bb"
        assert execute.call_args.args[2] == {"id": "bb"}
    with patch.object(assistant, "reserve", return_value="pending"), patch.object(assistant, "execute") as execute:
        body = assistant.VoiceTool(action="mail_trash", transcript=MAIL + "\nTool [mail_read]: id=bb subject=Proposal\ndelete it")
        assert assistant.prepare_voice_tool(body, uid)["pending"]
        execute.assert_not_called()


def test_new_results_replace_old():
    plan = assistant.Plan(action="mail_trash", reply="", args={"id": "bb"})
    assert assistant.validate_plan(plan, [MAIL, "Tool [mail_search]: no emails found", "trash the second"])


def test_long_transcript():
    text = "large paragraph " * 200
    parts = chunk_transcript(text)
    assert len(parts) > 1 and all(p in text and len(p) <= 900 for p in parts)


def test_keyword_fallback():
    uid = uuid4()
    row = {"payload": {"text": "Bluebird"}, "score": 0.3}
    with patch.object(assistant, "embed_text", side_effect=RuntimeError), patch.object(DB, "query", return_value=[row, row]) as query:
        result = assistant.execute(assistant.GoogleService(uid), "memory_search", {"query": "Bluebird"})
        assert len(result) == 1
        assert query.call_args.args[1] == (str(uid), str(uid), str(uid), None, "Bluebird", 15)


@pytest.mark.parametrize("request_text", ["Read email second", "read email about Proposal", "Read email reference: bb"])
def test_click_or_spoken_request(request_text):
    with patch.object(assistant, "execute", return_value={}) as execute:
        assistant.direct_read([MAIL, request_text], uuid4())
        assert execute.call_args.args[2] == {"id": "bb"}


@pytest.mark.parametrize("action,request_text,args", [
    ("task_create", "Please add a todo to pack", {"title": "Pack"}),
    ("reminder_create", "Remind me to pack", {"title": "Pack", "remind_at": "2099-01-01T10:00:00Z"}),
    ("memory_save", "Remember that I like tea", {"text": "I like tea"}),
])
def test_personal_actions_require_current_request(action, request_text, args):
    uid = uuid4()
    with patch.object(assistant, "reserve", return_value="pending") as reserve, patch.object(assistant, "execute") as execute:
        body = assistant.VoiceTool(action=action, args=args, transcript=request_text + "\nI might pack tomorrow")
        assert "pending" not in assistant.prepare_voice_tool(body, uid)
        reserve.assert_not_called()
        body.transcript = request_text
        assert assistant.prepare_voice_tool(body, uid)["pending"]
        execute.assert_not_called()


@pytest.mark.asyncio
async def test_indexing_cannot_create_personal_actions():
    from app.services import conversation_pipeline as pipeline
    with patch.object(pipeline, "embed_text", return_value=[1]), patch.object(DB, "upsert") as save:
        result = await pipeline.process_conversation(uuid4(), uuid4(), "You: I must buy milk", [])
        assert result == {"tasks": [], "reminders": [], "ai_error_type": None}
        assert save.call_count == 1
        assert save.call_args.args[0] == "memory_vectors"
        assert all(row["kind"] == "chunk" for row in save.call_args.args[1])


@pytest.mark.asyncio
async def test_index_only_changed_chunks():
    from app.services import conversation_pipeline as pipeline
    first = "A" * 900
    rows = [{"payload": {"text": first, "chunk_index": 0}}]
    with patch.object(DB, "query", return_value=rows), patch.object(DB, "upsert") as save, patch.object(pipeline, "embed_text", return_value=[1]) as embed:
        result = await pipeline.process_conversation(uuid4(), uuid4(), first + " changed", [])
        assert not result["ai_error_type"]
        embed.assert_called_once()
        assert [r["payload"]["chunk_index"] for r in save.call_args.args[1]] == [1]
