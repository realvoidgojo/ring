"""Google Workspace, Drive PDF, Gmail HTML/text formatting, and local tool execution."""
from __future__ import annotations

import base64
from datetime import datetime, timezone
from email.message import EmailMessage
import io
import json
import logging
import re
from uuid import uuid4

from fastapi import HTTPException
from googleapiclient.http import MediaIoBaseUpload
import httpx

from app.core.config import settings
from app.services.assistant.planning import PERSONAL
from app.services.assistant.registry import (
    ToolValidationError,
    check_argument_structure,
    get_tool_spec,
    validate_strict_schema,
)
from app.services.db import DatabaseService as DB

logger = logging.getLogger(__name__)

DONE_REPLIES = {
    "task_create": "Done — added to your tasks.",
    "task_update": "Done — updated your task.",
    "task_complete": "Done — marked that task as completed.",
    "task_reopen": "Done — reopened that task.",
    "task_delete": "Done — deleted that task.",
    "task_move": "Done — moved that task.",
    "reminder_create": "Done — your reminder is set.",
    "memory_save": "Done — saved that to your memory.",
    "mail_send": "Done — your email has been sent.",
    "mail_trash": "Done — moved that email to trash.",
    "draft_create": "Done — saved your draft.",
    "draft_update": "Done — updated your draft.",
    "draft_delete": "Done — deleted that draft.",
    "calendar_create": "Done — added that to your calendar.",
    "calendar_update": "Done — updated the calendar event.",
    "calendar_delete": "Done — removed the event from your calendar.",
    "drive_create": "Done — created that file in Drive.",
    "drive_rename": "Done — renamed the file.",
    "drive_trash": "Done — moved the file to trash.",
}


def header_val(headers: list[dict] | None, key: str) -> str:
    if not isinstance(headers, list):
        return ""
    for h in headers:
        if isinstance(h, dict) and str(h.get("name", "")).lower() == key.lower():
            return str(h.get("value", ""))
    return ""


def server_tool_context(action: str, data: object) -> str:
    def clean(val: object, limit: int = 140) -> str:
        return re.sub(r"\s+", " ", str(val or "")).replace("|", " ").strip()[:limit]

    if action in ("mail_list", "mail_search") and isinstance(data, list):
        items = []
        for idx, m in enumerate(data[:10], start=1):
            headers = m.get("payload", {}).get("headers") if isinstance(m, dict) else []
            subj = clean(header_val(headers, "Subject") or "(No subject)", 90)
            sender = clean(header_val(headers, "From"), 70)
            items.append(f'{idx}. id={m.get("id", "")} subject="{subj}" from="{sender}"')
        return f"Tool [{action}]: " + (" | ".join(items) if items else "no emails found")
    if action in ("mail_read", "draft_read") and isinstance(data, dict):
        subj = clean(header_val(data.get("headers"), "Subject") or "(No subject)", 90)
        sender = clean(header_val(data.get("headers"), "From"), 70)
        body = clean(data.get("text"), 3500)
        item_id = f'id={data["id"]} ' if data.get("id") else ""
        return f'Tool [{action}]: {item_id}subject="{subj}" from="{sender}" body="{body}"'
    if action == "draft_list" and isinstance(data, dict):
        drafts = data.get("drafts") or []
        items = [f'{idx}. id={d.get("id", "")}' for idx, d in enumerate(drafts[:10], start=1)]
        return "Tool [draft_list]: " + (" | ".join(items) if items else "empty")
    if action == "calendar_list" and isinstance(data, dict):
        evs = data.get("items") or []
        items = [
            f'{idx}. id={e.get("id", "")} title="{clean(e.get("summary"), 80)}" start="{(e.get("start") or {}).get("dateTime") or (e.get("start") or {}).get("date") or ""}"'
            for idx, e in enumerate(evs[:10], start=1)
        ]
        return "Tool [calendar_list]: " + (" | ".join(items) if items else "empty")
    if action == "drive_search" and isinstance(data, dict):
        files = data.get("files") or []
        items = [
            f'{idx}. id={f.get("id", "")} name="{clean(f.get("name"), 80)}" type="{f.get("mimeType", "")}"'
            for idx, f in enumerate(files[:10], start=1)
        ]
        return "Tool [drive_search]: " + (" | ".join(items) if items else "empty")
    if action == "drive_read" and isinstance(data, dict):
        item_id = f'id={data["id"]} ' if data.get("id") else ""
        size_note = f' size_bytes={data["size"]}' if data.get("size") else ""
        large_note = " too_large=true" if data.get("too_large") else ""
        return f'Tool [drive_read]: {item_id}name="{clean(data.get("name"), 80)}"{size_note}{large_note} text="{clean(data.get("text"), 3500)}"'
    if action in ("task_list", "task_search") and isinstance(data, dict):
        tasks = data.get("items") or []
        items = [
            f'{idx}. id={t.get("id", "")} title="{clean(t.get("title"), 80)}" status="{t.get("status", "todo")}" due="{t.get("due_date") or ""}" list="{clean(t.get("google_tasklist_title") or "Ring", 40)}"'
            for idx, t in enumerate(tasks[:15], start=1)
        ]
        return f"Tool [{action}]: " + (" | ".join(items) if items else "no tasks found")
    if action in ("task_create", "task_update", "task_complete", "task_reopen", "task_move") and isinstance(data, dict) and data.get("id"):
        return f'Tool [{action}]: id={data.get("id")} title="{clean(data.get("title"), 80)}"'
    if action == "memory_search" and isinstance(data, list):
        items = [f'{idx}. {clean(m.get("text") if isinstance(m, dict) else m, 240)}' for idx, m in enumerate(data[:6], start=1)]
        return "Tool [memory_search]: " + (" | ".join(items) if items else "empty")
    return f"Tool [{action}]: {clean(json.dumps(data), 400)}"


