from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from app.api.deps import get_current_user_id
from app.services.google_tools import get_calendar_tools, get_drive_tools, get_gmail_tools

router = APIRouter(prefix="/google")

@router.get("/calendar/list")
def list_calendar_events(
    user_id = Depends(get_current_user_id),
):
    try:
        tools = get_calendar_tools(user_id)
        if not tools or "list_upcoming_events" not in tools:
            raise HTTPException(status_code=400, detail="Google Calendar not connected")
        return {"events": tools["list_upcoming_events"]()}
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Google request failed") from None

@router.post("/calendar/schedule")
def schedule_calendar_event(
    event: dict,
    user_id = Depends(get_current_user_id),
):
    try:
        tools = get_calendar_tools(user_id)
        if not tools or "schedule_event" not in tools:
            raise HTTPException(status_code=400, detail="Google Calendar not connected")
        return tools["schedule_event"](**event)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Google request failed") from None

@router.get("/drive/search")
def search_drive(
    query: str = "",
    user_id = Depends(get_current_user_id),
):
    try:
        tools = get_drive_tools(user_id)
        if not tools or "search_drive_files" not in tools:
            raise HTTPException(status_code=400, detail="Google Drive not connected")
        return {"files": tools["search_drive_files"](query)}
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Google request failed") from None

@router.get("/drive/read")
def read_drive_file(
    file_id: str,
    user_id = Depends(get_current_user_id),
):
    try:
        tools = get_drive_tools(user_id)
        if not tools or "read_drive_file" not in tools:
            raise HTTPException(status_code=400, detail="Google Drive not connected")
        return {"content": tools["read_drive_file"](file_id)}
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Google request failed") from None

@router.get("/gmail/list")
def list_emails(
    user_id = Depends(get_current_user_id),
):
    try:
        tools = get_gmail_tools(user_id)
        if not tools or "list_recent_emails" not in tools:
            raise HTTPException(status_code=400, detail="Gmail not connected")
        return {"emails": tools["list_recent_emails"]()}
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Google request failed") from None

@router.post("/gmail/draft")
def draft_gmail(
    email: dict,
    user_id = Depends(get_current_user_id),
):
    try:
        tools = get_gmail_tools(user_id)
        if not tools or "draft_email" not in tools:
            raise HTTPException(status_code=400, detail="Gmail not connected")
        result = tools["draft_email"](**email)
        if isinstance(result, dict) and "error" in result:
            raise HTTPException(status_code=400, detail=result["error"])
        return result
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Google request failed") from None
