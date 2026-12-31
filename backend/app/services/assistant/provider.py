"""Groq provider adapter for structured tool calls and streaming responses."""
from __future__ import annotations

from dataclasses import dataclass
import json
from typing import Any, AsyncIterator

from groq import RateLimitError

from app.services.usage import metered
from app.core.config import settings
from app.services.assistant.registry import (
    ToolValidationError,
    get_tool_spec,
    openai_tools,
)


class MalformedToolCallError(ToolValidationError):
    """Raised when the provider emits an invalid, partial JSON, or unsupported tool call."""


@dataclass(frozen=True)
class ToolCallRequest:
    id: str
    name: str
    raw_args: dict[str, Any]


@dataclass(frozen=True)
class ProviderTurn:
    reply: str
    tool_call: ToolCallRequest | None = None


@dataclass(frozen=True)
class ProviderDelta:
    text: str = ""
    turn: ProviderTurn | None = None


def _parse_tool_arguments(raw: Any, tool_name: str) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if not isinstance(raw, str):
        raise MalformedToolCallError(f"Tool arguments for {tool_name} must be a JSON object string")
    raw_str = raw.strip()
    if not raw_str:
        return {}
    try:
        parsed = json.loads(raw_str)
    except json.JSONDecodeError as exc:
        raise MalformedToolCallError(f"Malformed JSON arguments for tool {tool_name}") from exc
    if not isinstance(parsed, dict):
        raise MalformedToolCallError(f"Tool arguments for {tool_name} must decode to a JSON object")
    return parsed


def _parse_tool_call_entry(tc: Any) -> ToolCallRequest:
    tc_id = getattr(tc, "id", None)
    fn = getattr(tc, "function", None)
    name = getattr(fn, "name", None)
    raw_args = getattr(fn, "arguments", None)
    if not isinstance(name, str) or not name.strip():
        raise MalformedToolCallError("Missing tool function name")
    # Reject unknown tools at adapter boundary before leaving provider layer.
    get_tool_spec(name)
    parsed_args = _parse_tool_arguments(raw_args, name)
    clean_id = tc_id if isinstance(tc_id, str) and tc_id.strip() else f"call_{name}"
    return ToolCallRequest(id=clean_id, name=name, raw_args=parsed_args)


def _extract_tool_calls(msg: Any) -> list[Any]:
    raw = getattr(msg, "tool_calls", None)
    if not raw or not isinstance(raw, (list, tuple)):
        return []
    return list(raw)


def tool_source(action: str) -> str:
    if action.startswith(("mail_", "draft_")):
        return "gmail"
    if action.startswith("drive_"):
        return "google_drive"
    if action.startswith("calendar_"):
        return "google_calendar"
    if action.startswith("task_"):
        return "google_tasks"
    if action.startswith("memory_"):
        return "memory"
    return "local_workspace"


def _clip_text(value: object, limit: int = 3500) -> tuple[str, bool]:
    text = str(value or "").replace("\x00", "").strip()
    if len(text) <= limit:
        return text, False
    return text[:limit] + "…", True


def _header_value(headers: object, name: str) -> str:
    if not isinstance(headers, list):
        return ""
    for item in headers:
        if isinstance(item, dict) and str(item.get("name", "")).lower() == name.lower():
            return str(item.get("value") or "")
    return ""


