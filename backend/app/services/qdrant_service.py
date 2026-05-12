from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID, uuid5
import httpx

from app.core.config import settings
import sys

logger = logging.getLogger(__name__)

def _get_headers():
    return {
        "api-key": settings.qdrant_api_key,
        "Content-Type": "application/json"
    }

def ensure_collections() -> None:
    headers = _get_headers()
    
    with httpx.Client(base_url=settings.qdrant_url, headers=headers, timeout=10, http2=(sys.platform != "win32")) as client:
        # Standard Collections
        for collection in (settings.qdrant_conversations_collection, settings.qdrant_user_profiles_collection, "ring_memory"):
            # Check if exists
            res = client.get(f"/collections/{collection}")
            if res.status_code == 404:
                logger.info(f"Creating collection: {collection}")
                client.put(
                    f"/collections/{collection}",
                    json={
                        "vectors": {"size": 768, "distance": "Cosine"}
                    }
                )
                # Create index
                client.put(
                    f"/collections/{collection}/index",
                    json={
                        "field_name": "user_id",
                        "field_schema": "keyword"
                    }
                )
    
    # Ensure memory index for conversation filtering (source_conversation_id)
    with httpx.Client(base_url=settings.qdrant_url, headers=headers, timeout=10, http2=(sys.platform != "win32")) as client:
        client.put(
            "/collections/ring_memory/index",
            json={
                "field_name": "source_conversation_id",
                "field_schema": "keyword"
            }
        )
            
def upsert_conversation_chunks(user_id: UUID, conversation_id: UUID, chunks: list[str], embeddings: list[list[float]], tags: list[str] | None) -> None:
    ist = timezone(timedelta(hours=5, minutes=30))
    timestamp = datetime.now(ist).isoformat()
    points = []
    
    for idx, (chunk, vector) in enumerate(zip(chunks, embeddings, strict=True)):
        points.append({
            "id": str(uuid5(conversation_id, str(idx))),
            "vector": vector,
            "payload": {
                "user_id": str(user_id),
                "conversation_id": str(conversation_id),
                "chunk_index": idx,
                "text": chunk,
                "timestamp": timestamp,
                "tags": tags or [],
            }
        })
    
    with httpx.Client(base_url=settings.qdrant_url, headers=_get_headers(), timeout=10, http2=(sys.platform != "win32")) as client:
        client.put(
            f"/collections/{settings.qdrant_conversations_collection}/points",
            json={"points": points}
        )

def search_user_context(user_id: UUID, embedding: list[float], limit: int = 5) -> list[dict[str, Any]]:
    with httpx.Client(base_url=settings.qdrant_url, headers=_get_headers(), timeout=10, http2=(sys.platform != "win32")) as client:
        res = client.post(
            f"/collections/{settings.qdrant_conversations_collection}/points/search",
            json={
                "vector": embedding,
                "filter": {
                    "must": [{"key": "user_id", "match": {"value": str(user_id)}}]
                },
                "limit": limit,
                "with_payload": True
            }
        )
        data = res.json()
        results = data.get("result", [])
        
        return [
            {
                "score": r.get("score"),
                "conversation_id": r["payload"].get("conversation_id"),
                "chunk_index": r["payload"].get("chunk_index"),
                "text": r["payload"].get("text"),
                "tags": r["payload"].get("tags", []),
                "timestamp": r["payload"].get("timestamp", ""),
            }
            for r in results
        ]

def get_user_profile(user_id: UUID) -> dict:
    with httpx.Client(base_url=settings.qdrant_url, headers=_get_headers(), timeout=10, http2=(sys.platform != "win32")) as client:
        res = client.post(
            f"/collections/{settings.qdrant_user_profiles_collection}/points/scroll",
            json={
                "filter": {
                    "must": [{"key": "user_id", "match": {"value": str(user_id)}}]
                },
                "limit": 1,
                "with_payload": True
            }
        )
        data = res.json()
        result = data.get("result")
        points = result.get("points", []) if result else []
        
        if not points:
            return {"people": [], "projects": [], "preferences": [], "topics": []}
        return points[0]["payload"].get("profile", {})

def upsert_user_profile(user_id: UUID, profile: dict, embedding: list[float]) -> None:
    point = {
        "id": str(user_id),
        "vector": embedding,
        "payload": {"user_id": str(user_id), "profile": profile}
    }
    with httpx.Client(base_url=settings.qdrant_url, headers=_get_headers(), timeout=10, http2=(sys.platform != "win32")) as client:
        client.put(
            f"/collections/{settings.qdrant_user_profiles_collection}/points",
            json={"points": [point]}
        )

def upsert_memory_node(user_id: UUID, node_id: str, node_type: str, summary: str, payload: dict, vector: list[float]) -> None:
    point = {
        "id": node_id,
        "vector": vector,
        "payload": {
            "user_id": str(user_id),
            "node_type": node_type,
            "summary": summary,
            **payload
        }
    }
    with httpx.Client(base_url=settings.qdrant_url, headers=_get_headers(), timeout=10, http2=(sys.platform != "win32")) as client:
        client.put(f"/collections/ring_memory/points", json={"points": [point]})

def apply_temporal_decay_to_score(base_score: float, recency_score: float, temporal_weight: float) -> float:
    """Blends semantic similarity with recency scoring."""
    return (base_score * (1.0 - temporal_weight)) + (recency_score * temporal_weight)

