"""Plan one operation per turn. Provider responses never enter the model history."""

import base64
import io
import json
import logging
import re
from datetime import datetime, timezone
from email.message import EmailMessage
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from googleapiclient.http import MediaIoBaseUpload
from pydantic import BaseModel, Field, ValidationError

from app.api.deps import get_current_user_id
from app.core.config import settings
from app.services.google_service import GoogleService
from app.services.llm_service import _get_client
from app.services.notion_service import NotionService
from app.services.embeddings import embed_text
from app.services.vector_store import search_user_context
from app.services.pending import reserve, consume

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/assistant")
FIELDS = {
    "memory_search": ["query"],
    "notion_search": ["query"],
    "notion_read": ["id"],
    "notion_archive": ["id"],
    "notion_create": ["id", "name", "body"],
    "notion_rename": ["id", "name"],
    "notion_append": ["id", "body"],
    "drive_search": ["query"],
    "drive_read": ["id"],
    "drive_create": ["name", "body"],
    "drive_rename": ["id", "name"],
    "drive_trash": ["id"],
    "mail_list": [],
    "mail_search": ["query"],
    "mail_read": ["id"],
    "mail_trash": ["id"],
    "draft_create": ["to", "subject", "body"],
    "draft_update": ["id", "to", "subject", "body"],
    "draft_list": [],
    "draft_read": ["id"],
    "draft_delete": ["id"],
    "mail_send": ["to", "subject", "body"],
    "calendar_list": [],
    "calendar_create": ["name", "start", "end"],
    "calendar_update": ["id", "name"],
    "calendar_delete": ["id"],
}


