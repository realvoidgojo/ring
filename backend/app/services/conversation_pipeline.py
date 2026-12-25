from __future__ import annotations

import uuid
from datetime import datetime
import groq
import logging

logger = logging.getLogger(__name__)

from app.services.db import DatabaseService as DB
from app.services.chunking import chunk_transcript
from app.services.embeddings import embed_text
from app.services.vector_store import (
    upsert_conversation_chunks,
    get_user_profile,
    upsert_user_profile,
)
from app.services.llm_service import process_full_conversation
from app.services.memory_service import store_memories


async def process_conversation(
    user_id: uuid.UUID,
    conversation_id: uuid.UUID,
    transcript: str,
    tags: list[str] | None,
    timezone_str: str = "UTC",
) -> dict:
    full_res = {}
    ai_error_type = None
    extracted_tasks = []
    extracted_reminders = []

    try:
        existing_profile = get_user_profile(user_id)
        full_res = await process_full_conversation(
            transcript, existing_profile, timezone_str=timezone_str
        )

        extraction = full_res.get("extraction", {})
        extracted_tasks = extraction.get("action_items", [])
        extracted_reminders = extraction.get("reminders", [])

        for item in extracted_tasks:
            due_date_raw = item.get("due_date")
            due_date = None
            if due_date_raw and isinstance(due_date_raw, str):
                try:
                    due_date = due_date_raw.split("T")[0]
                except ValueError:
                    due_date = None

            task_data = {
                "id": str(uuid.uuid4()),
                "user_id": str(user_id),
                "title": item.get("title", "Untitled task"),
                "description": item.get("description"),
                "due_date": due_date,
                "source_conversation_id": str(conversation_id),
            }
            DB.upsert("tasks", task_data)

        for item in extracted_reminders:
            remind_at_raw = item.get("remind_at")
            import zoneinfo

            try:
                tz = zoneinfo.ZoneInfo(timezone_str)
            except:
                tz = zoneinfo.ZoneInfo("UTC")

            parsed_remind_at = datetime.now(tz)
            if remind_at_raw and isinstance(remind_at_raw, str):
                try:
                    clean_ts = remind_at_raw.replace("Z", "+00:00")
                    if " " in clean_ts and "T" not in clean_ts:
                        clean_ts = clean_ts.replace(" ", "T")
                    parsed_remind_at = datetime.fromisoformat(clean_ts)
                except (ValueError, TypeError):
                    parsed_remind_at = datetime.now(tz)

            reminder_data = {
                "id": str(uuid.uuid4()),
                "user_id": str(user_id),
                "title": item.get("title", "Untitled reminder"),
                "body": item.get("body"),
                "remind_at": parsed_remind_at.isoformat(),
                "source_conversation_id": str(conversation_id),
            }
            DB.upsert("reminders", reminder_data)

        merged_profile = full_res.get("updated_profile", existing_profile)
        upsert_user_profile(user_id, merged_profile)

    except groq.RateLimitError:
        ai_error_type = "rate_limit"
    except Exception:
        ai_error_type = "other"

    try:
        chunks = chunk_transcript(transcript)
        embeddings = [embed_text(chunk) for chunk in chunks]
        upsert_conversation_chunks(user_id, conversation_id, chunks, embeddings, tags)
        store_memories(
            user_id, full_res.get("memory_operations", [])[:10], str(conversation_id)
        )
    except Exception:
        ai_error_type = ai_error_type or "other"

    return {
        "tasks": extracted_tasks,
        "reminders": extracted_reminders,
        "ai_error_type": ai_error_type,
    }


def summarize_transcript(transcript: str, summary: str | None = None) -> str:
    if summary and summary.strip():
        return summary.strip()[:100]
    for line in transcript.splitlines():
        clean = line.strip()
        if clean.startswith("You:"):
            first_user = clean[4:].strip()
            if first_user:
                return first_user[:80]
    return transcript.strip()[:80] or "New chat"


async def create_conversation(
    user_id: uuid.UUID,
    transcript: str,
    duration_seconds: int | None,
    tags: list[str] | None,
    summary: str | None = None,
    messages: list[dict] | None = None,
) -> dict:
    conversation_data = {
        "id": str(uuid.uuid4()),
        "user_id": str(user_id),
        "transcript": transcript,
        "duration_seconds": duration_seconds,
        "tags": tags,
        "summary": summarize_transcript(transcript, summary),
    }
    if messages is not None:
        conversation_data["messages"] = messages
    res = DB.upsert("conversations", conversation_data)
    return res.data[0]
