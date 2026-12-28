from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services.assistant.drive_evidence import _clean, requested_action, source_query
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
