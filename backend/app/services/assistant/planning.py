"""Request/response schemas, reference resolution, and policy validation rules."""
from __future__ import annotations

from datetime import date, datetime, timezone
from uuid import UUID
import re
from typing import Any

from pydantic import BaseModel, Field

from app.services import references
from app.services.assistant.registry import (
    FIELDS,
    READ_ACTIONS,
    TOOL_REGISTRY,
    ToolValidationError,
    WRITE_ACTIONS,
    check_argument_structure,
    get_tool_spec,
    validate_strict_schema,
)

PERSONAL = {
    "task_create": (
        r"(?:(?:add|make|create|save|set|put|track|log)\b.*\b(?:tasks?|to[ -]?dos?)\b"
        r"|(?:turn|convert|make)\b.*\binto a (?:task|to[ -]?do)\b"
        r"|(?:tasks?|to[ -]?dos?)\s*(?:to|for|:)\b"
        r"|need to (?:remember to )?(?:do|finish|complete|handle)\b"
        r"|add\b.*\bto my (?:(?:task|to[ -]?do) )?list\b)"
    ),
    "reminder_create": (
        r"(?:remind me|remember me to\b"
        r"|(?:add|make|create|set|schedule)\b.*\breminders?\b"
        r"|reminders?\s*(?:to|for|:)\b"
        r"|(?:ping|alert|notify) me\b"
        r"|don'?t let me forget\b)"
    ),
    "memory_save": (
        r"(?:remember (?!me to\b|when|what|who|where|how|if|why)"
        r"|(?:save|store|add|put|pin|keep)\b.*\b(?:memory|memories|graph|profile)\b"
        r"|keep in mind\b|note that down\b)"
    ),
}


class Turn(BaseModel):
    conversation_id: UUID | None = None
    message: str = Field(min_length=1, max_length=4000)
    history: list[str] = Field(default_factory=list, max_length=64)
    zone: str = Field(default="UTC", max_length=64)


class Plan(BaseModel):
    reply: str = Field(default="", max_length=16000)
    target: str | None = None
    action: str = ""
    args: dict[str, Any] = Field(default_factory=dict)


class VoiceTool(Plan):
    reply: str = ""
    transcript: str = Field(max_length=12000)


def normalize_spoken_emails(text: str) -> str:
    """Convert dictated email phrasing ('test at example dot com') to standard email form."""
    normalized = re.sub(r"(?<=\w)\s+dot\s+(?=\w)", ".", text, flags=re.I)
    return re.sub(r"(?<=[\w.+-])\s+at\s+(?=[\w.-]+\.[a-z]{2,})", "@", normalized, flags=re.I)


def is_reference_click(message: str) -> bool:
    return bool(re.fullmatch(r"Read (email|Drive file|draft) reference: [\w-]{1,256}", message.strip()))


def claims_completion(reply: str) -> bool:
    return bool(
        re.search(
            r"\b(?:done|completed|i(?:'ve| have) (?:saved|added|created|sent|deleted|set|updated|scheduled)|"
            r"saved to (?:your )?memory|added to (?:your )?(?:tasks|reminders)|reminder is set)\b",
            reply,
            re.I,
        )
    )


def keep_question_or(reply: str, fallback: str) -> str:
    text = (reply or "").strip()
    if text.endswith("?") and not claims_completion(text):
        return text
    return fallback


def casual_reply(plan: Plan) -> str:
    text = (plan.reply or "").strip()
    if text and not claims_completion(text):
        return text
    return "Got it — noted."


def matches_personal_request(action: str, history: list[str]) -> bool:
    if action not in PERSONAL:
        return False
    prefix = r"^(?:hey ring[, ]+|ring[, ]+)?(?:(?:can|could|would|will) you )?(?:please )?"
    pattern = prefix + PERSONAL[action]
    latest_user = next(
        (line.removeprefix("You: ").strip() for line in reversed(history) if not line.startswith(("Tool [", "Ring:"))),
        "",
    )
    if re.match(pattern, latest_user, re.I):
        return True
    any_personal = prefix + "(?:" + "|".join(PERSONAL.values()) + ")"
    idx = len(history) - 2
    steps_back = 0
    while idx >= 1 and steps_back < 6:
        assistant_turn = history[idx]
        prev_user = history[idx - 1]
        if not assistant_turn.startswith("Ring:") or prev_user.startswith(("Ring:", "Tool [")):
            break
        clean_prev = prev_user.removeprefix("You: ").strip()
        if re.match(pattern, clean_prev, re.I):
            return True
        if re.match(any_personal, clean_prev, re.I) and re.search(
            r"\b(?:yes|yeah|yep|sure|do it|go ahead|ok|okay|please|confirm)\b", latest_user, re.I
        ):
            return True
        idx -= 2
        steps_back += 1
    return False