class Turn(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    history: list[str] = Field(default_factory=list, max_length=10)
    zone: str = Field(default="UTC", max_length=64)


class Plan(BaseModel):
    reply: str = Field(max_length=1000)
    action: str = ""
    args: dict[str, str] = Field(default_factory=dict)


def validate_plan(plan, history):
    action, args = plan.action, plan.args
    if action not in FIELDS:
        raise ValueError
    for key in FIELDS[action]:
        if not args.get(key, "").strip():
            return {
                "to": "What is the recipient’s email address?",
                "subject": "What subject should I use?",
                "body": "What would you like it to say?",
                "start": "When should the event start?",
                "end": "When should the event end?",
            }.get(key, f"What should I use for {key}?")
    if set(args) != set(FIELDS[action]) or any(len(v) > 8000 for v in args.values()):
        raise ValueError
    user_lines = [line for line in history if not line.startswith("Ring: ")]
    for key in ("id", "to"):
        if key in args and not any(
            re.search(r"(?<![\w@.+-])" + re.escape(args[key]) + r"(?![\w@+-]|\.\w)", text)
            for text in user_lines
        ):
            return f"Please enter the exact {key} for this request."
    if "id" in args and not re.fullmatch(r"[A-Za-z0-9_-]{1,256}", args["id"]):
        raise ValueError
    if "to" in args and not re.fullmatch(
        r"[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+", args["to"]
    ):
        return "What is the recipient’s email address?"
    if "start" in args:
        start, end = [
            datetime.fromisoformat(args[key].replace("Z", "+00:00"))
            for key in ("start", "end")
        ]
        if not start.tzinfo or not end.tzinfo or end <= start:
            return "When should the event start and end, including the time zone?"
    return None


@router.post("/turn")
async def turn(body: Turn, user_id: UUID = Depends(get_current_user_id)):
    if not settings.groq_api_key:
        raise HTTPException(503, "Set GROQ_API_KEY to enable assistant conversations")
    prompt = (
        "You are Ring, a friendly voice assistant. Speak naturally in the user's language. "
        "Respond as JSON {reply:string, action:string, args:object}. Keep replies brief. "
        "Chat normally with action empty. If details are missing, ask one short question "
        "with action empty. Ask for only ONE missing field per turn. "
        "For example, 'Draft an email' should prompt only 'What is the recipient’s email address?' "
        "Collect recipient first, then subject, then body. Keep all details already given. "
        "Never invent IDs, recipients, dates, content or results. "
        "Only propose an operation requested by the user. Never claim success. "
        "Use RFC3339 times with UTC offsets. Drive creates plain text files. For notion_create, id is the parent page ID. "
        "For questions about prior conversations use memory_search. To locate an ID, propose a search or list. Allowed actions and string arguments: "
        + json.dumps(FIELDS)
        + " UTC now "
        + datetime.now(timezone.utc).isoformat()
    )
    history = [line[:1200] for line in body.history] + [body.message]
    try:
        response = await _get_client().chat.completions.create(
            model=settings.reasoning_llm_model,
            temperature=0.2,
            max_tokens=2048,
            response_format={"type": "json_object"},
            messages=[
                {"role": "system", "content": prompt},
                {
                    "role": "user",
                    "content": json.dumps({"timezone": body.zone, "dialogue": history}),
                },
            ],
        )
        plan = Plan.model_validate_json(response.choices[0].message.content)
        if not plan.action:
            return {"reply": plan.reply}
        question = validate_plan(plan, history)
        if question:
            return {"reply": question}
    except (ValueError, ValidationError):
        raise HTTPException(422, "Please rephrase that request")
    except Exception:
        logger.exception("Assistant turn failed")
        raise HTTPException(503, "Assistant unavailable. Try again later.")
    return propose(user_id, plan)


def propose(user_id: UUID, plan: Plan):
    op = {"action": plan.action, "args": plan.args}
    return {
        "reply": "Please review the details before I continue.",
        "pending": reserve(user_id, "action", op),
        **op,
    }


class VoiceTool(Plan):
    reply: str = ""
    transcript: str = Field(max_length=12000)


@router.get("/tools")
def voice_tools(user_id: UUID = Depends(get_current_user_id)):
    """Field definitions only. Provider credentials never enter the call."""
    return FIELDS


@router.post("/tools/prepare")
def prepare_voice_tool(body: VoiceTool, user_id: UUID = Depends(get_current_user_id)):
    # A client-side tool can only request a review. Execution requires the
    # same owner-bound, single-use confirmation as a typed request.
    try:
        question = validate_plan(body, body.transcript.splitlines())
    except ValueError:
        raise HTTPException(422, "Invalid action or arguments")
    if question:
        return {"reply": question}
    return propose(user_id, body)


@router.post("/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    language: str = Form(default="en"),
    user_id: UUID = Depends(get_current_user_id),
):
    if not settings.groq_api_key:
        raise HTTPException(503, "Set GROQ_API_KEY to enable voice transcription")
    raw = await file.read()
    if not raw:
        raise HTTPException(400, "Empty audio recording")
    if len(raw) > 10 * 1024 * 1024:
        raise HTTPException(413, "Audio recording too large")
    lang = re.sub(r"[^a-zA-Z]", "", language.split("-")[0])[:2].lower() or "en"
    try:
        result = await _get_client().audio.transcriptions.create(
            file=(file.filename or "voice.webm", raw),
            model="whisper-large-v3-turbo",
            language=lang,
            temperature=0.0,
        )
        return {"text": (getattr(result, "text", None) or "").strip()}
    except Exception:
        logger.exception("Audio transcription failed")
        raise HTTPException(503, "Transcription unavailable. Try again later.")


def execute(service, action, args):
    if action not in FIELDS:
        raise HTTPException(422, "Unsupported action")
    key = args.get("id")
    if action == "memory_search":
        return search_user_context(service.user_id, embed_text(args["query"]), limit=5)
    if action.startswith("notion_"):
        notion = NotionService(user_id=str(service.user_id))
        if action == "notion_search":
            return [
                {
                    "id": p["id"],
                    "url": p.get("url"),
                    "title": "".join(
                        t.get("plain_text", "")
                        for t in p.get("properties", {})
                        .get("title", {})
                        .get("title", [])
                    ),
                }
                for p in notion.search_pages(args["query"])[:10]
            ]
        if action == "notion_read":
            return notion.extract_text_from_blocks(notion.get_blocks(key))[:10000]
        if action == "notion_create":
            page = notion.create_page(key, args["name"], args["body"])
            return {"id": page["id"], "url": page.get("url")}
        if action == "notion_append":
            notion.append_blocks(key, args["body"])
        elif action == "notion_rename":
            notion.update_page(key, args["name"])
        elif action == "notion_archive":
            notion.delete_page(key)
        return {"id": key}
    if action.startswith("drive_"):
        api = service.get_drive_service()
        if not api:
            raise HTTPException(409, "Connect Drive in My Apps")
        files = api.files()
        if action == "drive_search":
            term = args["query"].replace("\\", "\\\\").replace("'", "\\'")
            return files.list(
                q=f"trashed=false and name contains '{term}'",
                fields="files(id,name,mimeType)",
                pageSize=10,
            ).execute()
        if action == "drive_read":
            info = files.get(fileId=key, fields="name,mimeType,size").execute()
            if int(info.get("size", 0)) > 100000:
                raise HTTPException(413, "Choose a smaller document")
            if info["mimeType"] == "application/vnd.google-apps.document":
                raw = files.export_media(fileId=key, mimeType="text/plain").execute()
            elif info["mimeType"].startswith("text/"):
                raw = files.get_media(fileId=key).execute()
            else:
                return info
            return {"name": info["name"], "text": raw[:10000].decode(errors="replace")}
        if action == "drive_create":
            media = MediaIoBaseUpload(
                io.BytesIO(args["body"].encode()), mimetype="text/plain"
            )
            return files.create(body={"name": args["name"]}, media_body=media).execute()
        change = (
            {"trashed": True} if action == "drive_trash" else {"name": args["name"]}
        )
        return files.update(fileId=key, body=change).execute()
    if action.startswith("calendar_"):
        api = service.get_calendar_service()
        if not api:
            raise HTTPException(409, "Connect Calendar in My Apps")
        events = api.events()
        if action == "calendar_list":
            return events.list(
                calendarId="primary",
                singleEvents=True,
                orderBy="startTime",
                timeMin=datetime.now(timezone.utc).isoformat(),
                maxResults=10,
                fields="items(id,summary,start,end,htmlLink)",
            ).execute()
        if action == "calendar_create":
            return events.insert(
                calendarId="primary",
                body={
                    "summary": args["name"],
                    "start": {"dateTime": args["start"]},
                    "end": {"dateTime": args["end"]},
                },
                fields="id,summary",
            ).execute()
        if action == "calendar_update":
            return events.patch(
                calendarId="primary",
                eventId=key,
                body={"summary": args["name"]},
                fields="id,summary",
            ).execute()
        return events.delete(calendarId="primary", eventId=key).execute()
    api = service.get_gmail_service()
    if not api:
        raise HTTPException(409, "Connect Gmail in My Apps")
    messages, drafts = api.users().messages(), api.users().drafts()
    if action in ("mail_search", "mail_list"):
        list_kwargs = {"userId": "me", "maxResults": 5}
        if action == "mail_search":
            list_kwargs["q"] = args["query"]
        ids = messages.list(**list_kwargs).execute()
        return [
            messages.get(
                userId="me",
                id=item["id"],
                format="metadata",
                metadataHeaders=["Subject", "From", "Date"],
                fields="id,snippet,payload/headers",
            ).execute()
            for item in ids.get("messages", [])
        ]
    if action == "draft_list":
        return drafts.list(userId="me", maxResults=10).execute()
    if action in ("mail_read", "draft_read"):
        item = (
            (messages if action == "mail_read" else drafts)
            .get(userId="me", id=key)
            .execute()
        )
        item = item.get("message", item)
        payload = item.get("payload", {})

        def plain(part):
            if part.get("mimeType") == "text/plain" and not part.get("filename"):
                return base64.urlsafe_b64decode(part["body"].get("data", "")).decode(
                    errors="replace"
                )
            return "".join(plain(child) for child in part.get("parts", []))

        return {
            "headers": [
                h
                for h in payload.get("headers", [])
                if h["name"] in ("From", "To", "Subject")
            ],
            "text": plain(payload)[:10000] or item.get("snippet"),
        }
    if action == "mail_trash":
        return messages.trash(userId="me", id=key).execute()
    if action == "draft_delete":
        return drafts.delete(userId="me", id=key).execute()
    email = EmailMessage()
    email["To"], email["Subject"] = args["to"], args["subject"]
    email.set_content(args["body"])
    message = {"raw": base64.urlsafe_b64encode(email.as_bytes()).decode()}
    if action == "mail_send":
        return messages.send(userId="me", body=message).execute()
    if action == "draft_update":
        return drafts.update(
            userId="me", id=key, body={"message": message}, fields="id"
        ).execute()
    if action == "draft_create":
        return drafts.create(
            userId="me", body={"message": message}, fields="id"
        ).execute()
    raise HTTPException(422, "Unsupported action")


@router.post("/{request_id}/confirm")
def confirm(request_id: UUID, user_id: UUID = Depends(get_current_user_id)):
    op = consume(user_id, "action", request_id)
    try:
        return {"result": execute(GoogleService(user_id), **op)}
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(
            502,
            "The provider could not confirm the result. Check the app before retrying.",
        )


@router.post("/{request_id}/cancel")
def cancel(request_id: UUID, user_id: UUID = Depends(get_current_user_id)):
    consume(user_id, "action", request_id)
    return {"ok": True}
