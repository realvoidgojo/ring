from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from fastapi import Response
import httpx
import pytest

from app.services import usage, chunking
from app.api.routes.usage import usage as report
from app.core.config import settings
from app.services.retrieval import hybrid, terms


@pytest.mark.parametrize("query,expanded", [("PTO", "leave"), ("CI", "integration"), ("ARR", "revenue")])
def test_vocabulary(query, expanded):
    assert terms(query)[expanded] < 1
    result = hybrid(query, [{"id": 1}, {"id": 2}], ["unrelated", expanded], .5, 6)
    assert [r["id"] for r in result] == [2]


def test_mixed_retrieval_and_dynamic_count():
    passages = ["ticket ABC-123"] + [f"engineering memo {i}" for i in range(10)]
    rows = [dict(id=i, similarity=.2 if i == 0 else .8) for i in range(11)]
    hits = hybrid("ABC-123", rows, passages, .5, 12)
    assert len(hits) == 3 and hits[0]["id"] == 0
    assert len(hybrid("compose email about engineering memo ABC-123", rows, passages, .5, 12)) == 6
    assert len(hybrid("compare engineering", rows, passages, .5, 12)) == 10


def test_overlap_and_fifth_boundary():
    text = "word " * 1000
    with patch.object(chunking, "topic_break", return_value=600) as choose:
        chunks = chunking.chunk_transcript(text)
    assert choose.called and len(chunks[4]) <= 600
    assert all(left[-40:] in right[:100] for left, right in zip(chunks, chunks[1:]))


def test_reset_duration():
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    assert usage.reset_time("2m59.56s", now).startswith("2026-01-01T00:02:59.56")
    assert usage.reset_time("n/a", now) is None


@pytest.mark.asyncio
async def test_usage_stream_once():
    async def stream():
        yield SimpleNamespace()
        yield SimpleNamespace(x_groq=SimpleNamespace(usage=SimpleNamespace(prompt_tokens=10, completion_tokens=5)))
    async def create(**kwargs):
        await usage.capture_limits(httpx.Response(200, headers={
            "x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-tokens": "1300",
            "x-ratelimit-reset-tokens": "2s",
        }))
        return stream()
    user = str(uuid4())
    token = usage.context.set((user, str(uuid4())))
    try:
        with patch.object(usage.DB, "execute") as save:
            result = await usage.metered(create, "chat", model="openai/gpt-oss-20b", stream=True)
            assert len([item async for item in result]) == 2
            save.assert_called_once()
            args = save.call_args.args[1]
            assert args[0] == user and args[4:6] == (10, 5) and args[6] > 0
            assert args[-1].obj["tokens"]["remaining"] == 1300
    finally:
        usage.context.reset(token)


def test_usage_scoped(monkeypatch):
    uid = uuid4()
    monkeypatch.setattr(settings, "usage_owner_id", str(uuid4()))
    with patch.object(usage.DB, "query", side_effect=[[], [], [{"requests": 0}], [{"n": 0}]]) as query:
        assert report(Response(), uid)["limits"] == []
        assert all(call.args[1] == (str(uid),) for call in query.call_args_list)
