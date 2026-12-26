from __future__ import annotations

from datetime import datetime, timezone
import logging
import uuid

from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.services.chunking import chunk_transcript
from app.services.db import DatabaseService as DB
from app.services.embeddings import embed_text
from app.services.llm_service import extract_user_persona
from app.services.vector_store import (
    _merge_unique,
    _norm_memory_text,
    _set_item_meta,
    _suppressed_set,
    get_user_profile,
    upsert_conversation_chunks,
    upsert_user_profile,
)

logger = logging.getLogger(__name__)


def _error_kind(exc: Exception) -> str:
    status = getattr(exc, "status_code", None)
    msg = str(exc).lower()
    if status == 429 or "429" in msg or "rate limit" in msg or "quota" in msg or "resource_exhausted" in msg:
        return "rate_limit"
    if isinstance(exc, ValueError) or "api_key" in msg or "not configured" in msg:
        return "config_missing"
    return "other"


def _user_only_lines(transcript: str) -> list[str]:
    lines: list[str] = []
    for raw in transcript.splitlines():
        line = raw.strip()
        if not line.startswith("You:"):
            continue
        text = line[4:].strip()
        if not text or ("reference:" in text and text.startswith("Read ")) or text.startswith("Tool ["):
            continue
        lines.append(text)
    return lines


def _safe_load_stored_profile(user_id: uuid.UUID) -> dict:
    try:
        rows = DB.query("SELECT profile FROM memory_profiles WHERE user_id = %s", (str(user_id),)) or []
        if rows and isinstance(rows[0], dict) and isinstance(rows[0].get("profile"), dict):
            return dict(rows[0]["profile"])
    except Exception:
        return {}
    return {}


async def refresh_user_persona(user_id: uuid.UUID, transcript: str) -> dict:
    if not settings.groq_api_key:
        return {"persona_status": "skipped", "persona_error": "not_configured"}
    you_lines = _user_only_lines(transcript)
    if not you_lines:
        return {"persona_status": "skipped", "persona_error": None}
    try:
        stored = await run_in_threadpool(_safe_load_stored_profile, user_id)
        existing = await run_in_threadpool(get_user_profile, user_id)
        extracted = await extract_user_persona(you_lines, existing)
        if not extracted:
            return {"persona_status": "succeeded", "persona_error": None}

        suppressed = _suppressed_set(stored)
        merged: dict = {
            "_suppressed": list(stored.get("_suppressed") or []),
            "_meta": dict(stored.get("_meta") or {}),
        }
        now_iso = datetime.now(timezone.utc).isoformat()
        for cat in ("facts", "preferences", "people", "projects", "topics"):
            existing_items = list(existing.get(cat) or [])
            new_items = [
                val
                for val in (extracted.get(cat) or [])
                if _norm_memory_text(val) not in suppressed
            ]
            merged[cat] = _merge_unique(existing_items, new_items, suppressed=suppressed)
            existing_norms = {_norm_memory_text(x) for x in existing_items}
            for item in merged[cat]:
                key = _norm_memory_text(item)
                cat_meta = (merged["_meta"].get(cat) or {}) if isinstance(merged["_meta"].get(cat), dict) else {}
                if key not in cat_meta and key not in existing_norms:
                    _set_item_meta(merged, cat, item, "inferred_profile", created_at=now_iso, updated_at=now_iso)
        merged["recurring_topics"] = list(merged.get("topics") or [])
        await run_in_threadpool(upsert_user_profile, user_id, merged)
        return {"persona_status": "succeeded", "persona_error": None}
    except Exception as exc:
        err = _error_kind(exc)
        logger.warning("Persona extraction failed (user_id=%s, error=%s, exc=%s)", user_id, err, type(exc).__name__)
        return {"persona_status": "failed", "persona_error": err}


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
    try:
        await run_in_threadpool(index_transcript, user_id, conversation_id, transcript, tags)
    except Exception as exc:
        err = _error_kind(exc)
        logger.warning(
            "Conversation indexing failed (conversation_id=%s, error=%s, exc=%s)",
            conversation_id,
            err,
            type(exc).__name__,
        )
        return {"tasks": [], "reminders": [], "ai_error_type": err}
    return {"tasks": [], "reminders": [], "ai_error_type": None}


def save_conversation_index_state(
    conversation_id: str,
    *,
    index_status: str,
    index_error: str | None,
    persona_status: str,
) -> dict:
    updates = {
        "index_status": index_status,
        "index_error": index_error,
        "persona_status": persona_status,
        "indexed_at": datetime.now(timezone.utc).isoformat() if index_status == "indexed" else None,
    }
    if settings.database_url:
        try:
            DB.update("conversations", str(conversation_id), updates)
        except Exception as exc:
            if "undefinedcolumn" in type(exc).__name__.lower() or "does not exist" in str(exc).lower():
                logger.warning("Conversations index_status columns missing; run migration 005_memory_provenance.sql")
            else:
                raise
    return updates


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
