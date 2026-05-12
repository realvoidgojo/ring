from __future__ import annotations

import uuid
from pydantic import BaseModel, Field


class ContextRetrieveRequest(BaseModel):
    query: str = Field(min_length=1)
    user_id: uuid.UUID
    limit: int = 5


class ContextChunk(BaseModel):
    score: float
    text: str # This will be the summary for memory nodes
    conversation_id: str | None = None
    chunk_index: int | None = None
    tags: list[str] = []
    timestamp: str | None = None
    node_type: str | None = None
    payload: dict | None = None


class ContextRetrieveResponse(BaseModel):
    matches: list[ContextChunk]

