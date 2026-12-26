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
        if vector is not None
    ]
    if rows:
        DB.upsert("memory_vectors", rows)


def search_user_context(user_id, embedding, limit=5, query=""):
    # Only return evidence still present in a conversation owned by this user.
    rows = DB.query(
        """
        WITH evidence AS (
            SELECT v.payload, v.embedding, c.created_at
            FROM memory_vectors v
            JOIN conversations c ON c.user_id = v.user_id
                AND c.id::text = v.payload->>'conversation_id'
            WHERE v.user_id = %s AND v.kind = 'chunk'
                AND strpos(c.transcript, v.payload->>'text') > 0
            UNION ALL
            SELECT jsonb_build_object('text', payload->>'summary', 'timestamp', created_at),
                   embedding, created_at
            FROM memory_vectors WHERE user_id = %s AND kind = 'node' AND payload->>'source' = 'explicit'
            UNION ALL
            SELECT jsonb_build_object('text', left(line, 900), 'timestamp', c.created_at,
                                      'conversation_id', c.id), NULL::vector, c.created_at
            FROM conversations c
            CROSS JOIN LATERAL regexp_split_to_table(c.transcript, chr(10)) AS line
            WHERE c.user_id = %s AND line LIKE 'You: %%'
                AND line NOT LIKE 'You: Read %% reference: %%'
                AND NOT EXISTS (
                    SELECT 1 FROM memory_vectors m WHERE m.user_id = c.user_id
                    AND m.kind = 'chunk' AND m.payload->>'conversation_id' = c.id::text
                    AND strpos(m.payload->>'text', line) > 0
                )
        ), candidates AS (
            SELECT v.payload, v.created_at,
                   coalesce(1 - (v.embedding <=> %s::vector), 0) AS similarity,
                   ts_rank_cd(to_tsvector('simple', v.payload->>'text'),
                              websearch_to_tsquery('simple', %s)) AS lexical
            FROM evidence v
        )
        SELECT payload, similarity + least(lexical * 3, 0.5) AS score
        FROM candidates WHERE similarity >= 0.58 OR lexical > 0
        ORDER BY score DESC, created_at DESC LIMIT %s
        """,
        (str(user_id), str(user_id), str(user_id), _format_vector(embedding), query[:512], limit * 3),
    )
    results, seen = [], set()
    top_score = rows[0]["score"] if rows else 0
    for row in rows:
        if top_score >= 0.65 and row["score"] < top_score - 0.15:
            continue
        key = " ".join(row["payload"]["text"].casefold().split())
        if key and key not in seen:
            seen.add(key)
            results.append(dict(row["payload"], score=row["score"]))
            if len(results) == limit:
                break
    return results


def _merge_unique(*groups: Any, limit: int = 12) -> list[str]:
    merged: list[str] = []
    seen: set[str] = set()
    for group in groups:
        if not isinstance(group, list):
            continue
        for item in group:
            text = str(item or "").strip()
            key = text.lower()
            if text and key not in seen:
                seen.add(key)
                merged.append(text[:140])
                if len(merged) >= limit:
                    return merged
    return merged


def get_user_profile(user_id):
    uid = str(user_id)
    user_rows = DB.query("SELECT display_name, email FROM users WHERE id = %s", (uid,)) or []
    user_row = user_rows[0] if user_rows and isinstance(user_rows[0], dict) else {}

    profile_rows = DB.query("SELECT profile FROM memory_profiles WHERE user_id = %s", (uid,)) or []
    stored = (
        profile_rows[0].get("profile")
        if profile_rows and isinstance(profile_rows[0], dict) and isinstance(profile_rows[0].get("profile"), dict)
        else {}
    )

    node_rows = DB.query(
        """
        SELECT payload->>'summary' AS summary,
               payload->>'node_type' AS node_type,
               payload->>'name' AS name
        FROM memory_vectors
        WHERE user_id = %s AND kind = 'node'
        ORDER BY created_at DESC
        LIMIT 20
        """,
        (uid,),
    ) or []

    # Preserve strict repeated explicit first-person preferences alongside learned persona.
    pref_rows = DB.query(
        """
        SELECT lower(trim(trailing '.! ' FROM trim(msg->>'text'))) AS preference
        FROM conversations c CROSS JOIN LATERAL jsonb_array_elements(
            CASE WHEN jsonb_typeof(messages) = 'array' THEN messages ELSE '[]' END
        ) msg
        WHERE c.user_id = %s AND msg->>'who' = 'You'
          AND msg->>'text' ~* '^I (prefer|like|usually|always) [^?!.]{2,100}[.!]?$'
          AND c.created_at >= now() - interval '90 days'
        GROUP BY 1 HAVING count(DISTINCT (c.created_at AT TIME ZONE 'UTC')::date) >= 3
        ORDER BY max(c.created_at) DESC LIMIT 12
        """,
        (uid,),
    ) or []

    chat_rows = DB.query(
        """
        SELECT left(coalesce(nullif(summary, ''), transcript), 220) AS summary,
               updated_at
        FROM conversations
        WHERE user_id = %s AND coalesce(nullif(summary, ''), transcript) <> ''
        ORDER BY updated_at DESC, created_at DESC
        LIMIT 6
        """,
        (uid,),
    ) or []

    node_facts, node_people, node_projects, node_topics = [], [], [], []
    for row in node_rows:
        if not isinstance(row, dict):
            continue
        summary = (row.get("summary") or row.get("name") or "").strip()
        if not summary:
            continue
        kind = str(row.get("node_type") or "").upper()
        if kind == "PERSON":
            node_people.append(summary)
        elif kind in {"PROJECT"}:
            node_projects.append(summary)
        elif kind in {"TOPIC"}:
            node_topics.append(summary)
        else:
            node_facts.append(summary)

    topics = _merge_unique(stored.get("topics"), stored.get("recurring_topics"), node_topics)
    recent_chats = []
    for row in chat_rows:
        if not isinstance(row, dict):
            continue
        summary = str(row.get("summary") or "").strip()
        if not summary:
            continue
        updated_at = row.get("updated_at")
        recent_chats.append(
            {
                "summary": summary,
                "date": updated_at.isoformat() if hasattr(updated_at, "isoformat") else str(updated_at or ""),
            }
        )

    return {
        "name": str(user_row.get("display_name") or "").strip(),
        "email": str(user_row.get("email") or "").strip(),
        "facts": _merge_unique(stored.get("facts"), node_facts),
        "preferences": _merge_unique(
            stored.get("preferences"),
            [row.get("preference") for row in pref_rows if isinstance(row, dict) and row.get("preference")],
        ),
        "people": _merge_unique(stored.get("people"), node_people),
        "projects": _merge_unique(stored.get("projects"), node_projects),
        "topics": topics,
        "recurring_topics": topics,
        "recent_chats": recent_chats,
    }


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
    if any(query_vector):
        results = _search(user_id, "node", query_vector, limit)
    else:
        results = DB.query(
            "SELECT id, payload, 0 AS score FROM memory_vectors "
            "WHERE user_id = %s AND kind = 'node' ORDER BY created_at DESC LIMIT %s",
            (str(user_id), limit),
        )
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
