import json
import logging
from typing import Any

from groq import AsyncGroq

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
        _async_client = AsyncGroq(api_key=settings.groq_api_key)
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
        "    'reminders': [{ 'title', 'body', 'remind_at' (ISO-8601 offset) }],\n"
        "    'notion_actions': [{ 'action': 'create'|'update'|'append', 'title', 'content', 'query' }]\n"
        "  },\n"
        "  'updated_profile': { 'people':[], 'projects':[], 'preferences':[], 'recurring_topics':[], 'facts':[] }\n"
        "}\n\n"
        "CRITICAL: If the transcript indicates an action (like renaming a note or appending content) has ALREADY been successfully completed by the assistant during the call, DO NOT include it in notion_actions. Only include pending actions the assistant promised but didn't execute, or that the user requested but weren't addressed.\n\n"
        f"Profile: {json.dumps(existing_profile)}\n"
        f"Transcript: {transcript}"
    )

    try:
        client = _get_client()
        response = await client.chat.completions.create(
            model=settings.reasoning_llm_model,
            messages=[{"role": "user", "content": prompt}],
            temperature=0.1,
            max_tokens=2048,
            response_format={"type": "json_object"}
        )
        return _parse_json(response.choices[0].message.content)
    except Exception as e:
        logger.error(f"Error in process_full_conversation: {e}")
        return {"extraction": {"action_items": [], "reminders": [], "notion_actions": []}, "updated_profile": existing_profile}


async def merge_memory_profile(existing_profile: dict, transcript: str) -> dict:
    prompt = (
        "Task: Merge new conversation facts into the existing profile JSON.\n"
        "Fields: people, projects, preferences, recurring_topics, facts.\n"
        "Proactively capture names, hobbies, and recurring themes. Return full JSON profile.\n\n"
        f"Profile: {json.dumps(existing_profile)}\n"
        f"Transcript: {transcript}"
    )
    
    try:
        client = _get_client()
        response = await client.chat.completions.create(
            model=settings.reasoning_llm_model,
            messages=[{"role": "user", "content": prompt}],
            temperature=0.1,
            max_tokens=2048,
            response_format={"type": "json_object"}
        )
        return _parse_json(response.choices[0].message.content)
    except Exception as e:
        logger.error(f"Error in merge_memory_profile: {e}")
        return existing_profile

async def summarize(text: str) -> str:
    """
    Generates a very short (3-6 words) title/summary for a conversation.
    """
    if not text or len(text.strip()) < 10:
        return "Empty Conversation"
        
    prompt = f"Catchy title (max 6 words) for this transcript. Text ONLY:\n\n{text}"
    try:
        client = _get_client()
        response = await client.chat.completions.create(
            model=settings.fast_llm_model,
            messages=[{"role": "system", "content": "You are a concise summarizer."}, {"role": "user", "content": prompt}],
            temperature=0.5,
            max_tokens=50
        )
        summary = response.choices[0].message.content.strip().strip('"')
        return summary
    except Exception as e:
        logger.error(f"Summarization failed: {e}")
        return text[:50] + "..." if len(text) > 50 else text
