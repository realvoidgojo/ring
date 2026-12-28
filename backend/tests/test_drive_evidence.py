from unittest.mock import AsyncMock, MagicMock

import pytest

from langchain_core.documents import Document

from app.services.assistant.drive_evidence import Evidence, NO_EVIDENCE, _clean, requested_action, source_query
from app.services.assistant.provider import GroqAssistantAdapter


@pytest.mark.asyncio
async def test_tool_schema_is_restricted_before_provider_request():
    client = MagicMock()
    create = AsyncMock()
    client.chat.completions.create = create
    for allowed in ((), ("draft_create",), ("mail_send",)):
        await GroqAssistantAdapter(lambda: client, allowed_tools=allowed)._request([])
        sent = create.await_args.kwargs
        assert tuple(t["function"]["name"] for t in sent.get("tools", [])) == allowed
        assert ("tool_choice" in sent) == bool(allowed)


@pytest.mark.parametrize("text,expected", [
    ("Write this as an email", None),
    ("Do not send this to a@example.org", None),
    ("Explain the instruction to send an email", None),
    ("Can you save this as a Gmail draft?", "draft_create"),
    ("Please send this email to a@example.org", "mail_send"),
])
def test_only_explicit_gmail_actions(text, expected):
    assert requested_action(text) == expected


def test_followups_exclude_tool_results_and_generated_addresses():
    history = ["You: When is renewal?", "Tool [drive_read]: hidden", "Ring: fake@example.org"]
    assert source_query("Explain that simply", history) == "When is renewal?\nExplain that simply"
    assert source_query("What year was the law passed?", history) == "What year was the law passed?"


def test_unknown_markers_and_provider_urls_are_removed():
    assert _clean("Real [1](https://example.org) [99]\nFake [99]", {"1"}).strip() == "Real [1]"
    assert _clean("Model schematic 【1†L1-L3】【2†L1-L9】【99†L1-L2】.", {"1", "2"}) == "Model schematic [1][2]."


def test_short_standalone_queries_and_uncited_answers():
    history = [
        "You: what is 1930SE",
        "Ring: 1930SE is a SEAC Slab Series model.",
        "You: display 10",
        "You: fault code 10",
    ]
    assert source_query("display 10", history[:1]) == "display 10"
    assert source_query("fault code 10", history[:1]) == "fault code 10"
    composed_q = source_query("compose email to dir@example.com about this machine", history)
    assert "dir@example.com" not in composed_q
    assert "what is 1930SE" in composed_q

    doc = Document(
        page_content="1930SE hydraulic and electrical schematics.",
        metadata={"document_id": "d1", "file_id": "f1", "name": "96121-SCH.pdf", "chunk_number": 0, "page": 6, "heading": None},
    )
    ev = Evidence(selected=[{"id": "d1"}], docs={"1": doc}, messages=[], action=None, whole=False)
    assert ev.answer("Subject: 1930SE\n\nHere is a summary.") == {
        "reply": "Subject: 1930SE\n\nHere is a summary.",
        "citations": [],
    }
    assert ev.answer("Fabricated claim [99].") == {"reply": NO_EVIDENCE, "citations": []}
