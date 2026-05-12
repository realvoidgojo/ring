import logging
from uuid import UUID
from datetime import datetime, timezone
from typing import List, Dict, Optional
from groq import AsyncGroq
from app.core.config import settings
from app.services.qdrant_service import search_memory_graph

logger = logging.getLogger(__name__)

async def generate_text_brief(
    user_id: UUID, 
    event_summary: str, 
    event_attendees: List[str], 
    relevant_memories: List[Dict], 
    timezone_str: str = "UTC"
) -> str:
    """
    Constructs a natural-language brief by:
    1. Formatting relevant memories into a readable context block grouping by type.
    2. Calling Groq LLM to generate a concise 2-3 sentence brief.
    3. Ensuring output is ~150-180 words (roughly 60 seconds of speech).
    """
    if not settings.groq_api_key:
        logger.error("GROQ_API_KEY is not set.")
        return "I'm ready for your meeting, but I couldn't generate a detailed brief right now."

    client = AsyncGroq(api_key=settings.groq_api_key)

    # 1. Group memories by type
    context_blocks = {
        "DECISION": [],
        "COMMITMENT": [],
        "PERSON": [],
        "TOPIC": [],
        "PREFERENCE": [],
        "EVENT": []
    }
    
    for mem in relevant_memories:
        node_type = mem.get("node_type", "TOPIC")
        if node_type in context_blocks:
            context_blocks[node_type].append(mem.get("text") or mem.get("summary") or "")

    context_str = ""
    for node_type, items in context_blocks.items():
        if items:
            context_str += f"\n### {node_type}s:\n"
            for item in items:
                context_str += f"- {item}\n"

    # 2. System Prompt
    system_prompt = f"""Task: Generate 150-180 word pre-meeting brief. Actionable and punchy.
Focus:
- Prior decisions and open asks.
- Recent updates and context.
Structure: 2-3 paragraphs. No generic filler.
Attendees: {', '.join(event_attendees)}
Event: {event_summary}
Timezone: {timezone_str}
Knowledge:
{context_str}
"""

    try:
        response = await client.chat.completions.create(
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": f"Generate the brief for the meeting: {event_summary}"}
            ],
            model=settings.reasoning_llm_model,
            temperature=0.7,
            max_tokens=1024
        )
        
        brief_text = response.choices[0].message.content.strip()
        logger.info(f"Generated brief for event: {event_summary}")
        return brief_text

    except Exception as e:
        logger.error(f"Error generating brief via Groq: {str(e)}")
        # Fallback brief
        return f"Briefing for {event_summary}: This meeting involves {', '.join(event_attendees)}. We have {len(relevant_memories)} past context items related to this. Focus on pending action items and previous decisions."
