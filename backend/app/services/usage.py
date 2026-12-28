"""Per-user consumption. No prompts, credentials or provider response bodies are stored."""
import logging
import re
from contextvars import ContextVar
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi import Depends, Request
from psycopg.types.json import Jsonb
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_current_user
from app.services.db import DatabaseService as DB

context = ContextVar("usage_request", default=None)
headers = ContextVar("provider_quota", default=None)
RATES = {"openai/gpt-oss-120b": (0.33, 0.71), "openai/gpt-oss-20b": (0.17, 0.36)}
log = logging.getLogger(__name__)


async def bind_usage(request: Request, user=Depends(get_current_user)):
    context.set((str(user.id), str(uuid4())))


def reset_time(value, now):
    parts = re.findall(r"(\d+(?:\.\d+)?)(ms|s|m|h|d)", value)
    if not parts or "".join(a + b for a, b in parts) != value:
        return None
    seconds = sum(float(a) * {"ms": .001, "s": 1, "m": 60, "h": 3600, "d": 86400}[b]
                  for a, b in parts)
    return (now + timedelta(seconds=seconds)).isoformat()


async def capture_limits(response):
    now = datetime.now(timezone.utc)
    quota = {}
    for unit in ("requests", "tokens"):
        h = response.headers
        limit = h.get("x-ratelimit-limit-" + unit, "")
        remaining = h.get("x-ratelimit-remaining-" + unit, "")
        if limit.isdigit() and remaining.isdigit() and int(limit):
            quota[unit] = dict(limit=int(limit), remaining=int(remaining),
                               reset=reset_time(h.get("x-ratelimit-reset-" + unit, ""), now))
    if quota:
        quota["observed"] = now.isoformat()
    headers.set(quota or None)


def record(category, model, usage=None, status=200, quota=None):
    if context.get() is None:
        return
    prompt = getattr(usage, "prompt_tokens", None)
    output = getattr(usage, "completion_tokens", None)
    cost = None
    if model in RATES and isinstance(prompt, int) and isinstance(output, int):
        a, b = RATES[model]
        cost = (prompt * a + output * b) / 1_000_000
    try:
        DB.execute(
            """INSERT INTO usage_events
               (user_id,request_id,category,model,prompt_tokens,completion_tokens,estimated_usd,status,quota)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            (*context.get(), category, model, prompt, output, cost, status, Jsonb(quota) if quota else None),
        )
    except Exception:
        log.warning("Could not record usage", exc_info=False)


async def metered(create, category, **options):
    model = options["model"]
    headers.set(None)
    try:
        result = await create(**options)
    except Exception as exc:
        await run_in_threadpool(record, category, model, None, getattr(exc, "status_code", None) or 503, headers.get())
        raise
    quota = headers.get()
    if options.get("stream") and hasattr(result, "__aiter__"):
        async def measured_stream():
            usage = None
            try:
                async for item in result:
                    usage = getattr(item, "usage", None) or getattr(getattr(item, "x_groq", None), "usage", None) or usage
                    yield item
            finally:
                await run_in_threadpool(record, category, model, usage, 200, quota)
        return measured_stream()
    await run_in_threadpool(record, category, model, getattr(result, "usage", None), 200, quota)
    return result