def validate_plan(plan: Plan, history: list[str], user_email: str = "") -> str | None:
    plan.target = None
    spec = get_tool_spec(plan.action)
    args = check_argument_structure(spec, plan.args)
    plan.args = args

    if spec.requires_explicit_personal_intent:
        if not matches_personal_request(spec.name, history):
            return casual_reply(plan)
        if spec.name == "reminder_create":
            try:
                when = datetime.fromisoformat(args.get("remind_at", "").replace("Z", "+00:00"))
                if not when.tzinfo or when <= datetime.now(timezone.utc):
                    raise ValueError
            except ValueError:
                return keep_question_or(plan.reply, "When should I set that reminder for?")

    if "id" in spec.field_names:
        key = references.resolve(spec.name, history, args.get("id", ""))
        if not key:
            return keep_question_or(plan.reply, references.question(spec.name))
        args["id"] = key
        plan.target = references.target_label(spec.name, key, history)

    for key in spec.field_names:
        if key in spec.allow_empty_fields:
            continue
        if not args.get(key, "").strip():
            fallback = {
                "to": "What email address should I send this to?",
                "subject": "What subject should I use?",
                "body": "What would you like the message to say?",
                "start": "When should the event start?",
                "end": "When should it end?",
            }.get(key, f"What should I use for {key}?")
            return keep_question_or(plan.reply, fallback)

    user_lines = [line for line in history if not line.startswith("Ring:") and not line.startswith("Tool [")]
    if user_email:
        user_lines.append(user_email)
    if "to" in args:
        pattern = r"(?<![\w@.+-])" + re.escape(args["to"]) + r"(?![\w@+-]|\.\w)"
        if not any(
            re.search(pattern, text, re.I) or re.search(pattern, normalize_spoken_emails(text), re.I)
            for text in user_lines
        ):
            return keep_question_or(plan.reply, "What email address should I send this to?")
    if "id" in args and not re.fullmatch(r"[A-Za-z0-9_-]{1,256}", args["id"]):
        raise ToolValidationError("Invalid target identifier")
    if "to" in args and not re.fullmatch(r"[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+", args["to"]):
        return keep_question_or(plan.reply, "Could you share a valid email address for the recipient?")
    if "due_date" in args and args["due_date"].strip():
        raw_due = args["due_date"].strip()
        if raw_due.lower() != "clear":
            try:
                args["due_date"] = date.fromisoformat(raw_due[:10]).isoformat()
            except ValueError:
                return keep_question_or(plan.reply, "What due date should I set (YYYY-MM-DD)?")
        else:
            args["due_date"] = "clear"
    if "priority" in args and args["priority"].strip():
        prio = args["priority"].strip().lower()
        if prio not in {"low", "medium", "high"}:
            return keep_question_or(plan.reply, "Should the priority be low, medium, or high?")
        args["priority"] = prio
    if "status" in args and args["status"].strip() and spec.name == "task_update":
        st = args["status"].strip().lower().replace(" ", "_")
        if st in {"to_do", "needsaction"}:
            st = "todo"
        elif st == "completed":
            st = "done"
        if st not in {"todo", "in_progress", "done"}:
            return keep_question_or(plan.reply, "Should the status be To do, In progress, or Done?")
        args["status"] = st
    if "start" in args:
        start, end = [datetime.fromisoformat(args[key].replace("Z", "+00:00")) for key in ("start", "end")]
        if not start.tzinfo or not end.tzinfo or end <= start:
            return keep_question_or(plan.reply, "When should the event start and end, including the time zone?")

    plan.args = validate_strict_schema(spec, args)
    return None


def turn_history(body: Turn) -> list[str]:
    history, remaining = [], 32000
    for line in reversed(body.history):
        line = line[:6000]
        if len(line) <= remaining:
            history.append(line)
            remaining -= len(line)
    return history[::-1] + [body.message]


def should_continue_after_read(
    message: str, action: str, step: int, max_steps: int, result: object = None
) -> bool:
    if step >= max_steps - 1:
        return False
    if action == "memory_search":
        return True
    if action in ("mail_list", "mail_search", "draft_list", "drive_search", "calendar_list", "task_list", "task_search", "task_lists", "task_sync"):
        return bool(
            re.search(
                r"\b(?:and|then|summarize|summary|bullet|bullets|explain|read|open|show|delete|trash|remove|rename|update|change|move|send|draft|what|complete|completed|finish|finished|done|reopen|mark|schedule|today|focus)\b",
                message,
                re.I,
            )
        )
    if action in ("mail_read", "draft_read", "drive_read"):
        if isinstance(result, dict) and result.get("too_large"):
            return True
        return bool(
            re.search(
                r"\b(?:why|summarize|summary|bullet|bullets|explain|what does|what did|compare|reply|forward|answer|extract)\b",
                message,
                re.I,
            )
        )
    return False


def needs_memory_fallback(message: str, reply: str, steps: list[dict]) -> bool:
    if any(step.get("action") == "memory_search" for step in steps):
        return False
    recall_question = bool(
        re.search(
            r"\b(?:what did i|where did i|where is (?:my|the)|did i|have i|do you remember|what is (?:my|the)|what was (?:my|the)|who is)\b",
            message,
            re.I,
        )
    )
    missing_claim = bool(
        re.search(
            r"\b(?:don't have (?:a record|that information|any record)|no record|don't recall|haven't saved|not sure what)\b",
            reply,
            re.I,
        )
    )
    return recall_question or missing_claim


def attach_results(payload: dict, steps: list[dict]) -> dict:
    if not steps:
        return payload
    last = steps[-1]
    out = dict(payload)
    out.setdefault("action", last["action"])
    out.setdefault("result", last["result"])
    if len(steps) > 1 or "pending" in out:
        out["results"] = steps
    return out
