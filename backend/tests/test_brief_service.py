import pytest
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4
from app.services.brief_service import generate_text_brief


@pytest.fixture(autouse=True)
def mock_key(monkeypatch):
    monkeypatch.setattr("app.services.brief_service.settings.groq_api_key", "test")


@pytest.mark.asyncio
async def test_generate_text_brief_no_memories():
    with patch("app.services.brief_service.AsyncGroq") as mock_groq:
        mock_client = MagicMock()
        mock_groq.return_value = mock_client
        mock_client.chat.completions.create = AsyncMock(return_value=MagicMock())
        mock_client.chat.completions.create.return_value.choices[
            0
        ].message.content = "Concise brief with no past context."

        brief = await generate_text_brief(
            user_id=uuid4(),
            event_summary="Test Meeting",
            event_attendees=["test@example.com"],
            relevant_memories=[],
        )

        assert "Concise brief" in brief
        assert mock_client.chat.completions.create.called


@pytest.mark.asyncio
async def test_generate_text_brief_with_memories():
    memories = [
        {"node_type": "DECISION", "text": "Decided to use React for frontend."},
        {"node_type": "COMMITMENT", "text": "Finish the brief service by Friday."},
        {"node_type": "PERSON", "text": "John Doe is the CEO."},
    ]

    with patch("app.services.brief_service.AsyncGroq") as mock_groq:
        mock_client = MagicMock()
        mock_groq.return_value = mock_client
        mock_client.chat.completions.create = AsyncMock(return_value=MagicMock())
        mock_client.chat.completions.create.return_value.choices[
            0
        ].message.content = "Detailed brief with context."

        brief = await generate_text_brief(
            user_id=uuid4(),
            event_summary="Strategic Planning",
            event_attendees=["ceo@example.com"],
            relevant_memories=memories,
        )

        assert "Detailed brief" in brief
        # Verify context grouping was likely included in prompt (hard to check raw prompt easily here but can verify call)
        args, kwargs = mock_client.chat.completions.create.call_args
        system_msg = kwargs["messages"][0]["content"]
        assert "DECISION" in system_msg
        assert "React" in system_msg


@pytest.mark.asyncio
async def test_generate_text_brief_error_fallback():
    with patch("app.services.brief_service.AsyncGroq") as mock_groq:
        mock_client = MagicMock()
        mock_groq.return_value = mock_client
        mock_client.chat.completions.create = AsyncMock(return_value=MagicMock())
        mock_client.chat.completions.create.side_effect = Exception("LLM Timeout")

        brief = await generate_text_brief(
            user_id=uuid4(),
            event_summary="Emergency Meeting",
            event_attendees=["ops@example.com"],
            relevant_memories=[],
        )

        assert "Briefing for Emergency Meeting" in brief
        assert "ops@example.com" in brief