def upsert_memory_node_with_temporal(user_id: UUID, node_id: str, node_type: str, summary: str, payload: dict, vector: list[float], decay_rate: float = 0.02) -> None:
    from app.services.temporal_service import TemporalMetadata
    
    now = datetime.now(timezone.utc).isoformat()
    created_at = payload.get("created_at", now)
    last_referenced_at = payload.get("last_referenced_at", now)
    last_updated_at = payload.get("updated_at", now)
    pinned = payload.get("pinned", False)
    
    temporal_meta = TemporalMetadata(
        created_at=created_at,
        last_referenced_at=last_referenced_at,
        last_updated_at=last_updated_at,
        decay_rate=decay_rate,
        pinned=pinned,
        node_type=node_type
    )
    
    # Merge temporal fields into payload
    payload.update(temporal_meta.to_dict())
    
    # Call original upsert
    upsert_memory_node(user_id, node_id, node_type, summary, payload, vector)


def search_memory_graph(user_id: UUID, query_vector: list[float], limit: int = 10, temporal_weight: float = 0.0) -> list[dict]:
    with httpx.Client(base_url=settings.qdrant_url, headers=_get_headers(), timeout=10, http2=(sys.platform != "win32")) as client:
        res = client.post(
            f"/collections/ring_memory/points/search",
            json={
                "vector": query_vector,
                "filter": {
                    "must": [{"key": "user_id", "match": {"value": str(user_id)}}]
                },
                "limit": limit,
                "with_payload": True
            }
        )
        data = res.json()
        results = data.get("result", [])
        
    scored_results = []
    now = datetime.now(timezone.utc)
    from app.services.temporal_service import TemporalMetadata

    for r in results:
        payload = r["payload"]
        cosine_sim = r.get("score", 0)
        
        last_seen_str = payload.get("updated_at") or payload.get("created_at") or now.isoformat()
        
        try:
            temporal_meta = TemporalMetadata(
                created_at=payload.get("created_at", last_seen_str),
                last_referenced_at=payload.get("last_referenced_at", last_seen_str),
                last_updated_at=payload.get("updated_at", last_seen_str),
                decay_rate=payload.get("decay_rate", payload.get("decay_score", 0.02)), # Fallback to decay_score if decay_rate missing
                pinned=payload.get("pinned", False),
                node_type=payload.get("node_type", "TOPIC")
            )
            recency_score = temporal_meta.compute_recency_score(now)
            temporal_context = temporal_meta.classify_freshness(now)
            payload["temporal_context"] = temporal_context
            payload["recency_score"] = recency_score
        except Exception as e:
            logger.error(f"Error processing temporal metadata for node {r['id']}: {e}")
            recency_score = 0.5
            payload["temporal_context"] = "stale"
            payload["recency_score"] = 0.5
            
        if temporal_weight > 0:
            final_score = apply_temporal_decay_to_score(cosine_sim, recency_score, temporal_weight)
        else:
            # Backward compatibility with existing scoring logic
            try:
                last_seen = datetime.fromisoformat(last_seen_str.replace("Z", "+00:00"))
                if last_seen.tzinfo is None:
                    last_seen = last_seen.replace(tzinfo=timezone.utc)
                days_since = (now - last_seen).days
                old_recency = 1 / (1 + days_since)
            except Exception:
                old_recency = 0.5
                
            decay_score = payload.get("decay_score", 1.0)
            pinned_boost = 1.0 if payload.get("pinned", False) else 0.0
            
            final_score = (cosine_sim * 0.5) + (old_recency * 0.3) + (decay_score * 0.1) + (pinned_boost * 0.1)
        
        scored_results.append({
            "id": r["id"],
            "node_type": payload.get("node_type"),
            "text": payload.get("summary"),
            "payload": payload,
            "score": final_score,
            "timestamp": payload.get("updated_at") or payload.get("created_at")
        })
        
    scored_results.sort(key=lambda x: x["score"], reverse=True)
    return scored_results

def delete_memory_node(user_id: UUID, node_id: str) -> None:
    with httpx.Client(base_url=settings.qdrant_url, headers=_get_headers(), timeout=10, http2=(sys.platform != "win32")) as client:
        client.post(
            f"/collections/ring_memory/points/delete",
            json={"points": [node_id]}
        )

def update_memory_node(user_id: UUID, node_id: str, summary: str, payload: dict) -> None:
    from app.services.embeddings import embed_text
    vector = embed_text(summary)
    upsert_memory_node(user_id, node_id, payload.get("node_type", "TOPIC"), summary, payload, vector)

def get_memory_nodes_by_conversation(user_id: UUID, conversation_id: str, limit: int = 50) -> list[dict]:
    with httpx.Client(base_url=settings.qdrant_url, headers=_get_headers(), timeout=10, http2=(sys.platform != "win32")) as client:
        res = client.post(
            f"/collections/ring_memory/points/scroll",
            json={
                "filter": {
                    "must": [
                        {"key": "user_id", "match": {"value": str(user_id)}},
                        {"key": "source_conversation_id", "match": {"value": str(conversation_id)}}
                    ]
                },
                "limit": limit,
                "with_payload": True
            }
        )
        if res.status_code != 200:
            logger.error(f"Qdrant scroll error: {res.status_code} {res.text}")
            return []
            
        data = res.json()
        result = data.get("result")
        if not result or not isinstance(result, dict):
            return []
            
        points = result.get("points", [])
        
        return [
            {
                "id": p["id"],
                "node_type": p["payload"].get("node_type"),
                "text": p["payload"].get("summary"),
                "payload": p["payload"],
                "timestamp": p["payload"].get("updated_at") or p["payload"].get("created_at")
            }
            for p in points
        ]
