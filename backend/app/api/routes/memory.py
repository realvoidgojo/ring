from __future__ import annotations

import uuid
from typing import List, Optional

from fastapi import APIRouter, Depends

from app.api.deps import get_current_user_id
from app.schemas.memory import MemoryProfileResponse, MemoryNodeUpdate, MemoryNodeResponse
from app.services.qdrant_service import get_user_profile, delete_memory_node, update_memory_node, search_memory_graph

router = APIRouter(prefix="/memory")


@router.get("/profile", response_model=MemoryProfileResponse)
def get_memory_profile(user_id: uuid.UUID = Depends(get_current_user_id)) -> MemoryProfileResponse:
    profile = get_user_profile(user_id)
    return MemoryProfileResponse(user_id=str(user_id), profile=profile)


@router.delete("/nodes/{node_id}")
def delete_node(node_id: str, user_id: uuid.UUID = Depends(get_current_user_id)):
    delete_memory_node(user_id, node_id)
    return {"status": "success"}


@router.patch("/nodes/{node_id}")
def update_node(node_id: str, payload: MemoryNodeUpdate, user_id: uuid.UUID = Depends(get_current_user_id)):
    update_memory_node(user_id, node_id, payload.summary, payload.payload)
    return {"status": "success"}
@router.get("/nodes", response_model=List[MemoryNodeResponse])
def list_nodes(user_id: uuid.UUID = Depends(get_current_user_id)) -> List[MemoryNodeResponse]:
    # Use a dummy vector to list nodes (ideally should use scroll)
    dummy_vector = [0.0] * 768
    results = search_memory_graph(user_id, dummy_vector, limit=100)
    return [MemoryNodeResponse(**res) for res in results]

@router.get("/timeline", response_model=List[MemoryNodeResponse])
def get_timeline(user_id: uuid.UUID = Depends(get_current_user_id)) -> List[MemoryNodeResponse]:
    dummy_vector = [0.0] * 768
    # temporal_weight=1.0 heavily favors recency and temporal scores
    results = search_memory_graph(user_id, dummy_vector, limit=100, temporal_weight=1.0)
    
    # Sort results exclusively by temporal relevance (recency_score or timestamp)
    # The search_memory_graph already sorts by final_score, but since query_vector is dummy,
    # the cosine_sim will be ~0, so final_score is largely recency if temporal_weight=1.0.
    
    return [MemoryNodeResponse(**res) for res in results]

@router.get("/decisions", response_model=List[MemoryNodeResponse])
def get_decisions(user_id: uuid.UUID = Depends(get_current_user_id)) -> List[MemoryNodeResponse]:
    dummy_vector = [0.0] * 768
    results = search_memory_graph(user_id, dummy_vector, limit=100)
    
    # Filter for DECISION nodes
    decisions = [res for res in results if res.get("node_type") == "DECISION"]
    return [MemoryNodeResponse(**res) for res in decisions]

