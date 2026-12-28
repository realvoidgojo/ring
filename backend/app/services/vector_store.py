from __future__ import annotations

from datetime import datetime, timezone
import logging
import re
from uuid import UUID

from psycopg.types.json import Jsonb

from app.services.db import DatabaseService as DB
from app.services.embeddings import embed_text
from app.services.retrieval import hybrid, terms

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


def _norm_memory_text(value: object) -> str:
    return " ".join(str(value or "").casefold().split())


def _suppressed_set(stored: dict) -> set[str]:
    raw = stored.get("_suppressed") if isinstance(stored, dict) else None
    if not isinstance(raw, list):
        return set()
    return {_norm_memory_text(x) for x in raw if _norm_memory_text(x)}


def _add_suppressed(stored: dict, text: str) -> None:
    norm = _norm_memory_text(text)
    if not norm:
        return
    sup = [str(x) for x in (stored.get("_suppressed") or []) if _norm_memory_text(x)]
    if norm not in {_norm_memory_text(x) for x in sup}:
        sup.append(norm)
    stored["_suppressed"] = sup[-200:]


def _remove_suppressed(stored: dict, text: str) -> None:
    norm = _norm_memory_text(text)
    if not norm or not isinstance(stored.get("_suppressed"), list):
        return
    stored["_suppressed"] = [x for x in stored["_suppressed"] if _norm_memory_text(x) != norm]


def _profile_meta(stored: dict) -> dict[str, dict[str, dict]]:
    meta = stored.get("_meta")
    return meta if isinstance(meta, dict) else {}


def _set_item_meta(
    stored: dict,
    category: str,
    text: str,
    source: str,
    created_at: str | None = None,
    updated_at: str | None = None,
) -> None:
    meta = stored.setdefault("_meta", {})
    if not isinstance(meta, dict):
        meta = {}
        stored["_meta"] = meta
    cat_meta = meta.setdefault(category, {})
    if not isinstance(cat_meta, dict):
        cat_meta = {}
        meta[category] = cat_meta
    key = _norm_memory_text(text)
    existing = cat_meta.get(key) if isinstance(cat_meta.get(key), dict) else {}
    now = datetime.now(timezone.utc).isoformat()
    cat_meta[key] = {
        "source": source,
        "created_at": created_at or existing.get("created_at") or now,
        "updated_at": updated_at or now,
    }


