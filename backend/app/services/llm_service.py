import json
import logging
from typing import Any

from groq import AsyncGroq
import httpx

from app.services.usage import metered, capture_limits
from app.core.config import settings

logger = logging.getLogger(__name__)

_async_client: AsyncGroq | None = None


def _parse_json(text: str) -> dict[str, Any]:
    text = text.strip()
    
    # Try to find the start and end of the JSON block
    start = text.find('{')
    end = text.rfind('}')
    
    if start != -1 and end != -1 and end > start:
        json_str = text[start:end+1]
        try:
            return json.loads(json_str)
        except json.JSONDecodeError:
            pass # Fallback to original logic or raise
            
    # Original logic as fallback
    raw = text
    if raw.startswith("```"):
        raw = raw.split("\n", 1)[1]
        if "```" in raw:
            raw = raw.rsplit("```", 1)[0]
    return json.loads(raw.strip())


def _get_client() -> AsyncGroq:
    global _async_client
    if _async_client is None:
        if not settings.groq_api_key:
            raise RuntimeError("GROQ_API_KEY is not configured")
        _async_client = AsyncGroq(
            api_key=settings.groq_api_key,
            http_client=httpx.AsyncClient(event_hooks={"response": [capture_limits]}),
            timeout=httpx.Timeout(30.0, connect=10.0),
        )
    return _async_client


async def process_full_conversation(transcript: str, existing_profile: dict, timezone_str: str = "UTC") -> dict[str, Any]:
    from datetime import datetime
    import zoneinfo
    
    try:
        tz = zoneinfo.ZoneInfo(timezone_str)
    except Exception:
        tz = zoneinfo.ZoneInfo("UTC")
        
    current_time_user = datetime.now(tz).isoformat()
    
    prompt = (
        f"Time: {current_time_user} ({timezone_str})\n"
        "Task: Extract user action items and update profile from transcript. Exclude assistant actions.\n"
        "Output JSON:\n"
        "{\n"
        "  'extraction': {\n"
        "    'action_items': [{ 'title', 'description', 'due_date' (YYYY-MM-DD) }],\n"
        "    'reminders': [{ 'title', 'body', 'remind_at' (ISO-8601 offset) }]\n"
        "  },\n"
        "  'updated_profile': { 'people':[], 'projects':[], 'preferences':[], 'recurring_topics':[], 'facts':[] },\n"
        "  'memory_operations': [ { 'op':'upsert', 'node_type':'PERSON|EVENT|PREFERENCE|COMMITMENT|TOPIC|DECISION', 'primary_key':'stable name', 'summary':'short fact', 'payload':{} } ]\n"
        "}\nOnly include explicit facts. Never invent dates or commitments.\n"
        f"Profile: {json.dumps(existing_profile)}\n"
        f"Transcript: {transcript}"
    )

    try:
        client = _get_client()
        response = await metered(client.chat.completions.create, "background",
            model=settings.reasoning_llm_model,
            messages=[{"role": "user", "content": prompt}],
            temperature=0.1,
            max_tokens=2048,
            response_format={"type": "json_object"}
        )
        return _parse_json(response.choices[0].message.content)
    except Exception:
        raise


_PROFILE_KEYS = ("facts", "preferences", "people", "projects", "topics")
_PROFILE_FORMAT = {
    "type": "json_schema",
    "json_schema": {
        "name": "profile",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {key: {"type": "array", "items": {"type": "string"}} for key in _PROFILE_KEYS},
            "required": list(_PROFILE_KEYS),
            "additionalProperties": False,
        },
    },
}


async def extract_user_persona(you_messages: list[str], existing_profile: dict[str, Any]) -> dict[str, list[str]]:
    clean_lines = [line.strip() for line in you_messages if line and line.strip()]
    if not clean_lines:
        return {}
    snapshot = {
        key: list(existing_profile.get(key) or [])[:12]
        for key in ("facts", "preferences", "people", "projects", "topics")
    }
    prompt = (
        "Update the user's long-term personal butler profile using ONLY what the user explicitly said below.\n"
        "Rules:\n"
        "- Extract ONLY enduring personal details (items/pets/bikes owned, where things are kept, tastes/preferences, named people and relationships, ongoing long-term projects).\n"
        "- STRICTLY IGNORE transient app commands, searches, emails, drafts, Drive file lookups, one-off reminders, or single calendar events (never store phrases like 'looking for PDFs', 'searching Drive', or 'checking emails').\n"
        "- Keep existing accurate entries unless corrected by the user; merge concisely (max 12 per list, under 120 chars each).\n"
        "- Output valid JSON only with keys: facts, preferences, people, projects, topics.\n"
        f"Existing profile: {json.dumps(snapshot, ensure_ascii=False)}\n"
        "User messages:\n" + "\n".join(f"- {line[:400]}" for line in clean_lines[-20:])
    )
    client = _get_client()
    strict = settings.fast_llm_model in {"openai/gpt-oss-20b", "openai/gpt-oss-120b"}
    response = await metered(client.chat.completions.create, "background",
        model=settings.fast_llm_model,
        messages=[{"role": "user", "content": prompt}],
        temperature=0.1,
        max_tokens=3072,
        response_format=_PROFILE_FORMAT if strict else {"type": "json_object"},
        extra_body={"reasoning_effort": "low"} if strict else {},
    )
    choice = response.choices[0]
    if choice.finish_reason == "length" or not choice.message.content:
        raise RuntimeError("Incomplete profile response")
    parsed = json.loads(choice.message.content)
    if not isinstance(parsed, dict) or any(
        not isinstance(parsed.get(key), list) or any(not isinstance(item, str) for item in parsed[key])
        for key in _PROFILE_KEYS
    ):
        raise RuntimeError("Invalid profile response")
    return {
        key: [item.strip()[:140] for item in parsed[key] if item.strip()][:12]
        for key in _PROFILE_KEYS
    }
