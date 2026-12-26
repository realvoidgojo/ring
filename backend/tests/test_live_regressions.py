import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from fastapi import HTTPException
from groq import RateLimitError

from app.api.routes import google_tasks
from app.core.config import settings
from app.services.assistant.provider import GroqAssistantAdapter


@pytest.mark.parametrize("stream", [False, True])
def test_rate_limit_uses_fast_model_once_before_output(stream):
    error = RateLimitError("limited", response=httpx.Response(429, request=httpx.Request("POST", "https://example.invalid")), body=None)
    client = MagicMock()
    create = AsyncMock(side_effect=[error, "ok"])
    client.chat.completions.create = create
    adapter = GroqAssistantAdapter(lambda: client)
    assert asyncio.run(adapter._request([], stream=stream)) == "ok"
    first, second = create.await_args_list
    assert first.kwargs["model"] == settings.reasoning_llm_model
    assert second.kwargs == {**first.kwargs, "model": settings.fast_llm_model}


@pytest.mark.parametrize("failure,status", [(None, 400), (TimeoutError(), 502)])
def test_disconnected_calendar_does_not_end_ring_session(failure, status):
    with patch.object(google_tasks, "get_calendar_tools", return_value={}, side_effect=failure):
        with pytest.raises(HTTPException) as exc:
            google_tasks.list_calendar_events("synthetic")
        assert exc.value.status_code == status
