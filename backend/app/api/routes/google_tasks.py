from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.api.deps import get_current_user_id
from app.schemas.tasks import TaskResponse
from app.services.google_tasks_service import (
    create_google_task_list,
    get_task_lists_with_state,
    list_user_tasks,
    migrate_local_tasks_to_google,
    resolve_task_conflict,
    select_google_task_lists,
    sync_google_tasks,
)
from app.services.google_tools import get_calendar_tools, get_drive_tools, get_gmail_tools

router = APIRouter(prefix="/google")


class TaskListCreateBody(BaseModel):
    title: str = Field(min_length=1, max_length=200)


class TaskListSelectBody(BaseModel):
    selected_list_ids: list[str] = Field(default_factory=list, max_length=50)
    default_list_id: str | None = None


class TaskResolveBody(BaseModel):
    resolution: Literal["keep_ring", "use_google"]


@router.get("/calendar/list")
def list_calendar_events(
    time_min: str | None = None,
    time_max: str | None = None,
    max_results: int = 100,
    user_id = Depends(get_current_user_id),
):
    try:
        tools = get_calendar_tools(user_id)
        if not tools or "list_upcoming_events" not in tools:
            raise HTTPException(status_code=400, detail="Google Calendar not connected")
        fn = tools["list_upcoming_events"]
        if time_min is not None or time_max is not None:
            return {"events": fn(max_results=max_results, time_min=time_min, time_max=time_max)}
        return {"events": fn()}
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


@router.get("/tasks/lists")
def list_google_task_lists(user_id: uuid.UUID = Depends(get_current_user_id)):
    return get_task_lists_with_state(user_id)


@router.post("/tasks/lists")
def create_task_list_endpoint(
    body: TaskListCreateBody,
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    return create_google_task_list(user_id, body.title)


@router.post("/tasks/lists/select")
def select_task_lists_endpoint(
    body: TaskListSelectBody,
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    return select_google_task_lists(user_id, body.selected_list_ids, body.default_list_id)


@router.post("/tasks/sync")
def sync_google_tasks_endpoint(user_id: uuid.UUID = Depends(get_current_user_id)):
    report = sync_google_tasks(user_id)
    tasks = [TaskResponse.model_validate(item).model_dump(mode="json") for item in list_user_tasks(user_id)]
    return {**report, "tasks": tasks}


@router.post("/tasks/migrate-local")
def migrate_local_tasks_endpoint(user_id: uuid.UUID = Depends(get_current_user_id)):
    report = migrate_local_tasks_to_google(user_id)
    tasks = [TaskResponse.model_validate(item).model_dump(mode="json") for item in list_user_tasks(user_id)]
    return {**report, "tasks": tasks}


@router.post("/tasks/{task_id}/resolve")
def resolve_google_task_conflict_endpoint(
    task_id: uuid.UUID,
    body: TaskResolveBody,
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    updated = resolve_task_conflict(user_id, task_id, body.resolution)
    if isinstance(updated, dict) and updated.get("deleted"):
        return updated
    return TaskResponse.model_validate(updated).model_dump(mode="json")
