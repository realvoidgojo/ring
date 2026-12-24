from __future__ import annotations

from pydantic import BaseModel, Field


class ContextRetrieveRequest(BaseModel):
    query: str = Field(min_length=1)
    limit: int = Field(default=5, ge=1, le=50)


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