def clean_email_text(raw: str) -> str:
    """Strip HTML/MSO comments, VML tags, invisible spacers, and excess blank lines from email text."""
    text = raw or ""
    text = re.sub(r"<!--\[if[^\]]*\]>(?:<!-->)?", "", text, flags=re.IGNORECASE)
    text = re.sub(r"<!\[if[^\]]*\]>|<!\[endif\](?:-->)?", "", text, flags=re.IGNORECASE)
    text = re.sub(r"<!--[\s\S]*?-->", "", text)
    text = re.sub(r"</?(?:v|w|o):[^>]+>", "", text, flags=re.IGNORECASE)
    text = re.sub(r"<style[\s\S]*?</style>|<script[\s\S]*?</script>", "", text, flags=re.IGNORECASE)
    text = re.sub(r"<(https?://[^>\s]+)>", r"\1", text)
    text = re.sub(r"[\u034f\u200b-\u200f\u202a-\u202e\ufeff\u200c\u200d]+", "", text)
    lines = [re.sub(r"[ \t]{2,}", " ", ln).strip() for ln in text.splitlines()]
    cleaned_lines: list[str] = []
    blank_run = 0
    for ln in lines:
        if not ln:
            blank_run += 1
            if blank_run <= 1 and cleaned_lines:
                cleaned_lines.append("")
        else:
            blank_run = 0
            cleaned_lines.append(ln)
    return "\n".join(cleaned_lines).strip()


def html_to_text(raw_html: str) -> str:
    text = re.sub(r"<(style|script|head)[\s\S]*?</\1>", "", raw_html, flags=re.IGNORECASE)
    text = re.sub(r"<br\s*/?>|</(?:p|div|tr|li|h[1-6])>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", " ", text)
    return clean_email_text(text)


def extract_pdf_text(raw: bytes, max_chars: int = 20000) -> str:
    try:
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(raw))
        chunks: list[str] = []
        total = 0
        for page in reader.pages[:25]:
            page_text = (page.extract_text() or "").strip()
            if not page_text:
                continue
            chunks.append(page_text)
            total += len(page_text)
            if total >= max_chars:
                break
        text = "\n\n".join(chunks).strip()
        if not text:
            return "No extractable text found in this PDF (it may contain scanned images)."
        return text[:max_chars] + "\n…" if len(text) > max_chars else text
    except Exception:
        logger.warning("Failed to parse PDF bytes")
        return "Could not extract readable text from this PDF. Use Open in Drive to view the file."


