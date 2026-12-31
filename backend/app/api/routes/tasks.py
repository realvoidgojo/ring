from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_current_user_id
from app.schemas.tasks import TaskCreate, TaskPatch, TaskResponse
from app.services.google_tasks_service import (
    create_task_with_sync,
    delete_task_with_sync,
    list_user_tasks,
    update_task_with_sync,
)

router = APIRouter(prefix="/tasks")


@router.get("", response_model=list[TaskResponse])
def list_tasks(
    status: str | None = Query(default=None),
    tasklist_id: str | None = Query(default=None),
    due_filter: str | None = Query(default=None),
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> list[TaskResponse]:
    rows = list_user_tasks(
        user_id,
        status=status,
        tasklist_id=tasklist_id,
        due_filter=due_filter,
    )
    return [TaskResponse.model_validate(item) for item in rows]


@router.post("", response_model=TaskResponse)
def create_task(payload: TaskCreate, user_id: uuid.UUID = Depends(get_current_user_id)) -> TaskResponse:
    created = create_task_with_sync(
        user_id,
        title=payload.title,
        description=payload.description,
        due_date=payload.due_date,
        priority=payload.priority,
        status=payload.status,
        linked_conversation_id=payload.linked_conversation_id,
        google_tasklist_id=payload.google_tasklist_id,
    )
    return TaskResponse.model_validate(created)


@router.patch("/{task_id}", response_model=TaskResponse)
def patch_task(task_id: uuid.UUID, payload: TaskPatch, user_id: uuid.UUID = Depends(get_current_user_id)) -> TaskResponse:
    clear_due = bool(payload.clear_due_date)
    updates = payload.model_dump(exclude_none=True, exclude={"clear_due_date"})
    updated = update_task_with_sync(
        user_id,
        task_id,
        updates,
        clear_due_date=clear_due,
    )
    return TaskResponse.model_validate(updated)


@router.delete("/{task_id}")
def delete_task(task_id: uuid.UUID, user_id: uuid.UUID = Depends(get_current_user_id)):
    return delete_task_with_sync(user_id, task_id)
