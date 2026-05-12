import logging
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
import uuid
import json

from app.api.deps import get_current_user_id
from app.services.calendar_agent import extract_event_details_via_groq
from app.services.google_tools import get_calendar_tools

router = APIRouter()
logger = logging.getLogger(__name__)

class EventRequest(BaseModel):
    transcript: str

@router.post("/schedule_event")
async def schedule_event_route(
    request: Request,
    user_id: uuid.UUID = Depends(get_current_user_id)
):
    """
    Unified endpoint for scheduling Google Calendar events via transcript extraction.
    """
    try:
        raw_body = await request.body()
        data = json.loads(raw_body)
        transcript = data.get("transcript", "")
        event_data = data.get("event_data")
        timezone_str = data.get("timezone", "UTC")
        
        if event_data:
            logger.info(f"Using provided event_data: {event_data}")
            extracted_data = event_data
        else:
            extracted_data = await extract_event_details_via_groq(transcript, timezone_str=timezone_str)
        
        # 3. Get Calendar tools
        tools = get_calendar_tools(user_id)
        if not tools or "schedule_event" not in tools:
             logger.error(f"Google Calendar tools not available for user {user_id}")
             raise HTTPException(status_code=400, detail="Google Calendar not connected. Please authorize in settings.")
            
        # 4. Normalize data to a list of events
        events_to_schedule = []
        if isinstance(extracted_data, list):
            events_to_schedule = extracted_data
        elif isinstance(extracted_data, dict):
            if "events" in extracted_data and isinstance(extracted_data["events"], list):
                events_to_schedule = extracted_data["events"]
            else:
                events_to_schedule = [extracted_data]
        else:
            raise HTTPException(status_code=400, detail="Invalid event extraction format.")

        results = []
        # 5. Call the Google Calendar logic for each event
        for ev in events_to_schedule:
            start_time = ev.get("start_time") or ev.get("start")
            if isinstance(start_time, dict):
                start_time = start_time.get("dateTime") or start_time.get("date")

            if not start_time:
                start_time = ev.get("date")

            if not start_time:
                logger.error(f"Failed to extract start_time. Data: {ev}")
                raise HTTPException(status_code=400, detail="Start time is missing for an event.")

            end_time = ev.get("end_time") or ev.get("end")
            if isinstance(end_time, dict):
                end_time = end_time.get("dateTime") or end_time.get("date")
            
            if not end_time:
                end_time = ev.get("date")

            summary = (ev.get("event_summary") or 
                       ev.get("summary") or 
                       ev.get("title") or 
                       "New Event")
                       
            res = tools["schedule_event"](
                summary=summary,
                start_time=start_time,
                end_time=end_time,
                description=ev.get("description", ""),
                timezone_str=timezone_str
            )
            results.append({"res": res, "summary": summary})
            logger.info(f"Successfully created event: {res.get('event_id')}")

        if not results:
            raise HTTPException(status_code=400, detail="No valid events found to schedule.")

        return { 
            "ok": True, 
            "link": results[0]["res"].get("html_link"), 
            "summary": results[0]["summary"],
            "events_scheduled": len(results)
        }
        
    except json.JSONDecodeError:
        logger.error("Failed to parse request JSON body")
        raise HTTPException(status_code=400, detail="Invalid JSON in request body")
    except Exception as e:
        logger.error(f"Event creation failed: {str(e)}", exc_info=True)
        # Propagate the error strictly as requested
        raise HTTPException(status_code=400, detail=str(e))
