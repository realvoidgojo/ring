from __future__ import annotations

from pydantic import BaseModel
from typing import Optional


class MemoryProfileResponse(BaseModel):
    user_id: str
    profile: dict

class MemoryNodeUpdate(BaseModel):
    summary: str
    payload: dict

class MemoryNodeResponse(BaseModel):
    id: str
    node_type: str
    text: str
    payload: dict
    timestamp: Optional[str] = None

