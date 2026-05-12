import logging
from datetime import datetime, timedelta, timezone
from uuid import UUID
from typing import Optional

from app.services.google_service import GoogleService
from app.services.brief_service import generate_text_brief
from app.services.email_service import send_brief_email
from app.services.supabase_service import SupabaseService
from app.services.qdrant_service import search_memory_graph
from app.services.embeddings import embed_text

logger = logging.getLogger(__name__)

async def process_upcoming_briefs():
    """
    Checks all users' Google Calendars for events starting in the next 10-15 minutes.
    Generates and emails a brief if one hasn't been sent.
    """
    # 1. Fetch all users who have Google tokens
    users_res = SupabaseService.select("google_tokens")
    for row in users_res.data:
        user_id = row["user_id"]
        user_email = row.get("owner", {}).get("email")
        try:
            await check_and_send_brief_for_user(user_id, user_email)
        except Exception as e:
            logger.error(f"Error processing briefs for user {user_id}: {e}")

async def check_and_send_brief_for_user(user_id: str, user_email: Optional[str] = None):
    # Fetch upcoming events (next 15 mins)
    now = datetime.now(timezone.utc)
    end_window = now + timedelta(minutes=15)
    
    # We'll use a slightly larger window to ensure we don't miss anything
    events_data = await GoogleService.list_calendar_events(
        user_id, 
        time_min=now.isoformat(), 
        time_max=end_window.isoformat()
    )
    
    events = events_data.get("events", [])
    for event in events:
        start_str = event["start"].get("dateTime") or event["start"].get("date")
        if not start_str: continue
        
        start_time = datetime.fromisoformat(start_str.replace("Z", "+00:00"))
        
        # Check if event is roughly 10 minutes away
        time_diff = (start_time - now).total_seconds() / 60
        
        if 5 <= time_diff <= 15:
            event_id = event["id"]
            
            # Check if brief already exists
            existing = SupabaseService.select(
                "briefings", 
                filters={"user_id": user_id, "event_id": event_id}
            )
            
            if not existing.data:
                logger.info(f"Generating upcoming brief for event {event_id} (starts in {time_diff:.1f}m)")
                
                summary = event.get("summary", "Untitled Meeting")
                attendees = [a.get("email") for a in event.get("attendees", []) if a.get("email")]
                
                # Fetch relevant memories
                query_vector = embed_text(summary)
                memories = search_memory_graph(UUID(user_id), query_vector, limit=10)
                
                # Generate brief
                brief_text = await generate_text_brief(
                    user_id=UUID(user_id),
                    event_summary=summary,
                    event_attendees=attendees,
                    relevant_memories=memories
                )
                
                # Store in DB
                import uuid
                brief_id = str(uuid.uuid4())
                brief_data = {
                    "id": brief_id,
                    "user_id": user_id,
                    "event_id": event_id,
                    "brief_text": brief_text,
                    "attendees": attendees,
                    "created_at": datetime.now(timezone.utc).isoformat()
                }
                SupabaseService.upsert("briefings", brief_data)
                
                # Fallback email retrieval
                target_email = user_email or event.get("creator", {}).get("email")

                if target_email:
                    subject = f"Your Brief for: {summary}"
                    html_body = f"""
                    <div style="font-family: sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
                        <h2 style="color: #333;">Meeting Briefing</h2>
                        <p style="font-size: 16px;"><strong>{summary}</strong> starts in 10 minutes.</p>
                        <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;" />
                        <div style="font-size: 15px; line-height: 1.6; color: #555;">
                            {brief_text.replace(chr(10), '<br/>')}
                        </div>
                        <p style="font-size: 12px; color: #999; margin-top: 30px;">Sent by Ring AI</p>
                    </div>
                    """
                    await send_brief_email(target_email, subject, html_body)
