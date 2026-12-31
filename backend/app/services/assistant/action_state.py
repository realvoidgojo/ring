"""Durable multi-turn action state, capability discovery, suggestions, and verified receipts."""
from __future__ import annotations

from datetime import datetime, timezone
import re
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from googleapiclient.errors import HttpError as GoogleHttpError
from psycopg.types.json import Jsonb

from app.core.config import settings
from app.services.assistant.planning import normalize_spoken_emails
from app.services.assistant.registry import (
    ToolValidationError,
    check_argument_structure,
    get_tool_spec,
    validate_strict_schema,
)
from app.services.db import DatabaseService as DB

EMAIL_RE = re.compile(r"[^\s,;<>@\"']+@[^\s,;<>@\"']+\.[^\s,;<>@\"']+")
ACTIVE_STATUSES = ("drafting", "awaiting_fields", "awaiting_confirmation", "failed")

ACTION_TITLES: dict[str, str] = {
    "mail_send": "Email sent",
    "draft_create": "Gmail draft saved",
    "draft_update": "Gmail draft updated",
    "draft_delete": "Gmail draft deleted",
    "mail_trash": "Email moved to trash",
    "calendar_create": "Calendar event created",
    "calendar_update": "Calendar event updated",
    "calendar_delete": "Calendar event deleted",
    "drive_create": "Drive file created",
    "drive_rename": "Drive file renamed",
    "drive_trash": "Drive file moved to trash",
    "task_create": "Task added",
    "task_update": "Task updated",
    "task_complete": "Task completed",
    "task_reopen": "Task reopened",
    "task_delete": "Task deleted",
    "task_move": "Task moved",
    "reminder_create": "Reminder set",
    "memory_save": "Saved to memory",
}

CAPABILITY_CATALOG: tuple[dict[str, str], ...] = (
    {"action": "mail_send", "label": "Send email", "category": "mail", "prompt": "Send an email to "},
    {"action": "draft_create", "label": "Save draft", "category": "mail", "prompt": "Create a Gmail draft to "},
    {"action": "calendar_create", "label": "Create event", "category": "calendar", "prompt": "Schedule a calendar event for "},
    {"action": "task_create", "label": "Add task", "category": "personal", "prompt": "Add a task to "},
    {"action": "reminder_create", "label": "Set reminder", "category": "personal", "prompt": "Remind me to "},
    {"action": "memory_save", "label": "Save note", "category": "personal", "prompt": "Remember that "},
)


def get_user_capabilities(user_id: UUID) -> dict[str, Any]:
    row: dict[str, Any] = {}
    if settings.database_url:
        try:
            rows = DB.query(
                "SELECT enabled_calendar, enabled_drive, enabled_mail, enabled_tasks, refresh_token "
                "FROM google_tokens WHERE user_id = %s",
                (user_id,),
            )
            row = rows[0] if rows else {}
        except Exception:
            row = {}
    google_connected = bool(row and row.get("refresh_token"))
    integrations = {
        "mail": bool(row.get("enabled_mail")),
        "calendar": bool(row.get("enabled_calendar")),
        "drive": bool(row.get("enabled_drive")),
        "tasks": bool(row.get("enabled_tasks")),
    }
    actions = []
    for item in CAPABILITY_CATALOG:
        cat = item["category"]
        available = True if cat == "personal" else integrations.get(cat, False)
        actions.append({**item, "available": available})
    return {
        "google_connected": google_connected,
        "integrations": integrations,
        "actions": actions,
    }


def extract_verified_emails(user_turns: list[str]) -> list[str]:
    found: list[str] = []
    seen: set[str] = set()
    for text in user_turns:
        if text.startswith(("Ring:", "Tool [")):
            continue
        clean = text.removeprefix("You: ")
        for candidate_src in (clean, normalize_spoken_emails(clean)):
            for match in EMAIL_RE.findall(candidate_src):
                cleaned = match.rstrip(".,;:!?)")
                low = cleaned.lower()
                if low not in seen and "@" in cleaned:
                    seen.add(low)
                    found.append(cleaned)
    return found


