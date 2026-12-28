from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel
from app.schemas.drive_sources import InitialSources, ChatSources


class ConversationCreate(BaseModel):
    sources: InitialSources | None = None
    transcript: str = Field(min_length=1, max_length=40000)
    summary: str | None = Field(default=None, max_length=160)
    messages: list[dict[str, Any]] | None = None
    duration_seconds: int | None = None
    tags: list[str] | None = None
    timezone: str | None = None
    extract: bool = True


class ConversationUpdate(BaseModel):
    transcript: str | None = Field(default=None, min_length=1, max_length=40000)
    summary: str | None = Field(default=None, max_length=160)
    messages: list[dict[str, Any]] | None = None
    duration_seconds: int | None = None
    tags: list[str] | None = None
    timezone: str | None = None
    extract: bool = False


class ConversationResponse(ORMModel):
    sources_enabled: bool = False
    id: uuid.UUID
    user_id: uuid.UUID
    transcript: str
    summary: str | None
    messages: list[dict[str, Any]] | None = None
    duration_seconds: int | None
    index_status: str = "pending"
    index_error: str | None = None
    persona_status: str = "pending"
    indexed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime | None = None
    tags: list[str] | None


class ConversationDetail(BaseModel):
    sources: ChatSources | None = None
    active_action: dict[str, Any] | None = None
    conversation: ConversationResponse
    extracted_tasks: list[dict]
    extracted_reminders: list[dict]
    extracted_memory_nodes: list[dict] = []
    ai_error_type: str | None = None  # "rate_limit", "config_missing", or "other"
    indexing_status: str | None = None
    persona_status: str | None = None
    persona_error: str | None = None

