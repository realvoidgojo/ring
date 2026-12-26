from __future__ import annotations

import logging
import uuid
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.deps import get_current_user_id
from app.schemas.memory import MemoryNodeResponse, MemoryNodeUpdate, MemoryProfileItemUpdate, MemoryProfileResponse
from app.services.vector_store import (
    correct_profile_item,
    delete_memory_node,
    delete_profile_item,
    get_user_profile,
    search_memory_graph,
    update_memory_node,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/memory")


@router.get("/profile", response_model=MemoryProfileResponse)
def get_memory_profile(user_id: uuid.UUID = Depends(get_current_user_id)) -> MemoryProfileResponse:
    profile = get_user_profile(user_id)
    return MemoryProfileResponse(user_id=str(user_id), profile=profile)


@router.patch("/profile/items", response_model=MemoryProfileResponse)
def update_profile_item(
    body: MemoryProfileItemUpdate, user_id: uuid.UUID = Depends(get_current_user_id)
) -> MemoryProfileResponse:
    try:
        profile = correct_profile_item(user_id, body.category, body.old_text, body.new_text)
    except Exception as exc:
        logger.warning("Failed to update memory profile item (%s)", type(exc).__name__)
        raise HTTPException(503, "Memory service unavailable") from exc
    return MemoryProfileResponse(user_id=str(user_id), profile=profile)


@router.delete("/profile/items", response_model=MemoryProfileResponse)
def remove_profile_item(
    category: str = Query(..., pattern="^(facts|preferences|people|projects|topics)$"),
    text: str = Query(..., min_length=1, max_length=240),
    user_id: uuid.UUID = Depends(get_current_user_id),
) -> MemoryProfileResponse:
    profile = delete_profile_item(user_id, category, text)
    return MemoryProfileResponse(user_id=str(user_id), profile=profile)


@router.delete("/nodes/{node_id}")
def delete_node(node_id: str, user_id: uuid.UUID = Depends(get_current_user_id)):
    if not delete_memory_node(user_id, node_id):
        raise HTTPException(404, "Memory item not found")
    return {"status": "success"}


@router.patch("/nodes/{node_id}")
def update_node(node_id: str, payload: MemoryNodeUpdate, user_id: uuid.UUID = Depends(get_current_user_id)):
    try:
        updated = update_memory_node(user_id, node_id, payload.summary, payload.payload)
    except Exception as exc:
        logger.warning("Failed to update memory node (%s)", type(exc).__name__)
        raise HTTPException(503, "Memory embedding service unavailable") from exc
    if updated is None:
        raise HTTPException(404, "Memory item not found")
    return {"status": "success", "node": updated}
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

