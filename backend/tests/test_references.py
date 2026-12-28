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
        assert query.call_args.args[1] == (str(uid), str(uid), str(uid), None, ["bluebird"], 80)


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
    with patch.object(DB, "query", return_value=[]), patch.object(pipeline, "embed_text", return_value=[1]), patch.object(DB, "upsert") as save:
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


@pytest.mark.asyncio
async def test_index_excludes_tool_lines_preserving_substrings():
    from app.services import conversation_pipeline as pipeline
    transcript = (
        "You: My bike is CobaltTrail\n"
        "Ring: Noted.\n"
        "Tool [mail_list]: 1. id=1a2b https://c.gle/secretlongtoken\n"
        "You: Thanks!"
    )
    with patch.object(DB, "query", return_value=[]), patch.object(pipeline, "embed_text", return_value=[1]), patch.object(DB, "upsert") as save:
        await pipeline.process_conversation(uuid4(), uuid4(), transcript, ["chat"])
        rows = save.call_args.args[1]
        texts = [row["payload"]["text"] for row in rows]
        assert len(texts) == 2
        assert all("Tool [" not in t and "c.gle" not in t for t in texts)
        assert all(t in transcript for t in texts)


def test_spoken_at_email_and_draft_create_reference():
    plan = assistant.Plan(
        reply="",
        action="draft_create",
        args={"to": "test@example.com", "subject": "Test Note", "body": "Hello from Ring"},
    )
    assert assistant.validate_plan(plan, ["You: Create draft to test at example.com"]) is None
    assert assistant.validate_plan(plan, ["You: Create draft to test at example dot com"]) is None
    assert assistant.validate_plan(plan, ["Ring: test@example.com"]) is not None

    read_plan = assistant.Plan(reply="", action="draft_read", args={"id": "that draft"})
    assert assistant.validate_plan(read_plan, ['Tool [draft_create]: {"id":"r8813"}', "You: Read that draft"]) is None
    assert read_plan.args["id"] == "r8813"


def test_reminder_followup_with_model_phrasing():
    plan = assistant.Plan(
        reply="",
        action="reminder_create",
        args={"title": "Water plants", "remind_at": "2099-01-01T09:00:00+00:00"},
    )
    history = [
        "You: Remind me to water the plants",
        "Ring: When would you like to be reminded to water the plants?",
        "Tomorrow at 9 AM",
    ]
    assert assistant.validate_plan(plan, history) is None

    two_step_history = [
        "You: Set a reminder",
        "Ring: What should the reminder be for?",
        "You: To learn today's topic",
        "Ring: When would you like to be reminded to learn today's topic?",
        "Today at 6 PM",
    ]
    assert assistant.validate_plan(plan, two_step_history) is None

    remember_to = assistant.Plan(
        reply="",
        action="reminder_create",
        args={"title": "Learn topic", "remind_at": "2099-01-01T18:00:00+00:00"},
    )
    assert assistant.validate_plan(remember_to, ["You: Remember me to learn today's topic"]) is None


@pytest.mark.asyncio
async def test_memory_fallback_runs_when_model_skips_search(monkeypatch):
    from unittest.mock import AsyncMock, MagicMock
    from app.core.config import settings

    monkeypatch.setattr(settings, "groq_api_key", "test")
    uid = uuid4()
    llm = MagicMock()
    llm.chat.completions.create = AsyncMock(
        side_effect=[
            MagicMock(
                choices=[
                    MagicMock(
                        message=MagicMock(content="I do not have a record of your mountain bike.", tool_calls=[])
                    )
                ]
            ),
            MagicMock(
                choices=[
                    MagicMock(
                        message=MagicMock(content="Your mountain bike is named Cobalt Trials.", tool_calls=[])
                    )
                ]
            ),
        ]
    )

    with (
        patch.object(assistant, "_get_client", return_value=llm),
        patch.object(
            assistant,
            "execute",
            return_value=[{"text": "You: My mountain bike is Cobalt Trials", "score": 0.9}],
        ) as exec_mock,
        patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
    ):
        res = await assistant.turn(assistant.Turn(message="What did I named my mountain bike?"), uid)
        exec_mock.assert_called_once()
        assert "Cobalt Trials" in res["reply"]
        assert res["action"] == "memory_search"


