from __future__ import annotations

from datetime import datetime, timezone
import logging
from uuid import UUID

from psycopg.types.json import Jsonb

from app.services.db import DatabaseService as DB
from app.services.embeddings import embed_text

logger = logging.getLogger(__name__)


def _format_vector(vector: list[float]) -> str | None:
    if not vector or not any(vector):
        return None
    return "[" + ",".join(str(float(x)) for x in vector) + "]"


def _search(user_id: UUID | str, kind: str, vector: list[float], limit: int) -> list[dict]:
    vec_literal = _format_vector(vector)
    return DB.query(
        "SELECT id, payload, score FROM match_vectors(%s::uuid, %s, %s::vector, %s)",
        (str(user_id), kind, vec_literal, limit),
    )


def upsert_conversation_chunks(user_id, conversation_id, chunks, embeddings, tags):
    rows = [
        {
            "user_id": str(user_id),
            "id": f"{conversation_id}:{i}",
            "kind": "chunk",
            "embedding": vector,
            "payload": {
                "conversation_id": str(conversation_id),
                "chunk_index": i,
                "text": chunk,
                "tags": tags or [],
                "timestamp": datetime.now(timezone.utc).isoformat(),
            },
        }
        for i, (chunk, vector) in enumerate(zip(chunks, embeddings, strict=True))
    ]
    if rows:
        DB.upsert("memory_vectors", rows)


def search_user_context(user_id, embedding, limit=5):
    return [
        dict(row["payload"], score=row["score"])
        for row in _search(user_id, "chunk", embedding, limit)
    ]


def get_user_profile(user_id):
    row = DB.get_by_id("memory_profiles", str(user_id), "user_id")
    return (
        row["profile"]
        if row
        else {"people": [], "projects": [], "preferences": [], "topics": []}
    )


def upsert_user_profile(user_id, profile):
    DB.upsert("memory_profiles", {"user_id": str(user_id), "profile": profile})


def upsert_memory_node(user_id, node_id, node_type, summary, payload, vector):
    DB.upsert(
        "memory_vectors",
        {
            "user_id": str(user_id),
            "id": str(node_id),
            "kind": "node",
            "embedding": vector,
            "payload": dict(payload, summary=summary, node_type=node_type),
        },
    )


def apply_temporal_decay_to_score(
    base_score: float, recency_score: float, temporal_weight: float
) -> float:
    """Blends semantic similarity with recency scoring."""
    return (base_score * (1.0 - temporal_weight)) + (recency_score * temporal_weight)


def upsert_memory_node_with_temporal(
    user_id: UUID,
    node_id: str,
    node_type: str,
    summary: str,
    payload: dict,
    vector: list[float],
    decay_rate: float = 0.02,
) -> None:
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
        node_type=node_type,
    )

    payload.update(temporal_meta.to_dict())
    upsert_memory_node(user_id, node_id, node_type, summary, payload, vector)


def search_memory_graph(
    user_id: UUID,
    query_vector: list[float],
    limit: int = 10,
    temporal_weight: float = 0.0,
) -> list[dict]:
    results = _search(user_id, "node", query_vector, limit)
    scored_results = []
    now = datetime.now(timezone.utc)
    from app.services.temporal_service import TemporalMetadata

    for r in results:
        payload = r["payload"]
        cosine_sim = r.get("score", 0)

        last_seen_str = (
            payload.get("updated_at") or payload.get("created_at") or now.isoformat()
        )

        try:
            temporal_meta = TemporalMetadata(
                created_at=payload.get("created_at", last_seen_str),
                last_referenced_at=payload.get("last_referenced_at", last_seen_str),
                last_updated_at=payload.get("updated_at", last_seen_str),
                decay_rate=payload.get(
                    "decay_rate", payload.get("decay_score", 0.02)
                ),
                pinned=payload.get("pinned", False),
                node_type=payload.get("node_type", "TOPIC"),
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
            final_score = apply_temporal_decay_to_score(
                cosine_sim, recency_score, temporal_weight
            )
        else:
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

            final_score = (
                (cosine_sim * 0.5)
                + (old_recency * 0.3)
                + (decay_score * 0.1)
                + (pinned_boost * 0.1)
            )

        scored_results.append(
            {
                "id": r["id"],
                "node_type": payload.get("node_type"),
                "text": payload.get("summary"),
                "payload": payload,
                "score": final_score,
                "timestamp": payload.get("updated_at") or payload.get("created_at"),
            }
        )

    scored_results.sort(key=lambda x: x["score"], reverse=True)
    return scored_results


def delete_memory_node(user_id, node_id):
    DB.execute(
        "DELETE FROM memory_vectors WHERE user_id = %s AND kind = 'node' AND id = %s",
        (str(user_id), node_id),
    )


def update_memory_node(user_id, node_id, summary, payload):
    rows = DB.query(
        "SELECT payload FROM memory_vectors WHERE user_id = %s AND kind = 'node' AND id = %s",
        (str(user_id), node_id),
    )
    if rows:
        data = {**rows[0]["payload"], **(payload or {}), "summary": summary}
        vec_literal = _format_vector(embed_text(summary))
        DB.execute(
            "UPDATE memory_vectors SET payload = %s, embedding = %s::vector "
            "WHERE user_id = %s AND kind = 'node' AND id = %s",
            (Jsonb(data), vec_literal, str(user_id), node_id),
        )


def get_memory_nodes_by_conversation(user_id, conversation_id, limit=50):
    points = DB.query(
        "SELECT id, payload FROM memory_vectors "
        "WHERE user_id = %s AND kind = 'node' "
        "AND payload->>'source_conversation_id' = %s "
        "LIMIT %s",
        (str(user_id), str(conversation_id), limit),
    )
    return [
        {
            "id": p["id"],
            "node_type": p["payload"].get("node_type"),
            "text": p["payload"].get("summary"),
            "payload": p["payload"],
            "timestamp": p["payload"].get("updated_at")
            or p["payload"].get("created_at"),
        }
        for p in points
    ]