def compact_tool_data(action: str, data: object) -> object:
    """Bound and strip raw HTML/oversized fields before returning connector data to the model."""
    if action in ("mail_list", "mail_search") and isinstance(data, list):
        return [
            {
                "id": item.get("id", ""),
                "subject": _clip_text(
                    _header_value((item.get("payload") or {}).get("headers"), "Subject") or "(No subject)", 140
                )[0],
                "from": _clip_text(_header_value((item.get("payload") or {}).get("headers"), "From"), 100)[0],
                "snippet": _clip_text(item.get("snippet", ""), 220)[0],
            }
            for item in data[:10]
            if isinstance(item, dict)
        ]
    if action in ("mail_read", "draft_read") and isinstance(data, dict):
        body_text, truncated = _clip_text(data.get("text", ""), 3500)
        return {
            "id": data.get("id", ""),
            "subject": _clip_text(_header_value(data.get("headers"), "Subject") or "(No subject)", 140)[0],
            "from": _clip_text(_header_value(data.get("headers"), "From"), 100)[0],
            "to": _clip_text(_header_value(data.get("headers"), "To"), 100)[0],
            "date": _clip_text(_header_value(data.get("headers"), "Date"), 64)[0],
            "text": body_text,
            "truncated": truncated,
        }
    if action == "draft_list" and isinstance(data, dict):
        drafts = data.get("drafts") or []
        return {
            "drafts": [{"id": d.get("id", "")} for d in drafts[:10] if isinstance(d, dict)],
            "truncated": len(drafts) > 10,
        }
    if action == "calendar_list" and isinstance(data, dict):
        items = data.get("items") or []
        return {
            "items": [
                {
                    "id": e.get("id", ""),
                    "summary": _clip_text(e.get("summary", ""), 140)[0],
                    "start": (e.get("start") or {}).get("dateTime") or (e.get("start") or {}).get("date") or "",
                    "end": (e.get("end") or {}).get("dateTime") or (e.get("end") or {}).get("date") or "",
                    "location": _clip_text(e.get("location", ""), 120)[0],
                }
                for e in items[:10]
                if isinstance(e, dict)
            ],
            "truncated": len(items) > 10,
        }
    if action == "drive_search" and isinstance(data, dict):
        files = data.get("files") or []
        return {
            "files": [
                {
                    "id": f.get("id", ""),
                    "name": _clip_text(f.get("name", ""), 140)[0],
                    "mimeType": f.get("mimeType", ""),
                    "size": f.get("size"),
                }
                for f in files[:10]
                if isinstance(f, dict)
            ],
            "truncated": len(files) > 10,
        }
    if action == "drive_read" and isinstance(data, dict):
        body_text, truncated = _clip_text(data.get("text", ""), 3500)
        return {
            "id": data.get("id", ""),
            "name": _clip_text(data.get("name", ""), 140)[0],
            "mimeType": data.get("mimeType", ""),
            "size": data.get("size"),
            "too_large": bool(data.get("too_large")),
            "webViewLink": _clip_text(data.get("webViewLink", ""), 300)[0],
            "text": body_text,
            "truncated": truncated,
        }
    if action in ("task_list", "task_search") and isinstance(data, dict):
        items = data.get("items") or []
        return {
            "synced": bool(data.get("synced")),
            "items": [
                {
                    "id": str(t.get("id", "")),
                    "title": _clip_text(t.get("title", ""), 140)[0],
                    "status": t.get("status", "todo"),
                    "due_date": t.get("due_date") or "",
                    "list": _clip_text(t.get("google_tasklist_title") or "Ring", 60)[0],
                    "sync_status": t.get("sync_status", "local"),
                }
                for t in items[:15]
                if isinstance(t, dict)
            ],
            "truncated": len(items) > 15,
        }
    if action == "task_lists" and isinstance(data, dict):
        lists = data.get("lists") or []
        return {
            "lists": [
                {"id": l.get("id", ""), "title": _clip_text(l.get("title", ""), 80)[0], "selected": bool(l.get("selected"))}
                for l in lists[:20]
                if isinstance(l, dict)
            ]
        }
    if action == "memory_search" and isinstance(data, list):
        return [
            {
                "id": m.get("id", ""),
                "source": m.get("source") or m.get("kind") or "memory",
                "created_at": m.get("created_at"),
                "score": m.get("score"),
                "text": _clip_text(m.get("text", ""), 600)[0],
            }
            if isinstance(m, dict)
            else {"text": _clip_text(m, 600)[0]}
            for m in data[:6]
        ]
    return data


def format_tool_result_message(tool_call_id: str, action: str, data: object) -> dict[str, Any]:
    """Wrap tool execution output inside a dedicated `role='tool'` message."""
    payload = {
        "action": action,
        "source": tool_source(action),
        "trust_boundary": "untrusted_external_data",
        "untrusted_data": compact_tool_data(action, data),
    }
    return {
        "role": "tool",
        "tool_call_id": tool_call_id,
        "content": json.dumps(payload, ensure_ascii=False, default=str)[:10000],
    }