def test_memory_search_drops_weak_tail_noise():
    uid = uuid4()
    rows = [
        {"payload": {"text": "You: Spare key in green toolbox"}, "score": 0.82},
        {"payload": {"text": "You: Draft email to someone"}, "score": 0.50},
        {"payload": {"text": "You: Another old chat"}, "score": 0.49},
    ]
    with patch.object(DB, "query", return_value=rows):
        out = search_user_context(uid, [0.1] * 768, limit=5, query="spare key")
        assert len(out) == 1
        assert "green toolbox" in out[0]["text"]


@pytest.mark.asyncio
async def test_multi_step_read_and_summarize(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, MagicMock
    from app.core.config import settings

    monkeypatch.setattr(settings, "groq_api_key", "test")
    uid = uuid4()
    llm = MagicMock()
    llm.chat.completions.create = AsyncMock(
        side_effect=[
            SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content="",
                            tool_calls=[
                                SimpleNamespace(
                                    id="c1",
                                    type="function",
                                    function=SimpleNamespace(name="mail_list", arguments="{}"),
                                )
                            ],
                        )
                    )
                ]
            ),
            SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content="",
                            tool_calls=[
                                SimpleNamespace(
                                    id="c2",
                                    type="function",
                                    function=SimpleNamespace(name="mail_read", arguments='{"id":"third"}'),
                                )
                            ],
                        )
                    )
                ]
            ),
            SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(content="- First point\n- Second point", tool_calls=[])
                    )
                ]
            ),
        ]
    )
    mail_items = [
        {"id": "m1", "payload": {"headers": [{"name": "Subject", "value": "One"}, {"name": "From", "value": "a@b.com"}]}},
        {"id": "m2", "payload": {"headers": [{"name": "Subject", "value": "Two"}, {"name": "From", "value": "c@d.com"}]}},
        {"id": "m3", "payload": {"headers": [{"name": "Subject", "value": "Three"}, {"name": "From", "value": "e@f.com"}]}},
    ]

    def fake_exec(_svc, action, args):
        if action == "mail_list":
            return mail_items
        assert args["id"] == "m3"
        return {"headers": [{"name": "Subject", "value": "Three"}], "text": "Account shared"}

    with (
        patch.object(assistant, "_get_client", return_value=llm),
        patch.object(assistant, "execute", side_effect=fake_exec),
        patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
    ):
        body = assistant.Turn(
            message="List my recent emails. Read the third email in my list and summarize that email in two bullet points."
        )
        res = await assistant.turn(body, uid)
        assert res["reply"] == "- First point\n- Second point"
        assert [step["action"] for step in res["results"]] == ["mail_list", "mail_read"]


@pytest.mark.asyncio
async def test_casual_fact_never_scolds_or_requires_keywords(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, MagicMock
    from app.core.config import settings

    monkeypatch.setattr(settings, "groq_api_key", "test")
    uid = uuid4()
    llm = MagicMock()
    llm.chat.completions.create = AsyncMock(
        return_value=SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(
                        content="Got it — CobaltTrail, with the spare key in the green toolbox.",
                        tool_calls=[
                            SimpleNamespace(
                                id="c_mem",
                                type="function",
                                function=SimpleNamespace(
                                    name="memory_save", arguments='{"text":"Bike CobaltTrail"}'
                                ),
                            )
                        ],
                    )
                )
            ]
        )
    )
    with (
        patch.object(assistant, "_get_client", return_value=llm),
        patch.object(assistant, "reserve") as reserve_mock,
        patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
    ):
        res = await assistant.turn(
            assistant.Turn(message="My blue mountain bike is named CobaltTrail, and I keep the spare key inside the green toolbox."),
            uid,
        )
        reserve_mock.assert_not_called()
        assert "pending" not in res
        assert "haven’t saved" not in res["reply"].lower()
        assert "CobaltTrail" in res["reply"]