def _execute_personal(service, action: str, args: dict[str, str], *, embed_fn, memory_upsert_fn) -> dict:
    row = {"id": str(uuid4()), "user_id": str(service.user_id)}
    if action == "memory_save":
        text = args["text"]
        memory_upsert_fn(
            service.user_id,
            row["id"],
            "TOPIC",
            text,
            {"source": "explicit", "created_at": datetime.now(timezone.utc).isoformat()},
            embed_fn(text),
        )
        return {"id": row["id"], "saved": True}
    if action == "task_create":
        if not settings.database_url:
            return {"id": row["id"], "saved": True, "title": args["title"]}
        from app.services.google_tasks_service import create_task_with_sync, get_task_lists_with_state

        api = service.get_tasks_service()
        target_list_id = None
        list_name = (args.get("list_name") or "").strip()
        if list_name and api:
            try:
                state = get_task_lists_with_state(service.user_id, tasks_api=api)
                match = next(
                    (l for l in state["lists"] if str(l.get("title") or "").strip().lower() == list_name.lower()),
                    None,
                )
                if match:
                    target_list_id = match["id"]
            except Exception:
                target_list_id = None
        created = create_task_with_sync(
            service.user_id,
            title=args["title"],
            description=(args.get("description") or "").strip() or None,
            due_date=(args.get("due_date") or "").strip() or None,
            priority=(args.get("priority") or "").strip().lower() or "medium",
            google_tasklist_id=target_list_id,
            tasks_api=api,
        )
        return {**created, "saved": True}
    DB.upsert("reminders", {**row, **args})
    return {"id": row["id"], "saved": True}


def _execute_tasks(service, action: str, args: dict[str, str]):
    api = service.get_tasks_service()
    if not settings.database_url:
        if not api:
            raise HTTPException(409, "Connect Google Tasks in My Apps")
        if action == "task_lists":
            resp = api.tasklists().list(maxResults=100).execute()
            return {"lists": resp.get("items", []) if isinstance(resp, dict) else []}
        if action in ("task_list", "task_search", "task_sync"):
            lists_resp = api.tasklists().list(maxResults=100).execute()
            tasks_resp = api.tasks().list(tasklist="@default", showCompleted=True, showHidden=True).execute()
            if action == "task_sync":
                return {"synced": True, "lists": lists_resp.get("items", []) if isinstance(lists_resp, dict) else []}
            return {"synced": True, "items": tasks_resp.get("items", []) if isinstance(tasks_resp, dict) else []}
        if action == "task_update":
            return api.tasks().patch(tasklist="@default", task=args["id"], body={"title": args.get("title") or "Task"}).execute()
        if action == "task_complete":
            return api.tasks().patch(tasklist="@default", task=args["id"], body={"status": "completed"}).execute()
        if action == "task_reopen":
            return api.tasks().patch(tasklist="@default", task=args["id"], body={"status": "needsAction", "completed": None}).execute()
        if action == "task_delete":
            return api.tasks().delete(tasklist="@default", task=args["id"]).execute() or {"ok": True}
        if action == "task_move":
            api.tasklists().list(maxResults=100).execute()
            return api.tasks().move(tasklist="@default", task=args["id"], destinationTasklist="@default").execute()
        raise HTTPException(422, "Unsupported task action")

    from app.services.google_tasks_service import (
        delete_task_with_sync,
        get_task_lists_with_state,
        list_user_tasks,
        sync_google_tasks,
        update_task_with_sync,
    )

    if action == "task_lists":
        return get_task_lists_with_state(service.user_id, tasks_api=api)

    if action == "task_sync":
        report = sync_google_tasks(service.user_id, tasks_api=api)
        return {**report, "items": list_user_tasks(service.user_id)}

    if action in ("task_list", "task_search"):
        sync_warning = None
        if api:
            try:
                sync_google_tasks(service.user_id, tasks_api=api)
            except Exception as exc:
                sync_warning = getattr(exc, "detail", None) or "Showing local tasks; sync failed."
        status_arg = (args.get("status") or "").strip().lower()
        due_arg = (args.get("due") or "").strip().lower()
        list_name = (args.get("list_name") or "").strip().lower()
        query = (args.get("query") or "").strip().lower()

        items = list_user_tasks(service.user_id, due_filter=due_arg or None)
        if status_arg and status_arg != "all":
            if status_arg == "pending":
                items = [t for t in items if t.get("status") != "done"]
            else:
                items = [t for t in items if t.get("status") == status_arg]
        if list_name:
            items = [
                t for t in items
                if list_name in str(t.get("google_tasklist_title") or "Ring").lower()
            ]
        if query:
            terms = [w for w in re.findall(r"\w+", query) if len(w) >= 2] or [query]
            items = [
                t for t in items
                if any(
                    term in f"{t.get('title', '')} {t.get('description', '')} {t.get('google_tasklist_title', '')}".lower()
                    for term in terms
                )
            ]
        out: dict[str, Any] = {"synced": bool(api) and not sync_warning, "items": items}
        if sync_warning:
            out["sync_warning"] = sync_warning
        return out

    if action == "task_update":
        updates: dict[str, Any] = {}
        clear_due = False
        if (args.get("title") or "").strip():
            updates["title"] = args["title"].strip()
        if (args.get("description") or "").strip():
            updates["description"] = args["description"].strip()
        if (args.get("priority") or "").strip():
            updates["priority"] = args["priority"].strip().lower()
        if (args.get("status") or "").strip():
            updates["status"] = args["status"].strip().lower()
        raw_due = (args.get("due_date") or "").strip()
        if raw_due.lower() == "clear":
            clear_due = True
        elif raw_due:
            updates["due_date"] = raw_due
        return update_task_with_sync(
            service.user_id,
            args["id"],
            updates,
            clear_due_date=clear_due,
            tasks_api=api,
        )

    if action == "task_complete":
        return update_task_with_sync(service.user_id, args["id"], {"status": "done"}, tasks_api=api)

    if action == "task_reopen":
        return update_task_with_sync(service.user_id, args["id"], {"status": "todo"}, tasks_api=api)

    if action == "task_delete":
        return delete_task_with_sync(service.user_id, args["id"], tasks_api=api)

    if action == "task_move":
        if not api:
            raise HTTPException(409, "Connect Google Tasks in Apps to move tasks between lists")
        state = get_task_lists_with_state(service.user_id, tasks_api=api)
        target_name = args["list_name"].strip().lower()
        match = next(
            (l for l in state["lists"] if str(l.get("title") or "").strip().lower() == target_name),
            None,
        )
        if not match:
            raise HTTPException(404, f"Task list '{args['list_name']}' not found")
        return update_task_with_sync(
            service.user_id,
            args["id"],
            {"google_tasklist_id": match["id"]},
            tasks_api=api,
        )

    raise HTTPException(422, "Unsupported task action")


