from html import escape
import uuid
import logging
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.api.deps import get_current_user_id, get_current_user, UserInfo
from app.services.brief_service import generate_text_brief
from app.services.vector_store import search_memory_graph
from app.services.db import DatabaseService as DB
from app.services.embeddings import embed_text

router = APIRouter(prefix="/brief")
logger = logging.getLogger(__name__)

class BriefGenerateRequest(BaseModel):
    event_id: str
    event_summary: str
    event_attendees: List[str]
    conversation_ids: Optional[List[str]] = None
    timezone: str = "UTC"

class BriefResponse(BaseModel):
    brief_text: str
    word_count: int
    estimated_read_time_seconds: int
    generated_at: datetime
    id: str

@router.post("/generate", response_model=BriefResponse)
async def generate_brief_endpoint(
    payload: BriefGenerateRequest,
    user_id: uuid.UUID = Depends(get_current_user_id)
):
    # Idempotency check
    existing = DB.select(
        "briefings", 
        filters={"user_id": str(user_id), "event_id": payload.event_id}
    )
    if existing.data:
        item = existing.data[0]
        text = item["brief_text"]
        words = len(text.split())
        return BriefResponse(
            brief_text=text,
            word_count=words,
            estimated_read_time_seconds=int(words / 150 * 60),
            generated_at=datetime.fromisoformat(item["created_at"]),
            id=str(item["id"])
        )

    # 1. Fetch relevant memories from pgvector
    # We use the event summary as the search query
    query_vector = embed_text(payload.event_summary)
    memories = search_memory_graph(user_id, query_vector, limit=10)
    
    # 2. Generate brief via service
    brief_text = await generate_text_brief(
        user_id=user_id,
        event_summary=payload.event_summary,
        event_attendees=payload.event_attendees,
        relevant_memories=memories,
        timezone_str=payload.timezone
    )
    
    # 3. Store in Postgres
    new_id = str(uuid.uuid4())
    brief_data = {
        "id": new_id,
        "user_id": str(user_id),
        "event_id": payload.event_id,
        "brief_text": brief_text,
        "attendees": payload.event_attendees,
        "created_at": datetime.now(timezone.utc).isoformat()
    }
    
    try:
        DB.upsert("briefings", brief_data)
    except Exception as e:
        logger.error(f"Failed to store briefing in database: {e}")
        # We still return the brief even if storage fails

    words = len(brief_text.split())
    return BriefResponse(
        brief_text=brief_text,
        word_count=words,
        estimated_read_time_seconds=int(words / 150 * 60),
        generated_at=datetime.now(timezone.utc),
        id=new_id
    )

class EmailBriefRequest(BaseModel):
    event_id: str
    summary: str
    attendees: List[str]

@router.post("/send_email")
async def send_brief_email_endpoint(
    payload: EmailBriefRequest,
    user: UserInfo = Depends(get_current_user)
):
    from app.services.email_service import send_brief_email
    
    user_id = user.id
    
    # 1. Fetch event details if needed, but we have summary/attendees in payload
    # 2. Generate brief
    query_vector = embed_text(payload.summary)
    memories = search_memory_graph(user_id, query_vector, limit=10)
    
    brief_text = await generate_text_brief(
        user_id=user_id,
        event_summary=payload.summary,
        event_attendees=payload.attendees,
        relevant_memories=memories
    )
    
    # 3. Get user email
    target_email = user.email
    if not target_email:
        raise HTTPException(status_code=400, detail="No account email available")

    # 4. Send email
    subject = f"Your Requested Brief for: {payload.summary}"
    html_body = f"""
    <div style="font-family: sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
        <h2 style="color: #333;">Requested Meeting Briefing</h2>
        <p style="font-size: 16px;">Intelligence brief for <strong>{escape(payload.summary)}</strong>.</p>
        <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;" />
        <div style="font-size: 15px; line-height: 1.6; color: #555;">
            {escape(brief_text).replace(chr(10), '<br/>')}
        </div>
        <p style="font-size: 12px; color: #999; margin-top: 30px;">Sent by Ring AI</p>
    </div>
    """
    success = await send_brief_email(target_email, subject, html_body)
    
    if not success:
        raise HTTPException(status_code=500, detail="Failed to send email")
        
    return {"ok": True, "message": f"Brief sent to {target_email}"}
