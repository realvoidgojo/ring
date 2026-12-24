from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException

from app.api.deps import get_current_user_id
from app.schemas.reminders import ReminderCreate, ReminderPatch, ReminderResponse

router = APIRouter(prefix="/reminders")


@router.get("", response_model=list[ReminderResponse])
def list_reminders(user_id: uuid.UUID = Depends(get_current_user_id)) -> list[ReminderResponse]:
    from app.services.db import DatabaseService as DB
    res = DB.select("reminders", filters={"user_id": str(user_id)}, order_by="remind_at", descending=False)
    return [ReminderResponse.model_validate(item) for item in res.data]


@router.post("", response_model=ReminderResponse)
def create_reminder(payload: ReminderCreate, user_id: uuid.UUID = Depends(get_current_user_id)) -> ReminderResponse:
    reminder_data = {
        "id": str(uuid.uuid4()),
        "user_id": str(user_id),
        "title": payload.title,
        "body": payload.body,
        "remind_at": payload.remind_at.isoformat(),
        "source_conversation_id": str(payload.source_conversation_id) if payload.source_conversation_id else None,
    }
    from app.services.db import DatabaseService as DB
    res = DB.upsert("reminders", reminder_data)
    return ReminderResponse.model_validate(res.data[0])


@router.patch("/{reminder_id}", response_model=ReminderResponse)
def patch_reminder(
    reminder_id: uuid.UUID,
    payload: ReminderPatch,
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> ReminderResponse:
    from app.services.db import DatabaseService as DB
    existing = DB.get_by_id("reminders", str(reminder_id))
    if not existing or existing["user_id"] != str(user_id):
        raise HTTPException(status_code=404, detail="Reminder not found")
        
    updates = payload.model_dump(exclude_none=True)
    if "remind_at" in updates:
        updates["remind_at"] = updates["remind_at"].isoformat()
    
    res = DB.update("reminders", str(reminder_id), updates)
    return ReminderResponse.model_validate(res.data[0])

@router.delete("", status_code=204)
def clear_reminders(user_id: uuid.UUID = Depends(get_current_user_id)):
    from app.services.db import DatabaseService as DB
    DB.delete("reminders", str(user_id), "user_id")
    return None

@router.delete("/{reminder_id}", status_code=204)
def delete_reminder(reminder_id: uuid.UUID, user_id: uuid.UUID = Depends(get_current_user_id)):
    from app.services.db import DatabaseService as DB
    existing = DB.get_by_id("reminders", str(reminder_id))
    if not existing or existing["user_id"] != str(user_id):
        raise HTTPException(status_code=404, detail="Reminder not found")
    DB.delete("reminders", str(reminder_id))
    return None

