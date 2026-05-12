from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.deps import get_current_user_id
from app.schemas.conversations import ConversationCreate, ConversationDetail, ConversationResponse
from app.services.conversation_pipeline import create_conversation, process_conversation

router = APIRouter(prefix="/conversations")


@router.post("", response_model=ConversationDetail)
async def create_conversation_endpoint(
    payload: ConversationCreate,
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> ConversationDetail:
    # Create conversation via SDK
    conversation = await create_conversation(user_id, payload.transcript, payload.duration_seconds, payload.tags)
    
    # Process conversation (extract tasks/reminders) via SDK
    extracted = await process_conversation(
        user_id, 
        uuid.UUID(conversation["id"]), 
        payload.transcript, 
        payload.tags,
        timezone_str=payload.timezone or "UTC"
    )
    
    # Wait a bit for memory extraction to complete since it's synchronous now
    from app.services.qdrant_service import get_memory_nodes_by_conversation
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
    limit: int = Query(default=20, le=100),
    offset: int = 0,
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> list[ConversationResponse]:
    from app.services.supabase_service import SupabaseService
    res = SupabaseService.select(
        "conversations", 
        filters={"user_id": str(user_id)},
        order_by="created_at",
        descending=True
    )
    # Handle limit/offset manually or add to SupabaseService.select if needed
    items = res.data[offset : offset + limit]
    return [ConversationResponse.model_validate(item) for item in items]


@router.get("/{conversation_id}", response_model=ConversationDetail)
def get_conversation(conversation_id: uuid.UUID, user_id: uuid.UUID = Depends(get_current_user_id)) -> ConversationDetail:
    from app.services.supabase_service import SupabaseService
    conversation = SupabaseService.get_by_id("conversations", str(conversation_id))
    
    if not conversation or conversation["user_id"] != str(user_id):
        raise HTTPException(status_code=404, detail="Conversation not found")
        
    from app.services.qdrant_service import get_memory_nodes_by_conversation
    
    tasks_res = SupabaseService.select("tasks", filters={"source_conversation_id": str(conversation_id)})
    reminders_res = SupabaseService.select("reminders", filters={"source_conversation_id": str(conversation_id)})
    memory_nodes = get_memory_nodes_by_conversation(user_id, str(conversation_id))
    
    return ConversationDetail(
        conversation=ConversationResponse.model_validate(conversation),
        extracted_tasks=[{"id": str(t["id"]), "title": t["title"], "status": t["status"], "due_date": t.get("due_date")} for t in tasks_res.data],
        extracted_reminders=[
            {"id": str(r["id"]), "title": r["title"], "status": r["status"], "remind_at": r["remind_at"]} for r in reminders_res.data
        ],
        extracted_memory_nodes=memory_nodes
    )