def _execute_drive(service, action: str, args: dict[str, str]) -> dict:
    api = service.get_drive_service()
    if not api:
        raise HTTPException(409, "Connect Drive in My Apps")
    files = api.files()
    key = args.get("id")
    if action == "drive_search":
        query = (args.get("query") or "").strip()
        if not query or query.lower() in {"*", "all", "recent", "files"}:
            q = "trashed=false"
        elif query.lower() in {"pdf", "pdfs", ".pdf"}:
            q = "trashed=false and (mimeType='application/pdf' or name contains 'pdf')"
        else:
            term = query.replace("\\", "\\\\").replace("'", "\\'")
            q = f"trashed=false and name contains '{term}'"
        return files.list(
            q=q,
            orderBy="modifiedTime desc",
            fields="files(id,name,mimeType,webViewLink,size)",
            pageSize=10,
        ).execute()
    if action == "drive_read":
        info = files.get(fileId=key, fields="name,mimeType,size,webViewLink").execute()
        mime = info.get("mimeType") or ""
        size = int(info.get("size", 0) or 0)
        max_bytes = 10_000_000 if mime == "application/pdf" else 500_000
        if size > max_bytes:
            size_mb = round(size / (1024 * 1024), 2)
            return {
                "id": key,
                "name": info["name"],
                "mimeType": mime,
                "size": size,
                "webViewLink": info.get("webViewLink"),
                "too_large": True,
                "text": (
                    f'"{info["name"]}" is {size_mb} MB, which exceeds the {max_bytes // 1_000_000 or 1} MB '
                    "inline preview limit. Open it directly in Google Drive above."
                ),
            }
        if mime == "application/vnd.google-apps.document":
            raw = files.export_media(fileId=key, mimeType="text/plain").execute()
            text = raw[:20000].decode(errors="replace")
        elif mime == "application/pdf":
            raw = files.get_media(fileId=key).execute()
            text = extract_pdf_text(raw, max_chars=20000)
        elif mime.startswith("text/") or mime in {"application/json", "application/xml"}:
            raw = files.get_media(fileId=key).execute()
            text = raw[:20000].decode(errors="replace")
        else:
            return {
                "id": key,
                "name": info["name"],
                "mimeType": mime,
                "size": size,
                "webViewLink": info.get("webViewLink"),
                "text": f"Inline preview isn't supported for {mime or 'this file type'}. Use Open in Drive above.",
            }
        return {
            "id": key,
            "name": info["name"],
            "mimeType": mime,
            "size": size,
            "webViewLink": info.get("webViewLink"),
            "text": text,
        }
    if action == "drive_create":
        media = MediaIoBaseUpload(io.BytesIO(args["body"].encode()), mimetype="text/plain")
        return files.create(body={"name": args["name"]}, media_body=media).execute()
    change = {"trashed": True} if action == "drive_trash" else {"name": args["name"]}
    return files.update(fileId=key, body=change).execute()