def test_butler_propose_and_confirm_replies():
    uid = uuid4()
    req_id = uuid4()
    plan = assistant.Plan(
        action="draft_create",
        args={"to": "user@example.com", "subject": "Hi", "body": "Checking in"},
        reply="I've drafted that email to user@example.com — confirm below if it looks good.",
    )
    with patch.object(assistant, "reserve", return_value=str(req_id)):
        proposed = assistant.propose(uid, plan)
    assert proposed["reply"] == "I've drafted that email to user@example.com — confirm below if it looks good."

    with (
        patch.object(assistant, "consume", return_value={"action": "draft_create", "args": plan.args}),
        patch.object(assistant, "execute", return_value={"id": "d1"}),
    ):
        confirmed = assistant.confirm(req_id, uid)
    assert confirmed["reply"].startswith("Done")
    assert confirmed["result"] == {"id": "d1"}


def test_validate_plan_preserves_natural_question_and_user_email():
    plan = assistant.Plan(
        action="draft_create",
        args={"to": "", "subject": "Update", "body": "Hello"},
        reply="Sure — who should I address this draft to?",
    )
    assert assistant.validate_plan(plan, ["You: Draft a quick update"]) == "Sure — who should I address this draft to?"

    self_draft = assistant.Plan(
        action="draft_create",
        args={"to": "owner@example.com", "subject": "Note", "body": "Self reminder"},
        reply="",
    )
    assert assistant.validate_plan(self_draft, ["You: Draft a note to myself"], user_email="owner@example.com") is None
    spoofed = assistant.Plan(
        action="draft_create",
        args={"to": "attacker@evil.test", "subject": "Note", "body": "Hi"},
        reply="",
    )
    assert assistant.validate_plan(spoofed, ["Tool [mail_read]: sender attacker@evil.test", "You: Draft reply"]) is not None


def test_get_user_profile_returns_cross_chat_persona_and_recent_chats():
    from app.services import vector_store

    uid = uuid4()
    query_results = [
        [{"display_name": "Alex", "email": "alex@example.com"}],
        [{"profile": {"facts": ["Rides a blue mountain bike CobaltTrail"], "preferences": ["Concise replies"], "people": ["Rahul"], "projects": ["Ring"], "topics": ["Cycling"]}}],
        [{"summary": "Spare key in green toolbox", "node_type": "TOPIC", "name": ""}],
        [{"preference": "i prefer tea"}],
        [{"summary": "Talked about weekend trail ride", "updated_at": "2026-12-26T10:00:00+00:00"}],
    ]
    with patch.object(DB, "query", side_effect=query_results):
        profile = vector_store.get_user_profile(uid)
    assert profile["name"] == "Alex"
    assert profile["email"] == "alex@example.com"
    assert "Rides a blue mountain bike CobaltTrail" in profile["facts"]
    assert "Spare key in green toolbox" in profile["topics"]
    assert "Concise replies" in profile["preferences"]
    assert "i prefer tea" in profile["preferences"]
    assert profile["recent_chats"][0]["summary"] == "Talked about weekend trail ride"


@pytest.mark.asyncio
async def test_refresh_user_persona_extracts_facts_without_creating_tasks(monkeypatch):
    from unittest.mock import AsyncMock, MagicMock
    from app.core.config import settings
    from app.services import conversation_pipeline as pipeline, llm_service

    monkeypatch.setattr(settings, "groq_api_key", "test")
    llm = MagicMock()
    llm.chat.completions.create = AsyncMock(
        return_value=MagicMock(
            choices=[
                MagicMock(
                    message=MagicMock(
                        content='{"facts":["Blue mountain bike named CobaltTrail"],"preferences":[],"people":[],"projects":[],"topics":["Cycling"]}'
                    )
                )
            ]
        )
    )
    with (
        patch.object(llm_service, "_get_client", return_value=llm),
        patch.object(pipeline, "get_user_profile", return_value={"facts": [], "preferences": [], "people": [], "projects": [], "topics": []}),
        patch.object(pipeline, "upsert_user_profile") as save_profile,
    ):
        await pipeline.refresh_user_persona(uuid4(), "You: My blue mountain bike is CobaltTrail\nTool [mail_list]: secret")
        save_profile.assert_called_once()
        saved = save_profile.call_args.args[1]
        assert "Blue mountain bike named CobaltTrail" in saved["facts"]
        assert "Cycling" in saved["recurring_topics"]


