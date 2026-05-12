from __future__ import annotations

from fastapi import APIRouter

from app.schemas.context import ContextRetrieveRequest, ContextRetrieveResponse
from app.services.embeddings import embed_text
from app.services.qdrant_service import search_user_context, search_memory_graph

router = APIRouter(prefix="/context")


@router.post("/retrieve", response_model=ContextRetrieveResponse)
def retrieve_context(payload: ContextRetrieveRequest) -> ContextRetrieveResponse:
    query_embedding = embed_text(payload.query)
    
    # 1. Search raw conversation chunks
    conversation_matches = search_user_context(payload.user_id, query_embedding, payload.limit // 2)
    
    # 2. Search high-level memory nodes
    memory_matches = search_memory_graph(payload.user_id, query_embedding, payload.limit // 2)
    
    # Combine or return both. For now, let's include memory matches as context
    # We might need to adjust ContextRetrieveResponse schema if it's strict.
    
    return ContextRetrieveResponse(matches=conversation_matches + memory_matches)

