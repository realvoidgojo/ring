import logging
import hashlib

logger = logging.getLogger(__name__)
from datetime import datetime, timezone
from uuid import UUID

from app.services.vector_store import upsert_memory_node_with_temporal
from app.services.embeddings import embed_text

def generate_deterministic_id(node_type: str, primary_key: str) -> str:
    """id: deterministic UUID from sha256(node_type + primary_key)"""
    hash_input = (node_type + primary_key).lower().strip()
    hash_hex = hashlib.sha256(hash_input.encode()).hexdigest()
    # Convert hex to UUID format (first 32 chars)
    return str(UUID(hash_hex[:32]))

def store_memories(user_id: UUID, operations: list, source_conversation_id: str):
    source = "conversation"
    processed_ops = []
    now = datetime.now(timezone.utc).isoformat()


    for op in operations:
        if not isinstance(op, dict):
            continue
        if op.get("op") == "upsert":
            node_type = op.get("node_type")
            primary_key = op.get("primary_key")
            if not node_type or not primary_key:
                continue
                
            node_id = generate_deterministic_id(node_type, primary_key)
            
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

    return processed_ops
