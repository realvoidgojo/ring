import logging
import json
import hashlib

logger = logging.getLogger(__name__)
from datetime import datetime, timezone
from uuid import UUID
from typing import Any, List, Optional

from app.core.config import settings
from app.services.llm_service import _get_client as get_llm_client, _parse_json
from app.services.qdrant_service import upsert_memory_node, upsert_memory_node_with_temporal, search_memory_graph
from app.services.embeddings import embed_text

SYSTEM_PROMPT = """Extract memory nodes/edges from transcripts into JSON operations. 
Types:
1. PERSON: {name, email, role, company, relationship, style, asks, preferences, notes}
2. EVENT: {title, date, attendees, location, decisions, action_items}
3. PREFERENCE: {category, value, confidence, quote}
4. COMMITMENT: {made_by, description, deadline, status} (User actions only)
5. TOPIC: {label, summary}
6. DECISION: {description, participants, outcome}

Output JSON Array of ops:
- {op: "upsert", node_type, primary_key, summary: "1-2 sentences", payload: {fields}}
- {op: "edge", from_id_primary, to_id_primary, relation, strength}
"""

def generate_deterministic_id(node_type: str, primary_key: str) -> str:
    """id: deterministic UUID from sha256(node_type + primary_key)"""
    hash_input = (node_type + primary_key).lower().strip()
    hash_hex = hashlib.sha256(hash_input.encode()).hexdigest()
    # Convert hex to UUID format (first 32 chars)
    return str(UUID(hash_hex[:32]))

async def process_memory_extraction(user_id: UUID, transcript: str, source: str = "voice", source_conversation_id: str | None = None):
    llm_client = get_llm_client()
    
    prompt = f"Transcript:\n{transcript}\n\nExtract memory nodes and edges according to your instructions. User ID: {user_id}"
    
    try:
        response = await llm_client.chat.completions.create(
            model=settings.reasoning_llm_model,
            messages=[
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": prompt}
            ],
            temperature=0.1,
            max_tokens=2048,
            response_format={"type": "json_object"}
        )
        
        content = response.choices[0].message.content
        data = _parse_json(content)
        # Handle both {"memory_operations": [...]} and [...]
        operations = data.get("memory_operations", data) if isinstance(data, dict) else data
    except Exception as e:
        logger.error(f"Error in memory extraction: {e}")
        return []

    processed_ops = []
    now = datetime.now(timezone.utc).isoformat()

    # We need a mapping from primary_key to deterministic ID for edges
    key_to_id = {}

    for op in operations:
        if not isinstance(op, dict):
            continue
        if op.get("op") == "upsert":
            node_type = op.get("node_type")
            primary_key = op.get("primary_key")
            if not node_type or not primary_key:
                continue
                
            node_id = generate_deterministic_id(node_type, primary_key)
            key_to_id[primary_key] = node_id
            
            summary = op.get("summary", "")
            payload = op.get("payload", {})
            
            # Add required metadata
            payload["node_type"] = node_type
            payload["created_at"] = payload.get("created_at") or now
            payload["updated_at"] = now
            payload["source"] = source
            payload["source_conversation_id"] = source_conversation_id
            payload["user_id"] = str(user_id)
            payload["pinned"] = payload.get("pinned", False)
            
            # Default decay scores
            if node_type in ["PREFERENCE", "TOPIC"]:
                payload["decay_score"] = payload.get("decay_score", 1.0)
                decay_rate = 0.02
            else:
                payload["decay_score"] = 0.0
                decay_rate = 0.0
                
            # Embedding
            vector = embed_text(summary)
            
            upsert_memory_node_with_temporal(user_id, node_id, node_type, summary, payload, vector, decay_rate=decay_rate)
            processed_ops.append({"node_id": node_id, "node_type": node_type})

    # Process edges
    for op in operations:
        if not isinstance(op, dict):
            continue
        if op.get("op") == "edge":
            from_id = op.get("from_id") or key_to_id.get(op.get("from_id_primary"))
            to_id = op.get("to_id") or key_to_id.get(op.get("to_id_primary"))
            
            if not from_id or not to_id:
                continue
                
            relation = op.get("relation")
            strength = op.get("strength", 1.0)
            
            # Edge is also a point in Qdrant with node_type: "EDGE"
            edge_id = generate_deterministic_id("EDGE", f"{from_id}_{to_id}_{relation}")
            edge_payload = {
                "node_type": "EDGE",
                "from_id": from_id,
                "to_id": to_id,
                "relation_label": relation,
                "strength": strength,
                "created_at": now,
                "user_id": str(user_id)
            }
            edge_summary = f"Relationship: {relation} from {from_id} to {to_id}"
            edge_vector = embed_text(edge_summary)
            
            upsert_memory_node_with_temporal(user_id, edge_id, "EDGE", edge_summary, edge_payload, edge_vector, decay_rate=0.0)
            processed_ops.append({"edge_id": edge_id})

    return processed_ops
