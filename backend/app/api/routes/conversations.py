from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.deps import get_current_user_id
from app.schemas.conversations import (
    ConversationCreate,
    ConversationDetail,
    ConversationResponse,
    ConversationUpdate,
)
from app.services.conversation_pipeline import (
    create_conversation,
    process_conversation,
    refresh_user_persona,
    summarize_transcript,
)

router = APIRouter(prefix="/conversations")


@router.post("", response_model=ConversationDetail)
async def create_conversation_endpoint(
    payload: ConversationCreate,
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> ConversationDetail:
    conversation = await create_conversation(
        user_id,
        payload.transcript,
        payload.duration_seconds,
        payload.tags,
        summary=payload.summary,
        messages=payload.messages,
    )

    if not payload.extract:
        return ConversationDetail(
            conversation=ConversationResponse.model_validate(conversation),
            extracted_tasks=[],
            extracted_reminders=[],
            extracted_memory_nodes=[],
            ai_error_type=None,
        )

    extracted, _ = await asyncio.gather(
        process_conversation(
            user_id,
            uuid.UUID(conversation["id"]),
            payload.transcript,
            payload.tags,
            timezone_str=payload.timezone or "UTC",
        ),
        refresh_user_persona(user_id, payload.transcript),
    )

    from app.services.vector_store import get_memory_nodes_by_conversation
    memory_nodes = get_memory_nodes_by_conversation(user_id, str(conversation["id"]))

    return ConversationDetail(
        conversation=ConversationResponse.model_validate(conversation),
        extracted_tasks=extracted["tasks"],
        extracted_reminders=extracted["reminders"],
        extracted_memory_nodes=memory_nodes,
        ai_error_type=extracted.get("ai_error_type"),
    )


@router.get("", response_model=list[ConversationResponse])
def list_conversations(
    limit: int = Query(default=40, le=100),
    offset: int = 0,
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> list[ConversationResponse]:
    from app.services.db import DatabaseService as DB
    res = DB.select(
        "conversations",
        filters={"user_id": str(user_id)},
        order_by="updated_at",
        descending=True,
    )
    items = res.data[offset : offset + limit]
    return [ConversationResponse.model_validate(item) for item in items]


@router.get("/{conversation_id}", response_model=ConversationDetail)
def get_conversation(conversation_id: uuid.UUID, user_id: uuid.UUID = Depends(get_current_user_id)) -> ConversationDetail:
    from app.services.db import DatabaseService as DB
    conversation = DB.get_by_id("conversations", str(conversation_id))

    if not conversation or conversation["user_id"] != str(user_id):
        raise HTTPException(status_code=404, detail="Conversation not found")

    from app.services.vector_store import get_memory_nodes_by_conversation

    tasks_res = DB.select("tasks", filters={"user_id": str(user_id), "source_conversation_id": str(conversation_id)})
    reminders_res = DB.select("reminders", filters={"user_id": str(user_id), "source_conversation_id": str(conversation_id)})
    memory_nodes = get_memory_nodes_by_conversation(user_id, str(conversation_id))

    return ConversationDetail(
        conversation=ConversationResponse.model_validate(conversation),
        extracted_tasks=[{"id": str(t["id"]), "title": t["title"], "status": t["status"], "due_date": t.get("due_date")} for t in tasks_res.data],
        extracted_reminders=[
            {"id": str(r["id"]), "title": r["title"], "status": r["status"], "remind_at": r["remind_at"]} for r in reminders_res.data
        ],
        extracted_memory_nodes=memory_nodes,
    )


@router.patch("/{conversation_id}", response_model=ConversationDetail)
async def update_conversation(
    conversation_id: uuid.UUID,
    payload: ConversationUpdate,
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> ConversationDetail:
    from app.services.db import DatabaseService as DB
    existing = DB.get_by_id("conversations", str(conversation_id))
    if not existing or existing["user_id"] != str(user_id):
        raise HTTPException(status_code=404, detail="Conversation not found")

    updates: dict = {"updated_at": datetime.now(timezone.utc).isoformat()}
    if payload.transcript is not None:
        updates["transcript"] = payload.transcript
    if payload.messages is not None:
        updates["messages"] = payload.messages
    if payload.duration_seconds is not None:
        updates["duration_seconds"] = payload.duration_seconds
    if payload.tags is not None:
        updates["tags"] = payload.tags
    if payload.summary is not None:
        updates["summary"] = payload.summary[:160]
    elif payload.transcript is not None and not existing.get("summary"):
        updates["summary"] = summarize_transcript(payload.transcript)

    res = DB.update("conversations", str(conversation_id), updates)
    conversation = res.data[0] if res.data else {**existing, **updates}

    if not payload.extract:
        return ConversationDetail(
            conversation=ConversationResponse.model_validate(conversation),
            extracted_tasks=[],
            extracted_reminders=[],
            extracted_memory_nodes=[],
            ai_error_type=None,
        )

    transcript_for_ai = payload.transcript or existing["transcript"]
    extracted, _ = await asyncio.gather(
        process_conversation(
            user_id,
            conversation_id,
            transcript_for_ai,
            payload.tags or existing.get("tags"),
            timezone_str=payload.timezone or "UTC",
        ),
        refresh_user_persona(user_id, transcript_for_ai),
    )
    from app.services.vector_store import get_memory_nodes_by_conversation
    memory_nodes = get_memory_nodes_by_conversation(user_id, str(conversation_id))

    return ConversationDetail(
        conversation=ConversationResponse.model_validate(conversation),
        extracted_tasks=extracted["tasks"],
        extracted_reminders=extracted["reminders"],
        extracted_memory_nodes=memory_nodes,
        ai_error_type=extracted.get("ai_error_type"),
    )


@router.delete("/{conversation_id}")
def delete_conversation(
    conversation_id: uuid.UUID,
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> dict:
    from app.services.db import DatabaseService as DB
    existing = DB.get_by_id("conversations", str(conversation_id))
    if not existing or existing["user_id"] != str(user_id):
        raise HTTPException(status_code=404, detail="Conversation not found")
    DB.execute(
        "DELETE FROM memory_vectors WHERE user_id = %s AND kind = 'chunk' "
        "AND payload->>'conversation_id' = %s",
        (str(user_id), str(conversation_id)),
    )
    DB.delete("conversations", str(conversation_id))
    return {"ok": True}