def missing_fields_for_action(action: str, args: dict[str, str]) -> list[str]:
    spec = get_tool_spec(action)
    missing = []
    for key in spec.field_names:
        if key in spec.allow_empty_fields:
            continue
        val = (args.get(key) or "").strip()
        if not val:
            missing.append(key)
        elif key == "to" and not EMAIL_RE.fullmatch(val):
            missing.append("to")
    return missing


def build_execution_receipt(action: str, args: dict[str, Any], result: Any) -> dict[str, Any]:
    res = result if isinstance(result, dict) else {}
    provider_id = res.get("id") or res.get("event_id")
    link = res.get("htmlLink") or res.get("html_link") or res.get("webViewLink")
    details: dict[str, str] = {}
    summary = ""

    if action in ("mail_send", "draft_create", "draft_update"):
        if args.get("to"):
            details["to"] = str(args["to"])
        if args.get("subject"):
            details["subject"] = str(args["subject"])
        summary = f"To {details.get('to', '')}" + (
            f" — {details['subject']}" if details.get("subject") else ""
        )
    elif action in ("calendar_create", "calendar_update"):
        title = res.get("summary") or args.get("name") or ""
        if title:
            details["event"] = str(title)
        if args.get("start"):
            details["start"] = str(args["start"])
        summary = str(title)
    elif action in ("drive_create", "drive_rename"):
        name = res.get("name") or args.get("name") or ""
        if name:
            details["file"] = str(name)
        summary = str(name)
    elif action in ("task_create", "task_update", "task_complete", "task_reopen", "task_move", "reminder_create"):
        title = res.get("title") or args.get("title") or ""
        if title:
            details["title"] = str(title)
        if res.get("due_date") or args.get("due_date"):
            details["due"] = str(res.get("due_date") or args.get("due_date"))
        if res.get("google_tasklist_title") or args.get("list_name"):
            details["list"] = str(res.get("google_tasklist_title") or args.get("list_name"))
        if args.get("remind_at"):
            details["when"] = str(args["remind_at"])
        summary = str(title or res.get("id") or "")
    elif action == "memory_save":
        if args.get("text"):
            details["note"] = str(args["text"])[:180]
        summary = details.get("note", "")
    else:
        summary = str(res.get("summary") or res.get("name") or args.get("id") or "")

    return {
        "action": action,
        "status": "succeeded",
        "title": ACTION_TITLES.get(action, action.replace("_", " ").capitalize()),
        "summary": summary.strip(),
        "provider_id": str(provider_id) if provider_id else None,
        "link": str(link) if isinstance(link, str) and link.startswith("https://") else None,
        "details": details,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


def extract_email_draft_fields(reply: str, user_turns: list[str]) -> dict[str, str] | None:
    """Detect an email draft rendered in prose and extract verified fields."""
    if not reply or len(reply) < 20:
        return None
    subj_match = re.search(r"(?im)^(?:\*\*)?Subject:(?:\*\*)?\s*(.+)$", reply)
    to_match = re.search(r"(?im)^(?:\*\*)?To:(?:\*\*)?\s*(.+)$", reply)
    greeting_match = re.search(r"(?im)^(?:Hi|Hello|Dear)\b[^\n]*$", reply)
    signoff_match = re.search(r"(?im)^(?:Best regards|Best|Thanks|Sincerely|Regards|Warm regards),?\s*$", reply)
    if not (subj_match or (greeting_match and signoff_match)):
        return None

    verified_emails = extract_verified_emails(user_turns)
    to_addr = ""
    if to_match:
        for candidate in EMAIL_RE.findall(to_match.group(1)):
            if candidate.lower() in {e.lower() for e in verified_emails}:
                to_addr = candidate
                break
    if not to_addr and verified_emails:
        to_addr = verified_emails[-1]

    subject = ""
    if subj_match:
        subject = re.sub(r"\*\*|`", "", subj_match.group(1)).strip()[:200]
    if not subject:
        subject = "Follow-up"

    lines = reply.splitlines()
    body_lines: list[str] = []
    started_body = False
    for line in lines:
        stripped = line.strip()
        clean_header = re.sub(r"\*\*", "", stripped)
        if re.match(r"^(?:Subject|To|From|Cc|Bcc):\s*", clean_header, re.I):
            started_body = True
            continue
        if not started_body and greeting_match and re.match(r"^(?:Hi|Hello|Dear)\b", stripped, re.I):
            started_body = True
        if started_body:
            body_lines.append(line)

    body = "\n".join(body_lines).strip() if body_lines else reply.strip()
    # Strip trailing citation markers from email body payload; citations stay in metadata.
    body = re.sub(r"\s*\[\d+\]", "", body)
    body = re.sub(r"[ \t]+([.,!?])", r"\1", body).strip()
    if not body:
        return None
    return {"to": to_addr, "subject": subject, "body": body[:8000]}


def extract_suggested_actions(
    reply: str,
    user_message: str,
    citations: list[dict[str, Any]] | None,
    capabilities: dict[str, Any],
    user_turns: list[str],
) -> list[dict[str, Any]]:
    """Build contextual, capability-aware next steps beneath an assistant response."""
    if not reply or len(reply.strip()) < 15:
        return []
    integrations = capabilities.get("integrations", {})
    suggestions: list[dict[str, Any]] = []
    safe_citations = citations or []

    email_draft = extract_email_draft_fields(reply, user_turns)
    if email_draft:
        missing = [f for f in ("to", "subject", "body") if not email_draft.get(f)]
        if integrations.get("mail"):
            suggestions.append(
                {
                    "id": "suggest_mail_send",
                    "label": "Send email",
                    "action": "mail_send",
                    "args": email_draft,
                    "missing_fields": missing,
                    "citations": safe_citations,
                }
            )
            suggestions.append(
                {
                    "id": "suggest_draft_create",
                    "label": "Save Gmail draft",
                    "action": "draft_create",
                    "args": email_draft,
                    "missing_fields": missing,
                    "citations": safe_citations,
                }
            )
        suggestions.append(
            {
                "id": "suggest_copy_email",
                "label": "Copy",
                "action": "copy",
                "text": email_draft["body"],
            }
        )
        return suggestions

    # Task / action-item suggestion when reply lays out concrete steps/checklist
    has_list = bool(re.search(r"(?m)^(?:[-*•]|\d+[.)])\s+.+", reply))
    asks_plan_or_task = bool(
        re.search(r"\b(?:need to|should|todo|to-do|task|step|chapter|focus|complete|roadmap)\b", reply + " " + user_message, re.I)
    )
    if has_list and asks_plan_or_task and not re.search(r"\bI couldn’t find\b", reply):
        first_line = re.sub(r"[#*_`]|\[(\d+)\]", "", reply.splitlines()[0]).strip()[:100]
        if first_line:
            suggestions.append(
                {
                    "id": "suggest_task_create",
                    "label": "Add task",
                    "action": "task_create",
                    "args": {"title": first_line},
                    "missing_fields": [],
                    "citations": safe_citations,
                }
            )
        if integrations.get("mail"):
            verified = extract_verified_emails(user_turns)
            suggestions.append(
                {
                    "id": "suggest_send_summary",
                    "label": "Email this",
                    "action": "mail_send",
                    "args": {
                        "to": verified[-1] if verified else "",
                        "subject": first_line[:80] or "Summary from Ring",
                        "body": re.sub(r"\s*\[\d+\]", "", reply).strip()[:4000],
                    },
                    "missing_fields": [] if verified else ["to"],
                    "citations": safe_citations,
                }
            )
        suggestions.append(
            {
                "id": "suggest_copy_reply",
                "label": "Copy",
                "action": "copy",
                "text": re.sub(r"\s*\[\d+\]", "", reply).strip(),
            }
        )
    return suggestions


def get_active_action(user_id: UUID, conversation_id: UUID) -> dict[str, Any] | None:
    if not settings.database_url:
        return None
    try:
        rows = DB.query(
            """
            SELECT * FROM conversation_actions
            WHERE user_id = %s AND conversation_id = %s
              AND status = ANY(%s)
            ORDER BY updated_at DESC LIMIT 1
            """,
            (user_id, conversation_id, list(ACTIVE_STATUSES)),
        )
        return rows[0] if rows else None
    except Exception:
        return None


def get_action_record(user_id: UUID, action_id: UUID) -> dict[str, Any]:
    rows = DB.query(
        "SELECT * FROM conversation_actions WHERE id = %s AND user_id = %s",
        (action_id, user_id),
    )
    if not rows:
        raise HTTPException(404, "Action not found")
    return rows[0]


def supersede_active_actions(user_id: UUID, conversation_id: UUID) -> None:
    if not settings.database_url:
        return
    try:
        DB.execute(
            """
            UPDATE conversation_actions
            SET status = 'cancelled', updated_at = now()
            WHERE user_id = %s AND conversation_id = %s
              AND status = ANY(%s)
            """,
            (user_id, conversation_id, list(ACTIVE_STATUSES)),
        )
    except Exception:
        return


def save_action_state(
    user_id: UUID,
    conversation_id: UUID,
    *,
    action: str,
    status: str,
    args: dict[str, Any],
    missing_fields: list[str] | None = None,
    citations: list[dict[str, Any]] | None = None,
    target: str | None = None,
    action_id: UUID | None = None,
) -> dict[str, Any] | None:
    clean_missing = missing_fields if missing_fields is not None else missing_fields_for_action(action, {k: str(v) for k, v in args.items()})
    clean_citations = citations or []
    if not settings.database_url:
        return None

    if action_id:
        rows = DB.query(
            """
            UPDATE conversation_actions
            SET action = %s, status = %s, args = %s, missing_fields = %s,
                citations = %s, target = %s, error = NULL, updated_at = now()
            WHERE id = %s AND user_id = %s AND conversation_id = %s
              AND status != 'succeeded'
            RETURNING *
            """,
            (
                action,
                status,
                Jsonb(args),
                clean_missing,
                Jsonb(clean_citations),
                target,
                action_id,
                user_id,
                conversation_id,
            ),
        )
        if rows:
            return rows[0]

    supersede_active_actions(user_id, conversation_id)
    rows = DB.query(
        """
        INSERT INTO conversation_actions(
            user_id, conversation_id, action, status, args, missing_fields, citations, target
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING *
        """,
        (
            user_id,
            conversation_id,
            action,
            status,
            Jsonb(args),
            clean_missing,
            Jsonb(clean_citations),
            target,
        ),
    )
    return rows[0]


def update_action_args(
    user_id: UUID,
    action_id: UUID,
    new_args: dict[str, Any],
) -> dict[str, Any]:
    record = get_action_record(user_id, action_id)
    if record["status"] in ("succeeded", "cancelled"):
        raise HTTPException(409, "This action is already finished.")
    spec = get_tool_spec(record["action"])
    merged = {**(record.get("args") or {}), **{k: str(v) for k, v in new_args.items() if k in spec.field_names}}
    checked = check_argument_structure(spec, merged)
    missing = missing_fields_for_action(record["action"], checked)
    next_status = "awaiting_fields" if missing else "awaiting_confirmation"
    rows = DB.query(
        """
        UPDATE conversation_actions
        SET args = %s, missing_fields = %s, status = %s, error = NULL, updated_at = now()
        WHERE id = %s AND user_id = %s
        RETURNING *
        """,
        (Jsonb(checked), missing, next_status, action_id, user_id),
    )
    return rows[0]


def confirm_action_record(
    user_id: UUID,
    action_id: UUID,
    edited_args: dict[str, Any] | None,
    execute_fn,
) -> dict[str, Any]:
    record = get_action_record(user_id, action_id)
    if record["status"] == "succeeded" and record.get("provider_result"):
        return {
            "action_id": str(record["id"]),
            "action": record["action"],
            "result": record["provider_result"],
            "receipt": build_execution_receipt(record["action"], record["args"], record["provider_result"]),
            "reply": record["provider_result"].get("reply") or "Done.",
            "citations": record.get("citations") or [],
        }
    if record["status"] == "cancelled":
        raise HTTPException(400, "This action was cancelled.")

    merged_args = dict(record.get("args") or {})
    if edited_args:
        spec = get_tool_spec(record["action"])
        for k, v in edited_args.items():
            if k in spec.field_names and isinstance(v, str):
                merged_args[k] = v

    spec = get_tool_spec(record["action"])
    try:
        clean_args = validate_strict_schema(spec, check_argument_structure(spec, merged_args))
    except ToolValidationError as exc:
        raise HTTPException(422, str(exc)) from exc

    if "to" in clean_args and not EMAIL_RE.fullmatch(clean_args["to"].strip()):
        raise HTTPException(422, "Enter a valid recipient email address.")

    claimed = DB.query(
        """
        UPDATE conversation_actions
        SET status = 'executing', args = %s, missing_fields = '{}', error = NULL, updated_at = now()
        WHERE id = %s AND user_id = %s AND status IN ('drafting', 'awaiting_fields', 'awaiting_confirmation', 'failed')
        RETURNING *
        """,
        (Jsonb(clean_args), action_id, user_id),
    )
    if not claimed:
        latest = get_action_record(user_id, action_id)
        if latest["status"] == "succeeded" and latest.get("provider_result"):
            return {
                "action_id": str(latest["id"]),
                "action": latest["action"],
                "result": latest["provider_result"],
                "receipt": build_execution_receipt(latest["action"], latest["args"], latest["provider_result"]),
                "reply": "Done.",
                "citations": latest.get("citations") or [],
            }
        raise HTTPException(409, "Action is currently running. Please wait.")

    try:
        result = execute_fn(record["action"], clean_args)
    except HTTPException as exc:
        DB.execute(
            "UPDATE conversation_actions SET status = 'failed', error = %s, updated_at = now() WHERE id = %s",
            (str(exc.detail), action_id),
        )
        raise
    except GoogleHttpError as exc:
        status = getattr(getattr(exc, "resp", None), "status", None)
        msg = (
            "Google denied access. Check Apps before retrying."
            if status in (401, 403)
            else "Could not complete the Google request. Retry shortly."
        )
        DB.execute(
            "UPDATE conversation_actions SET status = 'failed', error = %s, updated_at = now() WHERE id = %s",
            (msg, action_id),
        )
        raise HTTPException(502, msg) from None
    except Exception:
        msg = "The provider could not confirm the result. Check Apps before retrying."
        DB.execute(
            "UPDATE conversation_actions SET status = 'failed', error = %s, updated_at = now() WHERE id = %s",
            (msg, action_id),
        )
        raise HTTPException(502, msg) from None

    receipt = build_execution_receipt(record["action"], clean_args, result)
    DB.execute(
        """
        UPDATE conversation_actions
        SET status = 'succeeded', provider_result = %s, error = NULL, updated_at = now()
        WHERE id = %s
        """,
        (Jsonb(result if isinstance(result, dict) else {"value": result}), action_id),
    )
    return {
        "action_id": str(action_id),
        "action": record["action"],
        "result": result,
        "receipt": receipt,
        "citations": record.get("citations") or [],
    }


def cancel_action_record(user_id: UUID, action_id: UUID) -> dict[str, Any]:
    rows = DB.query(
        """
        UPDATE conversation_actions
        SET status = 'cancelled', updated_at = now()
        WHERE id = %s AND user_id = %s AND status != 'succeeded'
        RETURNING id
        """,
        (action_id, user_id),
    )
    if not rows:
        record = get_action_record(user_id, action_id)
        if record["status"] == "succeeded":
            raise HTTPException(409, "Action already completed.")
    return {"ok": True}
