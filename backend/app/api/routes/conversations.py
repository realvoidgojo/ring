from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.deps import get_current_user_id
from app.services.assistant.action_state import get_active_action
from app.services.drive_sources import read_sources, save_sources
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
    save_conversation_index_state,
    summarize_transcript,
)

router = APIRouter(prefix="/conversations")


@router.post("", response_model=ConversationDetail)
async def create_conversation_endpoint(
    payload: ConversationCreate,
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> ConversationDetail:
    if payload.sources:
        if payload.extract:
            raise HTTPException(422, "Create source chats with extract=false")
        row = await asyncio.to_thread(save_sources, user_id, payload.sources, create=payload)
        return ConversationDetail(
            conversation=ConversationResponse.model_validate(row),
            sources=await asyncio.to_thread(read_sources, user_id, row["id"]),
            extracted_tasks=[], extracted_reminders=[],
        )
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
            indexing_status=conversation.get("index_status") or "pending",
            persona_status=conversation.get("persona_status") or "pending",
        )

    extracted, persona_res = await asyncio.gather(
        process_conversation(
            user_id,
            uuid.UUID(conversation["id"]),
            payload.transcript,
            payload.tags,
            timezone_str=payload.timezone or "UTC",
        ),
        refresh_user_persona(user_id, payload.transcript),
    )
    persona_info = persona_res if isinstance(persona_res, dict) else {"persona_status": "succeeded", "persona_error": None}
    state_updates = save_conversation_index_state(
        str(conversation["id"]),
        index_status=extracted.get("indexing_status") or ("failed" if extracted.get("ai_error_type") else "indexed"),
        index_error=extracted.get("ai_error_type"),
        persona_status=persona_info.get("persona_status") or "pending",
    )
    conversation = {**conversation, **state_updates}

    from app.services.vector_store import get_memory_nodes_by_conversation
    memory_nodes = get_memory_nodes_by_conversation(user_id, str(conversation["id"]))

    return ConversationDetail(
        conversation=ConversationResponse.model_validate(conversation),
        extracted_tasks=extracted["tasks"],
        extracted_reminders=extracted["reminders"],
        extracted_memory_nodes=memory_nodes,
        ai_error_type=extracted.get("ai_error_type"),
        indexing_status=conversation["index_status"],
        persona_status=conversation["persona_status"],
        persona_error=persona_info.get("persona_error"),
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
    active_action = get_active_action(user_id, conversation_id)

    return ConversationDetail(
        conversation=ConversationResponse.model_validate(conversation),
        sources=read_sources(user_id, conversation_id),
        active_action=active_action,
        extracted_tasks=[{"id": str(t["id"]), "title": t["title"], "status": t["status"], "due_date": t.get("due_date")} for t in tasks_res.data],
        extracted_reminders=[
            {"id": str(r["id"]), "title": r["title"], "status": r["status"], "remind_at": r["remind_at"]} for r in reminders_res.data
        ],
        extracted_memory_nodes=memory_nodes,
        ai_error_type=conversation.get("index_error"),
        indexing_status=conversation.get("index_status") or "pending",
        persona_status=conversation.get("persona_status") or "pending",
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
            indexing_status=conversation.get("index_status") or "pending",
            persona_status=conversation.get("persona_status") or "pending",
        )

    transcript_for_ai = payload.transcript or existing["transcript"]
    extracted, persona_res = await asyncio.gather(
        process_conversation(
            user_id,
            conversation_id,
            transcript_for_ai,
            payload.tags or existing.get("tags"),
            timezone_str=payload.timezone or "UTC",
        ),
        refresh_user_persona(user_id, transcript_for_ai),
    )
    persona_info = persona_res if isinstance(persona_res, dict) else {"persona_status": "succeeded", "persona_error": None}
    state_updates = save_conversation_index_state(
        str(conversation_id),
        index_status=extracted.get("indexing_status") or ("failed" if extracted.get("ai_error_type") else "indexed"),
        index_error=extracted.get("ai_error_type"),
        persona_status=persona_info.get("persona_status") or "pending",
    )
    conversation = {**conversation, **state_updates}
    from app.services.vector_store import get_memory_nodes_by_conversation
    memory_nodes = get_memory_nodes_by_conversation(user_id, str(conversation_id))

    return ConversationDetail(
        conversation=ConversationResponse.model_validate(conversation),
        extracted_tasks=extracted["tasks"],
        extracted_reminders=extracted["reminders"],
        extracted_memory_nodes=memory_nodes,
        ai_error_type=extracted.get("ai_error_type"),
        indexing_status=conversation["index_status"],
        persona_status=conversation["persona_status"],
        persona_error=persona_info.get("persona_error"),
    )


@router.post("/{conversation_id}/reindex", response_model=ConversationDetail)
async def reindex_conversation(
    conversation_id: uuid.UUID,
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> ConversationDetail:
    from app.services.db import DatabaseService as DB
    existing = DB.get_by_id("conversations", str(conversation_id))
    if not existing or existing["user_id"] != str(user_id):
        raise HTTPException(status_code=404, detail="Conversation not found")

    if existing.get("index_status") == "indexed" and existing.get("persona_status") == "failed":
        # A profile retry must not repeat successful extraction or replace its results.
        persona = await refresh_user_persona(user_id, existing["transcript"])
        await asyncio.to_thread(
            DB.update, "conversations", str(conversation_id), {"persona_status": persona["persona_status"]}
        )
        detail = await asyncio.to_thread(get_conversation, conversation_id, user_id)
        detail.persona_error = persona.get("persona_error")
        return detail

    extracted, persona_res = await asyncio.gather(
        process_conversation(
            user_id,
            conversation_id,
            existing["transcript"],
            existing.get("tags"),
        ),
        refresh_user_persona(user_id, existing["transcript"]),
    )
    persona_info = persona_res if isinstance(persona_res, dict) else {"persona_status": "succeeded", "persona_error": None}
    state_updates = save_conversation_index_state(
        str(conversation_id),
        index_status=extracted.get("indexing_status") or ("failed" if extracted.get("ai_error_type") else "indexed"),
        index_error=extracted.get("ai_error_type"),
        persona_status=persona_info.get("persona_status") or "pending",
    )
    conversation = {**existing, **state_updates}
    from app.services.vector_store import get_memory_nodes_by_conversation
    memory_nodes = get_memory_nodes_by_conversation(user_id, str(conversation_id))
    return ConversationDetail(
        conversation=ConversationResponse.model_validate(conversation),
        extracted_tasks=extracted["tasks"],
        extracted_reminders=extracted["reminders"],
        extracted_memory_nodes=memory_nodes,
        ai_error_type=extracted.get("ai_error_type"),
        indexing_status=conversation["index_status"],
        persona_status=conversation["persona_status"],
        persona_error=persona_info.get("persona_error"),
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


