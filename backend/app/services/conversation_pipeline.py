from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone
import groq
import traceback
import logging

logger = logging.getLogger(__name__)

from app.services.supabase_service import SupabaseService
from app.services.chunking import chunk_transcript
from app.services.embeddings import embed_text
from app.services.qdrant_service import (
    ensure_collections, 
    upsert_conversation_chunks, 
    get_user_profile, 
    upsert_user_profile
)
from app.services.llm_service import process_full_conversation, summarize
from app.services.memory_service import process_memory_extraction
from app.services.notion_service import NotionService

async def process_conversation(user_id: uuid.UUID, conversation_id: uuid.UUID, transcript: str, tags: list[str] | None, timezone_str: str = "UTC") -> dict:
    chunks = chunk_transcript(transcript)
    embeddings = [embed_text(chunk) for chunk in chunks]
    ensure_collections()
    upsert_conversation_chunks(user_id, conversation_id, chunks, embeddings, tags)

    ai_error_type = None
    extracted_tasks = []
    extracted_reminders = []

    try:
        existing_profile = get_user_profile(user_id)
        full_res = await process_full_conversation(transcript, existing_profile, timezone_str=timezone_str)
        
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
            SupabaseService.upsert("tasks", task_data)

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
            SupabaseService.upsert("reminders", reminder_data)
            
        # Process Notion Actions
        notion_actions = extraction.get("notion_actions", [])
        if notion_actions:
            try:
                notion = NotionService(user_id=str(user_id))
                for action in notion_actions:
                    act_type = action.get("action")
                    title = action.get("title", "New Note")
                    content = action.get("content", "")
                    query = action.get("query", title)
                    
                    if act_type == "create":
                        # Find a parent page
                        pages = notion.search_pages()
                        if pages:
                            parent_id = pages[0]["id"]
                            notion.create_page(parent_id, title, content)
                    elif act_type in ["update", "append"]:
                        pages = notion.search_pages(query)
                        if pages:
                            target_id = pages[0]["id"]
                            if act_type == "update":
                                notion.update_page(target_id, title)
                            else:
                                notion.append_blocks(target_id, content)
            except Exception as ne:
                logger.error(f"Notion action failed: {ne}")

        merged_profile = full_res.get("updated_profile", existing_profile)
        profile_str = str(merged_profile)
        if len(profile_str) > 8000:
            profile_str = profile_str[:8000]
            
        profile_embedding = embed_text(profile_str)
        upsert_user_profile(user_id, merged_profile, profile_embedding)

    except groq.RateLimitError as e:
        ai_error_type = "rate_limit"
    except Exception as e:
        print(f"Extraction failed: {e}")
        import traceback
        traceback.print_exc()
        ai_error_type = "other"

    try:
        await process_memory_extraction(user_id, transcript, source_conversation_id=str(conversation_id))
    except Exception as e:
        logger.error(f"Memory Graph extraction failed: {e}")
        traceback.print_exc()

    return {
        "tasks": extracted_tasks, 
        "reminders": extracted_reminders,
        "ai_error_type": ai_error_type
    }


async def create_conversation(user_id: uuid.UUID, transcript: str, duration_seconds: int | None, tags: list[str] | None) -> dict:
    conversation_data = {
        "id": str(uuid.uuid4()),
        "user_id": str(user_id),
        "transcript": transcript,
        "duration_seconds": duration_seconds,
        "tags": tags,
        "summary": await summarize(transcript),
    }
    res = SupabaseService.upsert("conversations", conversation_data)
    return res.data[0]

