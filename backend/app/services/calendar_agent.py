import logging
import re
import json
from groq import AsyncGroq
from app.services.usage import metered
from app.core.config import settings
from datetime import datetime

logger = logging.getLogger(__name__)

async def extract_event_details_via_groq(transcript: str, timezone_str: str = "UTC"):
    """
    Uses Groq LLM to extract perfectly formatted event parameters from a transcript.
    """
    if not settings.groq_api_key:
        logger.error("GROQ_API_KEY is not set in environment variables.")
        raise ValueError("Groq API key is missing.")

    client = AsyncGroq(api_key=settings.groq_api_key)
    
    import zoneinfo
    try:
        tz = zoneinfo.ZoneInfo(timezone_str)
    except:
        tz = zoneinfo.ZoneInfo("UTC")
    
    current_time_user = datetime.now(tz).isoformat()
    
    # Updated system prompt to be dynamic
    system_prompt = f"Extract NEW calendar events from context. Exclude resolved ones. ISO-8601 times for {timezone_str}. Return JSON array: [{{title, start_time, end_time, description}}]. Raw JSON only in ```json ... ```."
    
    # Take only the last 12 lines of the transcript to prevent extracting old scheduled events
    recent_transcript = "\n".join(transcript.strip().split("\n")[-12:])
    
    try:
        response = await metered(client.chat.completions.create, "background",
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": f"Context: The current local time (User's Timezone {timezone_str}) is {current_time_user}.\n\nRecent Transcript to analyze:\n{recent_transcript}"}
            ],
            model=settings.reasoning_llm_model,
            temperature=0,
            max_tokens=1024
        )
        
        response_text = response.choices[0].message.content
        logger.debug(f"Raw Groq response: {response_text}")
        
        match = re.search(r'```json\s*(.*?)\s*```', response_text, re.DOTALL)
        if not match:
            logger.error("Failed to find JSON block in Groq response.")
            raise ValueError("No JSON found in LLM response.")
            
        json_str = match.group(1)
        extracted_json = json.loads(json_str)
        logger.info(f"Successfully extracted event data")
        
        return extracted_json
        
    except Exception as e:
        logger.error(f"Error in extract_event_details_via_groq: {str(e)}")
        raise e