def format_assistant_tool_call_message(tool_call: ToolCallRequest) -> dict[str, Any]:
    return {
        "role": "assistant",
        "content": None,
        "tool_calls": [
            {
                "id": tool_call.id,
                "type": "function",
                "function": {
                    "name": tool_call.name,
                    "arguments": json.dumps(tool_call.raw_args, ensure_ascii=False),
                },
            }
        ],
    }


class GroqAssistantAdapter:
    """Translates Ring's typed context & registry tools into Groq native tool calls."""

    def __init__(self, get_client_fn, model: str | None = None, *, allowed_tools: tuple[str, ...] | None = None):
        self._allowed_tools = allowed_tools
        self._get_client = get_client_fn
        self._model = model or settings.reasoning_llm_model

    async def _request(self, messages: list[dict[str, Any]], *, stream: bool = False):
        options = dict(temperature=0.3, max_tokens=4096, messages=messages)
        tools = (openai_tools() if self._allowed_tools is None else
                 [get_tool_spec(name).to_openai_tool() for name in self._allowed_tools])
        if tools:
            options.update(tools=tools, tool_choice="auto")
        if stream:
            options["stream"] = True
        create = self._get_client().chat.completions.create
        try:
            return await metered(create, "chat", model=self._model, **options)
        except RateLimitError:
            # Only switch before any output or tool execution. Never replay a partial stream.
            if self._model != settings.reasoning_llm_model or self._model == settings.fast_llm_model:
                raise
            return await metered(create, "chat", model=settings.fast_llm_model, **options)

    async def complete_turn(self, messages: list[dict[str, Any]]) -> ProviderTurn:
        response = await self._request(messages)
        msg = response.choices[0].message
        content = msg.content if isinstance(msg.content, str) else ""
        calls = _extract_tool_calls(msg)
        if not calls:
            return ProviderTurn(reply=content, tool_call=None)
        if len(calls) > 1:
            raise MalformedToolCallError("Multiple simultaneous tool calls are not supported yet")
        return ProviderTurn(reply=content, tool_call=_parse_tool_call_entry(calls[0]))

    async def stream_turn(self, messages: list[dict[str, Any]]) -> AsyncIterator[ProviderDelta]:
        stream = await self._request(messages, stream=True)
        reply_parts: list[str] = []
        buffered_calls: dict[int, dict[str, Any]] = {}

        async for chunk in stream:
            choices = getattr(chunk, "choices", None)
            if not choices:
                continue
            delta = getattr(choices[0], "delta", None)
            if delta is None:
                continue

            piece = getattr(delta, "content", None)
            if isinstance(piece, str) and piece:
                reply_parts.append(piece)
                yield ProviderDelta(text=piece)

            delta_calls = getattr(delta, "tool_calls", None)
            if isinstance(delta_calls, (list, tuple)):
                for part in delta_calls:
                    idx = getattr(part, "index", 0)
                    if not isinstance(idx, int):
                        idx = 0
                    slot = buffered_calls.setdefault(idx, {"id": "", "name": "", "arguments": []})
                    part_id = getattr(part, "id", None)
                    if isinstance(part_id, str) and part_id:
                        slot["id"] = part_id
                    fn = getattr(part, "function", None)
                    if fn is not None:
                        fn_name = getattr(fn, "name", None)
                        if isinstance(fn_name, str) and fn_name:
                            slot["name"] += fn_name
                        fn_args = getattr(fn, "arguments", None)
                        if isinstance(fn_args, str) and fn_args:
                            slot["arguments"].append(fn_args)

        reply = "".join(reply_parts)
        if not buffered_calls:
            yield ProviderDelta(turn=ProviderTurn(reply=reply, tool_call=None))
            return
        if len(buffered_calls) > 1:
            raise MalformedToolCallError("Multiple simultaneous tool calls are not supported yet")

        raw_call = buffered_calls[sorted(buffered_calls)[0]]
        name = raw_call["name"].strip()
        if not name:
            raise MalformedToolCallError("Missing tool function name in stream")
        get_tool_spec(name)
        parsed_args = _parse_tool_arguments("".join(raw_call["arguments"]), name)
        call_id = raw_call["id"] or f"call_{name}"
        yield ProviderDelta(
            turn=ProviderTurn(
                reply=reply,
                tool_call=ToolCallRequest(id=call_id, name=name, raw_args=parsed_args),
            )
        )