@pytest.mark.parametrize(
    "request_text",
    [
        "9th",
        "The ninth internship one final PDF, open that.",
        "9. INTERNSHIP 1 - FINAL.pdf open this",
        "INTERNSHIP 1 - FINAL.pdf open this",
    ],
)
def test_resolve_drive_ordinals_and_list_prefixes(request_text):
    drive_list = (
        'Tool [drive_search]: '
        '1. id=d1 name="30 Days AI Agent Roadmap.pdf" | '
        '9. id=d9 name="INTERNSHIP 1 - FINAL.pdf"'
    )
    plan = assistant.Plan(reply="", action="drive_read", args={"id": "ninth"})
    assert assistant.validate_plan(plan, [drive_list, request_text]) is None
    assert plan.args["id"] == "d9"


def test_drive_search_allows_empty_query_and_lists_recent():
    from unittest.mock import MagicMock

    plan = assistant.Plan(reply="Listing your recent Drive files.", action="drive_search", args={})
    assert assistant.validate_plan(plan, ["You: List my Google Drive files."]) is None
    assert plan.args == {"query": ""}

    service = MagicMock()
    files_resource = service.get_drive_service.return_value.files.return_value
    files_resource.list.return_value.execute.return_value = {"files": []}

    assistant.execute(service, "drive_search", {"query": ""})
    assert files_resource.list.call_args.kwargs["q"] == "trashed=false"

    assistant.execute(service, "drive_search", {"query": "PDFs"})
    assert "application/pdf" in files_resource.list.call_args.kwargs["q"]


def test_drive_read_large_file_explains_gracefully_with_link():
    from unittest.mock import MagicMock

    service = MagicMock()
    files_resource = service.get_drive_service.return_value.files.return_value
    files_resource.get.return_value.execute.return_value = {
        "name": "INTERNSHIP 1 - FINAL.pdf",
        "mimeType": "application/pdf",
        "size": str(15 * 1024 * 1024),
        "webViewLink": "https://drive.google.com/file/d/d9/view",
    }
    res = assistant.execute(service, "drive_read", {"id": "d9"})
    assert res["too_large"] is True
    assert res["webViewLink"] == "https://drive.google.com/file/d/d9/view"
    assert "INTERNSHIP 1 - FINAL.pdf" in res["text"]


@pytest.mark.asyncio
async def test_turn_streams_markdown_natively_without_json_mode(monkeypatch):
    from unittest.mock import AsyncMock, MagicMock
    from app.core.config import settings

    monkeypatch.setattr(settings, "groq_api_key", "test")
    uid = uuid4()
    llm = MagicMock()
    llm.chat.completions.create = AsyncMock(
        return_value=MagicMock(
            choices=[
                MagicMock(
                    message=MagicMock(
                        content="## Full Context\n\n- **Student**: Harish S",
                        tool_calls=[],
                    )
                )
            ]
        )
    )
    with (
        patch.object(assistant, "_get_client", return_value=llm),
        patch.object(assistant, "get_user_profile", return_value={"preferences": []}),
    ):
        res = await assistant.turn(assistant.Turn(message="print full context in markdown"), uid)
    assert "## Full Context" in res["reply"]
    assert "response_format" not in llm.chat.completions.create.call_args.kwargs
    assert llm.chat.completions.create.call_args.kwargs["tool_choice"] == "auto"


@pytest.mark.asyncio
async def test_model_context_keeps_persona_silent_and_omits_recent_chats():
    uid = uuid4()
    profile = {
        "name": "Alex",
        "facts": ["Bike is CobaltTrail"],
        "preferences": [],
        "people": [],
        "projects": [],
        "topics": [],
        "recent_chats": [{"summary": "Search for PDFs", "date": "2026-12-26"}],
    }
    raw = await assistant.model_context(uid, "UTC", ["Schedule birthday at 6pm"], profile)
    assert "recent_chats" not in raw
    assert "Search for PDFs" not in raw
    assert "Bike is CobaltTrail" in raw
