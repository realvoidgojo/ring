from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=1000)
    description: str | None = None
    due_date: date | None = None
    priority: Literal["low", "medium", "high"] = "medium"
    status: Literal["todo", "in_progress", "done"] = "todo"
    linked_conversation_id: uuid.UUID | None = None
    google_tasklist_id: str | None = None


class TaskPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=1000)
    description: str | None = None
    status: Literal["todo", "in_progress", "done"] | None = None
    due_date: date | None = None
    clear_due_date: bool = False
    priority: Literal["low", "medium", "high"] | None = None
    google_tasklist_id: str | None = None


class TaskResponse(ORMModel):
    id: uuid.UUID
    user_id: uuid.UUID
    title: str
    description: str | None = None
    status: str
    priority: str
    due_date: date | None = None
    source_conversation_id: uuid.UUID | None = None
    created_at: datetime
    google_task_id: str | None = None
    google_tasklist_id: str | None = None
    google_tasklist_title: str | None = None
    google_updated_at: datetime | None = None
    last_synced_at: datetime | None = None
    sync_status: str = "local"
    source: str = "ring"
    google_etag: str | None = None
    sync_error: str | None = None
    updated_at: datetime | None = None