def _execute_calendar(service, action: str, args: dict[str, str]):
    api = service.get_calendar_service()
    if not api:
        raise HTTPException(409, "Connect Calendar in My Apps")
    events = api.events()
    key = args.get("id")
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
            body={"summary": args["name"], "start": {"dateTime": args["start"]}, "end": {"dateTime": args["end"]}},
            fields="id,summary",
        ).execute()
    if action == "calendar_update":
        return events.patch(calendarId="primary", eventId=key, body={"summary": args["name"]}, fields="id,summary").execute()
    return events.delete(calendarId="primary", eventId=key).execute()


def _execute_gmail(service, action: str, args: dict[str, str]):
    api = service.get_gmail_service()
    if not api:
        raise HTTPException(409, "Connect Gmail in My Apps")
    messages, drafts = api.users().messages(), api.users().drafts()
    key = args.get("id")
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
        item = (messages if action == "mail_read" else drafts).get(userId="me", id=key).execute()
        item = item.get("message", item)
        payload = item.get("payload", {})

        def _b64_decode(raw_b64: str) -> bytes:
            return base64.urlsafe_b64decode(raw_b64 + "=" * (-len(raw_b64) % 4))

        def plain(part):
            if part.get("mimeType") == "text/plain" and not part.get("filename"):
                return _b64_decode(part.get("body", {}).get("data", "")).decode(errors="replace")
            return "".join(plain(child) for child in part.get("parts", []))

        def html_fallback(part):
            if part.get("mimeType") == "text/html" and not part.get("filename"):
                return _b64_decode(part.get("body", {}).get("data", "")).decode(errors="replace")
            return "".join(html_fallback(child) for child in part.get("parts", []))

        def collect_cids(part, out):
            mime = part.get("mimeType", "")
            data_b64 = part.get("body", {}).get("data")
            if mime.startswith("image/") and isinstance(data_b64, str) and data_b64:
                for h in part.get("headers", []):
                    if h.get("name", "").lower() == "content-id":
                        cid = h.get("value", "").strip("<> ")
                        if cid:
                            std_b64 = base64.b64encode(_b64_decode(data_b64)).decode()
                            out[cid] = f"data:{mime};base64,{std_b64}"
            for child in part.get("parts", []):
                collect_cids(child, out)

        raw_text = plain(payload)
        raw_html = html_fallback(payload)
        if isinstance(raw_html, str) and "cid:" in raw_html:
            cids: dict[str, str] = {}
            collect_cids(payload, cids)
            for cid, data_uri in cids.items():
                raw_html = raw_html.replace(f"cid:{cid}", data_uri)
        cleaned = (
            clean_email_text(raw_text)
            if isinstance(raw_text, str) and raw_text
            else (html_to_text(raw_html) if isinstance(raw_html, str) and raw_html else "")
        )
        snippet = item.get("snippet")
        fallback_text = clean_email_text(snippet) if isinstance(snippet, str) else snippet
        return {
            "headers": [h for h in payload.get("headers", []) if h["name"] in ("From", "To", "Subject")],
            "text": (cleaned or fallback_text)[:10000],
            "html": raw_html[:100000] if isinstance(raw_html, str) and raw_html.strip() else None,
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
        return drafts.update(userId="me", id=key, body={"message": message}, fields="id").execute()
    if action == "draft_create":
        return drafts.create(userId="me", body={"message": message}, fields="id").execute()
    raise HTTPException(422, "Unsupported action")


def run_tool_action(service, action: str, args: dict[str, str], *, embed_fn, search_fn, memory_upsert_fn):
    try:
        spec = get_tool_spec(action)
        clean_args = validate_strict_schema(spec, check_argument_structure(spec, args))
    except ToolValidationError as exc:
        raise HTTPException(422, str(exc)) from exc
    if action in PERSONAL:
        return _execute_personal(service, action, clean_args, embed_fn=embed_fn, memory_upsert_fn=memory_upsert_fn)
    if action == "memory_search":
        try:
            embedding = embed_fn(clean_args["query"])
        except (RuntimeError, httpx.HTTPError, KeyError, ValueError):
            logger.warning("Embedding unavailable, using keyword memory search")
            embedding = []
        return search_fn(service.user_id, embedding, limit=5, query=clean_args["query"])
    if action.startswith("drive_"):
        return _execute_drive(service, action, clean_args)
    if action.startswith("calendar_"):
        return _execute_calendar(service, action, clean_args)
    if action.startswith("task_"):
        return _execute_tasks(service, action, clean_args)
    return _execute_gmail(service, action, clean_args)