def search_user_context(user_id, embedding, limit=5, query=""):
    # Only return evidence still present in a conversation owned by this user, excluding suppressed memories.
    rows = DB.query(
        """
        WITH evidence AS (
            SELECT v.id::text AS id,
                   v.user_id AS owner_id,
                   'conversation_chunk' AS source,
                   false AS is_corrected,
                   v.payload,
                   v.embedding,
                   c.created_at
            FROM memory_vectors v
            JOIN conversations c ON c.user_id = v.user_id
                AND c.id::text = v.payload->>'conversation_id'
            WHERE v.user_id = %s AND v.kind = 'chunk'
                AND strpos(c.transcript, v.payload->>'text') > 0
            UNION ALL
            SELECT v.id::text AS id,
                   v.user_id AS owner_id,
                   coalesce(nullif(v.payload->>'source', ''), 'explicit_node') AS source,
                   (v.payload->>'user_corrected' = 'true') AS is_corrected,
                   jsonb_build_object(
                       'text', v.payload->>'summary',
                       'timestamp', coalesce(v.payload->>'updated_at', v.payload->>'created_at', v.created_at::text),
                       'source', coalesce(nullif(v.payload->>'source', ''), 'explicit_node')
                   ) AS payload,
                   v.embedding,
                   v.created_at
            FROM memory_vectors v
            WHERE v.user_id = %s AND v.kind = 'node'
                AND (v.payload->>'source' = 'explicit' OR v.payload->>'user_corrected' = 'true')
            UNION ALL
            SELECT c.id::text AS id,
                   c.user_id AS owner_id,
                   'conversation_turn' AS source,
                   false AS is_corrected,
                   jsonb_build_object('text', left(line, 900), 'timestamp', c.created_at,
                                      'conversation_id', c.id, 'source', 'conversation_turn') AS payload,
                   NULL::vector,
                   c.created_at
            FROM conversations c
            CROSS JOIN LATERAL regexp_split_to_table(c.transcript, chr(10)) AS line
            WHERE c.user_id = %s AND line LIKE 'You: %%'
                AND line NOT LIKE 'You: Read %% reference: %%'
                AND NOT EXISTS (
                    SELECT 1 FROM memory_vectors m WHERE m.user_id = c.user_id
                    AND m.kind = 'chunk' AND m.payload->>'conversation_id' = c.id::text
                    AND strpos(m.payload->>'text', line) > 0
                )
        ), filtered AS (
            SELECT e.id, e.source, e.payload, e.embedding, e.created_at
            FROM evidence e
            WHERE (
                (e.source IN ('explicit', 'explicit_node') OR e.is_corrected)
                AND NOT EXISTS (
                    SELECT 1
                    FROM memory_profiles p,
                         LATERAL jsonb_array_elements_text(
                             CASE WHEN jsonb_typeof(p.profile->'_suppressed') = 'array' THEN p.profile->'_suppressed' ELSE '[]'::jsonb END
                         ) AS val
                    WHERE p.user_id = e.owner_id
                      AND lower(trim(regexp_replace(coalesce(e.payload->>'text', ''), '\\s+', ' ', 'g')))
                        = lower(trim(regexp_replace(val, '\\s+', ' ', 'g')))
                )
            ) OR (
                e.source IN ('conversation_chunk', 'conversation_turn')
                AND NOT EXISTS (
                    SELECT 1
                    FROM memory_profiles p,
                         LATERAL jsonb_array_elements_text(
                             CASE WHEN jsonb_typeof(p.profile->'_suppressed') = 'array' THEN p.profile->'_suppressed' ELSE '[]'::jsonb END
                         ) AS val
                    WHERE p.user_id = e.owner_id
                      AND length(trim(regexp_replace(val, '\\s+', ' ', 'g'))) >= 4
                      AND strpos(
                          lower(trim(regexp_replace(coalesce(e.payload->>'text', ''), '\\s+', ' ', 'g'))),
                          lower(trim(regexp_replace(val, '\\s+', ' ', 'g')))
                      ) > 0
                )
            )
        ), candidates AS (
            SELECT f.id, f.source, f.payload, f.created_at,
                   coalesce(1 - (f.embedding <=> %s::vector), 0) AS similarity,
                   regexp_split_to_array(lower(f.payload->>'text'), '[^[:alnum:]_]+') && %s::text[] AS lexical
            FROM filtered f
        ), ranked AS (
            SELECT *, row_number() OVER (PARTITION BY lexical ORDER BY similarity DESC, created_at DESC) AS position
            FROM candidates WHERE similarity >= 0.58 OR lexical
        )
        SELECT id, source, payload, similarity
        FROM ranked WHERE position <= %s ORDER BY similarity DESC, created_at DESC
        """,
        (str(user_id), str(user_id), str(user_id), _format_vector(embedding),
         re.findall(r"\w+", " ".join(terms(query))), max(80, limit * 5)),
    )
    passages = [(r.get("payload") or {}).get("text") or "" for r in rows]
    results, seen = [], set()
    for row in hybrid(query, rows, passages, .58, limit):
        key = _norm_memory_text((row.get("payload") or {}).get("text"))
        if key and key not in seen:
            seen.add(key)
            item = dict(row["payload"], score=row["score"])
            if row.get("id") and not item.get("id"):
                item["id"] = str(row["id"])
            if row.get("source") and not item.get("source"):
                item["source"] = row["source"]
            results.append(item)
            if len(results) == limit:
                break
    return results


