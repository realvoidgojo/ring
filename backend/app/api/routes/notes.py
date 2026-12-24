from fastapi import APIRouter, Depends, HTTPException, Body
import uuid
from typing import Any

import logging
from app.api.deps import get_current_user_id
from app.services.notion_service import NotionService
from app.services.llm_service import _get_client as get_llm_client
from app.core.config import settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/notes")

@router.get("")
def list_notes(
    query: str = "",
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> Any:
    try:
        service = NotionService(user_id=str(user_id))
        pages = service.search_pages(query)
        
        # Format for frontend
        notes = []
        for p in pages:
            props = p.get("properties", {})
            title_prop = props.get("title", {})
            title_array = title_prop.get("title", [])
            title = title_array[0]["plain_text"] if title_array else "Untitled"
            
            notes.append({
                "id": p["id"],
                "title": title,
                "url": p.get("url"),
                "created_time": p.get("created_time"),
                "last_edited_time": p.get("last_edited_time")
            })
        return {"notes": notes}
    except Exception:
        raise HTTPException(status_code=400, detail="Provider request failed")

@router.get("/{note_id}")
def get_note(
    note_id: str,
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> Any:
    try:
        service = NotionService(user_id=str(user_id))
        page = service.get_page(note_id)
        blocks = service.get_blocks(note_id)
        content = service.extract_text_from_blocks(blocks)
        
        props = page.get("properties", {})
        title_prop = props.get("title", {})
        title_array = title_prop.get("title", [])
        title = title_array[0]["plain_text"] if title_array else "Untitled"
        
        return {
            "id": page["id"],
            "title": title,
            "content": content,
            "url": page.get("url"),
            "created_time": page.get("created_time"),
            "last_edited_time": page.get("last_edited_time")
        }
    except Exception:
        raise HTTPException(status_code=400, detail="Provider request failed")

@router.post("")
def create_note(
    payload: dict = Body(...),
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> Any:
    # Requires a parent page id
    parent_id = payload.get("parent_id")
    title = payload.get("title", "New Note")
    content = payload.get("content", "")
    
    if not parent_id:
        raise HTTPException(status_code=400, detail="parent_id is required")
        
    try:
        service = NotionService(user_id=str(user_id))
        page = service.create_page(parent_id, title, content)
        return {"id": page["id"], "success": True}
    except Exception:
        raise HTTPException(status_code=400, detail="Provider request failed")

@router.patch("/{note_id}")
def update_note(
    note_id: str,
    payload: dict = Body(...),
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> Any:
    try:
        service = NotionService(user_id=str(user_id))
        if "title" in payload:
            service.update_page(note_id, payload["title"])
        if "append_content" in payload:
            service.append_blocks(note_id, payload["append_content"])
        if "remove_content" in payload:
            service.remove_blocks_by_text(note_id, payload["remove_content"])
            
        return {"success": True}
    except Exception as e:
        logger.error(f"Error in update_note: {e}")
        raise HTTPException(status_code=400, detail="Provider request failed")

@router.delete("/{note_id}")
def delete_note(
    note_id: str,
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> Any:
    try:
        service = NotionService(user_id=str(user_id))
        service.delete_page(note_id)
        return {"success": True}
    except Exception:
        raise HTTPException(status_code=400, detail="Provider request failed")

@router.post("/{note_id}/summarize")
async def summarize_note(
    note_id: str,
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> Any:
    try:
        service = NotionService(user_id=str(user_id))
        blocks = service.get_blocks(note_id)
        content = service.extract_text_from_blocks(blocks)
        
        if not content.strip():
            return {"summary": "No content to summarize."}
            
        llm = get_llm_client()
        prompt = f"Summarize the following note into 2-3 concise paragraphs:\n\n{content}"
        
        response = await llm.chat.completions.create(
            model=settings.fast_llm_model,
            messages=[{"role": "user", "content": prompt}],
            temperature=0.3,
            max_tokens=1000
        )
        summary = response.choices[0].message.content.strip()
        
        return {"summary": summary}
    except Exception as e:
        logger.error(f"Error in summarize_note: {e}")
        raise HTTPException(status_code=400, detail="Provider request failed")
