from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field

ProfileCategory = Literal["facts", "preferences", "people", "projects", "topics"]


class MemoryProfileResponse(BaseModel):
    user_id: str
    profile: dict


class MemoryNodeUpdate(BaseModel):
    summary: str = Field(..., min_length=1, max_length=2000)
    payload: dict = Field(default_factory=dict)


class MemoryProfileItemUpdate(BaseModel):
    category: ProfileCategory
    old_text: str = Field(..., min_length=1, max_length=240)
    new_text: str = Field(..., min_length=1, max_length=240)


class MemoryNodeResponse(BaseModel):
    id: str
    node_type: str
    text: str
    payload: dict
    timestamp: Optional[str] = None