def _merge_unique(*groups: Any, limit: int = 12, suppressed: set[str] | None = None) -> list[str]:
    merged: list[str] = []
    seen: set[str] = set()
    blocked = suppressed or set()
    for group in groups:
        if not isinstance(group, list):
            continue
        for item in group:
            text = str(item or "").strip()
            key = _norm_memory_text(text)
            if text and key not in seen and key not in blocked:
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
    suppressed = _suppressed_set(stored)

    node_rows = DB.query(
        """
        SELECT id::text AS id,
               payload->>'summary' AS summary,
               payload->>'node_type' AS node_type,
               payload->>'name' AS name,
               payload->>'source' AS source,
               payload->>'created_at' AS payload_created_at,
               payload->>'updated_at' AS updated_at,
               created_at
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
    node_meta: dict[str, dict[str, Any]] = {}
    for row in node_rows:
        if not isinstance(row, dict):
            continue
        summary = (row.get("summary") or row.get("name") or "").strip()
        if not summary or _norm_memory_text(summary) in suppressed:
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
        created_val = row.get("payload_created_at") or row.get("created_at")
        updated_val = row.get("updated_at") or created_val
        node_meta[_norm_memory_text(summary)] = {
            "node_id": str(row.get("id") or "") or None,
            "source": str(row.get("source") or "explicit_node"),
            "created_at": created_val.isoformat() if hasattr(created_val, "isoformat") else (str(created_val) if created_val else None),
            "updated_at": updated_val.isoformat() if hasattr(updated_val, "isoformat") else (str(updated_val) if updated_val else None),
        }

    facts = _merge_unique(stored.get("facts"), node_facts, suppressed=suppressed)
    preferences = _merge_unique(
        stored.get("preferences"),
        [row.get("preference") for row in pref_rows if isinstance(row, dict) and row.get("preference")],
        suppressed=suppressed,
    )
    people = _merge_unique(stored.get("people"), node_people, suppressed=suppressed)
    projects = _merge_unique(stored.get("projects"), node_projects, suppressed=suppressed)
    topics = _merge_unique(stored.get("topics"), stored.get("recurring_topics"), node_topics, suppressed=suppressed)
    repeated_set = {
        _norm_memory_text(row.get("preference"))
        for row in pref_rows
        if isinstance(row, dict) and row.get("preference")
    }
    meta_by_cat = _profile_meta(stored)
    provenance: list[dict[str, Any]] = []
    for cat, values in (
        ("facts", facts),
        ("preferences", preferences),
        ("people", people),
        ("projects", projects),
        ("topics", topics),
    ):
        cat_meta = meta_by_cat.get(cat) if isinstance(meta_by_cat.get(cat), dict) else {}
        for idx, text in enumerate(values):
            key = _norm_memory_text(text)
            ninfo = node_meta.get(key)
            minfo = cat_meta.get(key) if isinstance(cat_meta.get(key), dict) else {}
            if ninfo:
                src = ninfo["source"]
                created_at = ninfo["created_at"]
                updated_at = ninfo["updated_at"]
                node_id = ninfo["node_id"]
            elif minfo:
                src = str(minfo.get("source") or "inferred_profile")
                created_at = minfo.get("created_at")
                updated_at = minfo.get("updated_at")
                node_id = None
            elif cat == "preferences" and key in repeated_set:
                src = "repeated_statement"
                created_at = None
                updated_at = None
                node_id = None
            else:
                src = "inferred_profile"
                created_at = None
                updated_at = None
                node_id = None
            provenance.append(
                {
                    "id": node_id or f"{cat}:{idx}",
                    "node_id": node_id,
                    "category": cat,
                    "text": text,
                    "source": src,
                    "created_at": created_at,
                    "updated_at": updated_at,
                }
            )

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
        "facts": facts,
        "preferences": preferences,
        "people": people,
        "projects": projects,
        "topics": topics,
        "recurring_topics": topics,
        "provenance": provenance,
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


def _load_stored_profile(user_id) -> dict:
    rows = DB.query("SELECT profile FROM memory_profiles WHERE user_id = %s", (str(user_id),)) or []
    if rows and isinstance(rows[0], dict) and isinstance(rows[0].get("profile"), dict):
        return dict(rows[0]["profile"])
    return {}


def _scrub_profile_value(stored: dict, old_text: str, *, category: str | None = None, new_text: str | None = None) -> None:
    old_norm = _norm_memory_text(old_text)
    if not old_norm:
        return
    categories = [category] if category else ["facts", "preferences", "people", "projects", "topics", "recurring_topics"]
    for cat in categories:
        items = stored.get(cat)
        if not isinstance(items, list):
            continue
        updated: list[str] = []
        seen: set[str] = set()
        for item in items:
            item_str = str(item or "").strip()
            if _norm_memory_text(item_str) == old_norm:
                if new_text and cat != "recurring_topics":
                    val = new_text.strip()[:140]
                    if _norm_memory_text(val) not in seen:
                        seen.add(_norm_memory_text(val))
                        updated.append(val)
                continue
            if item_str and _norm_memory_text(item_str) not in seen:
                seen.add(_norm_memory_text(item_str))
                updated.append(item_str)
        stored[cat] = updated
    if category == "topics":
        stored["recurring_topics"] = list(stored.get("topics") or [])
    _add_suppressed(stored, old_text)
    if new_text:
        _remove_suppressed(stored, new_text)
        _set_item_meta(stored, category or "facts", new_text, "user_corrected")


def delete_memory_node(user_id, node_id) -> bool:
    rows = DB.query(
        "SELECT payload FROM memory_vectors WHERE user_id = %s AND kind = 'node' AND id = %s",
        (str(user_id), node_id),
    ) or []
    if not rows:
        return False
    old_summary = str((rows[0].get("payload") or {}).get("summary") or "").strip()
    DB.execute(
        "DELETE FROM memory_vectors WHERE user_id = %s AND kind = 'node' AND id = %s",
        (str(user_id), node_id),
    )
    if old_summary:
        stored = _load_stored_profile(user_id)
        _scrub_profile_value(stored, old_summary)
        upsert_user_profile(user_id, stored)
    return True


def update_memory_node(user_id, node_id, summary, payload) -> dict | None:
    rows = DB.query(
        "SELECT payload FROM memory_vectors WHERE user_id = %s AND kind = 'node' AND id = %s",
        (str(user_id), node_id),
    ) or []
    if not rows:
        return None
    old_payload = dict(rows[0].get("payload") or {})
    old_summary = str(old_payload.get("summary") or "").strip()
    now_iso = datetime.now(timezone.utc).isoformat()
    vec_literal = _format_vector(embed_text(summary))
    if not vec_literal:
        raise RuntimeError("Embedding generation returned empty vector")
    data = {
        **old_payload,
        **(payload or {}),
        "summary": summary.strip(),
        "source": old_payload.get("source") or "explicit",
        "created_at": old_payload.get("created_at") or now_iso,
        "updated_at": now_iso,
        "user_corrected": True,
    }
    DB.execute(
        "UPDATE memory_vectors SET payload = %s, embedding = %s::vector "
        "WHERE user_id = %s AND kind = 'node' AND id = %s",
        (Jsonb(data), vec_literal, str(user_id), node_id),
    )
    if old_summary and _norm_memory_text(old_summary) != _norm_memory_text(summary):
        stored = _load_stored_profile(user_id)
        _scrub_profile_value(stored, old_summary, new_text=summary)
        upsert_user_profile(user_id, stored)
    return {"id": node_id, "summary": data["summary"], "updated_at": now_iso, "source": data["source"]}


def correct_profile_item(user_id, category: str, old_text: str, new_text: str) -> dict:
    clean_old = old_text.strip()
    clean_new = new_text.strip()[:140]
    stored = _load_stored_profile(user_id)
    cat_list = list(stored.get(category) or [])
    if not any(_norm_memory_text(x) == _norm_memory_text(clean_old) for x in cat_list):
        cat_list.append(clean_old)
    stored[category] = cat_list
    _scrub_profile_value(stored, clean_old, category=category, new_text=clean_new)
    upsert_user_profile(user_id, stored)

    matching_nodes = DB.query(
        "SELECT id, payload FROM memory_vectors WHERE user_id = %s AND kind = 'node' AND lower(trim(payload->>'summary')) = lower(%s)",
        (str(user_id), clean_old),
    ) or []
    for node in matching_nodes:
        update_memory_node(user_id, str(node["id"]), clean_new, {})
    return get_user_profile(user_id)


def delete_profile_item(user_id, category: str, text: str) -> dict:
    clean = text.strip()
    stored = _load_stored_profile(user_id)
    _scrub_profile_value(stored, clean, category=category)
    upsert_user_profile(user_id, stored)

    matching_nodes = DB.query(
        "SELECT id FROM memory_vectors WHERE user_id = %s AND kind = 'node' AND lower(trim(payload->>'summary')) = lower(%s)",
        (str(user_id), clean),
    ) or []
    for node in matching_nodes:
        DB.execute(
            "DELETE FROM memory_vectors WHERE user_id = %s AND kind = 'node' AND id = %s",
            (str(user_id), str(node["id"])),
        )
    return get_user_profile(user_id)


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
