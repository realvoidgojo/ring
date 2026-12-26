from __future__ import annotations

import uuid
from starlette.concurrency import run_in_threadpool
from app.core.config import settings
from app.services.db import DatabaseService as DB
from app.services.chunking import chunk_transcript
from app.services.embeddings import embed_text
from app.services.llm_service import extract_user_persona
from app.services.vector_store import (
    _merge_unique,
    get_user_profile,
    upsert_conversation_chunks,
    upsert_user_profile,
)


def _user_only_lines(transcript: str) -> list[str]:
    lines: list[str] = []
    for raw in transcript.splitlines():
        line = raw.strip()
        if not line.startswith("You:"):
            continue
        text = line[4:].strip()
        if not text or ("reference:" in text and text.startswith("Read ")):
            continue
        lines.append(text)
    return lines


async def refresh_user_persona(user_id: uuid.UUID, transcript: str) -> None:
    if not settings.groq_api_key:
        return
    you_lines = _user_only_lines(transcript)
    if not you_lines:
        return
    try:
        existing = await run_in_threadpool(get_user_profile, user_id)
        extracted = await extract_user_persona(you_lines, existing)
        if not extracted:
            return
        topics = _merge_unique(existing.get("topics"), extracted.get("topics"))
        merged = {
            "facts": _merge_unique(existing.get("facts"), extracted.get("facts")),
            "preferences": _merge_unique(existing.get("preferences"), extracted.get("preferences")),
            "people": _merge_unique(existing.get("people"), extracted.get("people")),
            "projects": _merge_unique(existing.get("projects"), extracted.get("projects")),
            "topics": topics,
            "recurring_topics": topics,
        }
        await run_in_threadpool(upsert_user_profile, user_id, merged)
    except Exception:
        return


def index_transcript(user_id, conversation_id, transcript, tags):
    # Split around raw Tool [...] dumps so every chunk stays a contiguous substring of transcript.
    blocks, current = [], []
    for line in transcript.splitlines():
        if line.startswith("Tool ["):
            if current:
                blocks.append("\n".join(current))
                current = []
        else:
            current.append(line)
    if current:
        blocks.append("\n".join(current))

    chunks: list[str] = []
    for block in blocks:
        chunks.extend(chunk_transcript(block))

    previous = {}
    if len(chunks) > 1:
        rows = DB.query(
            "SELECT payload FROM memory_vectors WHERE user_id = %s AND kind = 'chunk' "
            "AND payload->>'conversation_id' = %s",
            (str(user_id), str(conversation_id)),
        )
        previous = {r["payload"]["chunk_index"]: r["payload"]["text"] for r in rows}
    embeddings = [
        None if previous.get(i) == chunk else embed_text(chunk)
        for i, chunk in enumerate(chunks)
    ]
    upsert_conversation_chunks(user_id, conversation_id, chunks, embeddings, tags)


async def process_conversation(
    user_id: uuid.UUID,
    conversation_id: uuid.UUID,
    transcript: str,
    tags: list[str] | None,
    timezone_str: str = "UTC",
) -> dict:
    """Index for recall only. Saving a transcript never authorizes an action."""
    error = None
    try:
        await run_in_threadpool(index_transcript, user_id, conversation_id, transcript, tags)
    except Exception:
        error = "other"
    return {"tasks": [], "reminders": [], "ai_error_type": error}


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
