from __future__ import annotations

import datetime
from typing import Any
from fastapi import HTTPException
from app.services.google_service import GoogleService
def get_calendar_tools(user_id: Any):
    service = GoogleService(user_id)
    cal = service.get_calendar_service()
    if not cal: return {}

    def list_upcoming_events(
        max_results: int = 10,
        time_min: str | None = None,
        time_max: str | None = None,
    ):
        from app.core.time_utils import get_internet_ist_time
        start_min = time_min or get_internet_ist_time().isoformat()
        kwargs: dict[str, Any] = {
            "calendarId": "primary",
            "timeMin": start_min,
            "maxResults": min(max(int(max_results), 1), 250),
            "singleEvents": True,
            "orderBy": "startTime",
        }
        if time_max:
            kwargs["timeMax"] = time_max
        events_result = cal.events().list(**kwargs).execute()
        return events_result.get('items', [])

    def schedule_event(summary: str, start_time: str, end_time: str | None = None, description: str = "", timezone_str: str = "UTC"):
        # Robust ISO-8601 formatting for Google Calendar
        def format_iso(ts: str | None):
            if not ts: return None
            ts = ts.strip()
            # Handle space instead of T
            if " " in ts and "T" not in ts:
                ts = ts.replace(" ", "T")
            
            # If it's just a date (YYYY-MM-DD)
            if len(ts) == 10 and ts.count('-') == 2:
                # Google Calendar supports all-day events via the `date` key rather than `dateTime`
                # It's better to structure the payload dynamically based on this.
                pass # Keep it as YYYY-MM-DD
                
            return ts

        start_time = format_iso(start_time)
        end_time = format_iso(end_time)

        if not end_time:
            if len(start_time) == 10:
                try:
                    dt = datetime.datetime.fromisoformat(start_time)
                    # For all-day events, the end date is exclusive, so we can add 1 day
                    end_time_dt = dt + datetime.timedelta(days=1)
                    end_time = end_time_dt.date().isoformat()
                except:
                    end_time = start_time
            else:
                try:
                    # Fallback: end_time = start_time + 1h
                    # fromisoformat handles +05:30 or Z natively
                    dt = datetime.datetime.fromisoformat(start_time.replace('Z', '+00:00'))
                    end_time_dt = dt + datetime.timedelta(hours=1)
                    end_time = end_time_dt.isoformat()
                except:
                    end_time = start_time

        start_key = 'date' if len(start_time) == 10 else 'dateTime'
        end_key = 'date' if len(end_time) == 10 else 'dateTime'

        event_body = {
            'summary': summary,
            'description': description,
            'start': {
                start_key: start_time,
            },
            'end': {
                end_key: end_time,
            },
        }
        
        if start_key == 'dateTime' and timezone_str:
            event_body['start']['timeZone'] = timezone_str
        if end_key == 'dateTime' and timezone_str:
            event_body['end']['timeZone'] = timezone_str
        
        try:
            result = cal.events().insert(calendarId='primary', body=event_body).execute()
            # The assistant needs to see this success object
            return {
                "status": "success",
                "event_id": result.get("id"),
                "html_link": result.get("htmlLink"),
                "summary": result.get("summary")
            }
        except Exception as e:
            import logging
            logging.error(f"🔴 [GOOGLE CALENDAR ERROR] {str(e)}")
            import traceback
            traceback.print_exc()
            raise HTTPException(status_code=400, detail=str(e))

    return {
        "list_upcoming_events": list_upcoming_events,
        "schedule_event": schedule_event
    }

def get_drive_tools(user_id: Any):
    service = GoogleService(user_id)
    drive = service.get_drive_service()
    if not drive: return {}

    def search_files(query: str = ""):
        cleaned = query.strip()
        kwargs: dict[str, Any] = {
            "spaces": "drive",
            "pageSize": 25,
            "supportsAllDrives": True,
            "includeItemsFromAllDrives": True,
            "fields": "files(id, name, mimeType)",
        }
        if cleaned:
            escaped = cleaned.replace("\\", "\\\\").replace("'", "\\'")
            kwargs["q"] = f"trashed = false and (name contains '{escaped}' or fullText contains '{escaped}')"
        else:
            kwargs["q"] = "trashed = false"
            kwargs["orderBy"] = "modifiedTime desc"
        results = drive.files().list(**kwargs).execute()
        return results.get("files", [])

    def read_file_content(file_id: str):
        # Simplification: only read text/plain or Google Docs (as text)
        file = drive.files().get(fileId=file_id).execute()
        if file['mimeType'] == 'application/vnd.google-apps.document':
            return drive.files().export(fileId=file_id, mimeType='text/plain').execute().decode('utf-8')
        return "Unsupported file type for reading content."

    return {
        "search_drive_files": search_files,
        "read_drive_file": read_file_content
    }

def get_gmail_tools(user_id: Any):
    service = GoogleService(user_id)
    gmail = service.get_gmail_service()
    if not gmail: return {}

    def list_recent_emails(max_results: int = 5):
        results = gmail.users().messages().list(userId='me', maxResults=max_results).execute()
        messages = results.get('messages', [])
        details = []
        for msg in messages:
            m = gmail.users().messages().get(userId='me', id=msg['id']).execute()
            details.append({
                "id": m['id'],
                "snippet": m['snippet'],
                "subject": next((h['value'] for h in m['payload']['headers'] if h['name'] == 'Subject'), "No Subject")
            })
        return details

    def draft_email(to: str, subject: str, body: str):
        import base64
        from email.message import EmailMessage
        
        message = EmailMessage()
        message.set_content(body)
        message['To'] = to
        message['From'] = 'me'
        message['Subject'] = subject
        
        encoded_message = base64.urlsafe_b64encode(message.as_bytes()).decode()
        create_message = {'message': {'raw': encoded_message}}
        
        return gmail.users().drafts().create(userId='me', body=create_message).execute()

    return {
        "list_recent_emails": list_recent_emails,
        "draft_email": draft_email
    }
