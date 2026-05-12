from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.deps import get_current_user_id
from app.schemas.tasks import TaskCreate, TaskPatch, TaskResponse

router = APIRouter(prefix="/tasks")


@router.get("", response_model=list[TaskResponse])
def list_tasks(
    status: str | None = Query(default=None),
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> list[TaskResponse]:
    from app.services.supabase_service import SupabaseService
    filters = {"user_id": str(user_id)}
    if status:
        filters["status"] = status
    res = SupabaseService.select("tasks", filters=filters)
    return [TaskResponse.model_validate(item) for item in res.data]


@router.post("", response_model=TaskResponse)
def create_task(payload: TaskCreate, user_id: uuid.UUID = Depends(get_current_user_id)) -> TaskResponse:
    task_data = {
        "id": str(uuid.uuid4()),
        "user_id": str(user_id),
        "title": payload.title,
        "description": payload.description,
        "due_date": payload.due_date.isoformat() if payload.due_date else None,
        "priority": payload.priority,
        "source_conversation_id": str(payload.linked_conversation_id) if payload.linked_conversation_id else None,
    }
    
    from app.services.supabase_service import SupabaseService
    res = SupabaseService.upsert("tasks", task_data)
    return TaskResponse.model_validate(res.data[0])


@router.patch("/{task_id}", response_model=TaskResponse)
def patch_task(task_id: uuid.UUID, payload: TaskPatch, user_id: uuid.UUID = Depends(get_current_user_id)) -> TaskResponse:
    updates = payload.model_dump(exclude_none=True)
    if "due_date" in updates and updates["due_date"]:
        updates["due_date"] = updates["due_date"].isoformat()

    from app.services.supabase_service import SupabaseService
    # Check ownership
    existing = SupabaseService.get_by_id("tasks", str(task_id))
    if not existing or existing["user_id"] != str(user_id):
        raise HTTPException(status_code=404, detail="Task not found")
    
    res = SupabaseService.update("tasks", str(task_id), updates)
    return TaskResponse.model_validate(res.data[0])


@router.delete("/{task_id}")
def delete_task(task_id: uuid.UUID, user_id: uuid.UUID = Depends(get_current_user_id)):
    from app.services.supabase_service import SupabaseService
    existing = SupabaseService.get_by_id("tasks", str(task_id))
    if not existing or existing["user_id"] != str(user_id):
        raise HTTPException(status_code=404, detail="Task not found")
    SupabaseService.delete("tasks", str(task_id))
    return {"ok": True}

