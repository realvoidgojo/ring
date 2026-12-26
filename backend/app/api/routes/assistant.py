"""Assistant HTTP routes delegating planning, prompting, and provider execution."""
from __future__ import annotations

import json
import logging
import re
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from googleapiclient.errors import HttpError as GoogleHttpError
from groq import APIError as GroqAPIError
from pydantic import ValidationError

from app.api.deps import get_current_user_id
from app.core.config import settings
from app.services import references
from app.services.assistant.planning import (
    FIELDS,
    PERSONAL,
    READ_ACTIONS,
    Plan,
    Turn,
    VoiceTool,
    attach_results,
    casual_reply,
    claims_completion,
    is_reference_click,
    matches_personal_request,
    needs_memory_fallback,
    should_continue_after_read,
    turn_history,
    validate_plan,
)
from app.services.assistant.prompting import (
    assistant_system_prompt,
    build_model_context,
    extract_reply_delta,
    load_user_profile,
    plain_markdown_reply,
)
from app.services.assistant.tools_google import (
    DONE_REPLIES,
    clean_email_text as _clean_email_text,  # noqa: F401
    run_tool_action,
    server_tool_context,
)
from app.services.db import DatabaseService as DB  # noqa: F401
from app.services.embeddings import embed_text
from app.services.google_service import GoogleService
from app.services.llm_service import _get_client
from app.services.pending import consume, reserve
from app.services.vector_store import get_user_profile, search_user_context, upsert_memory_node

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/assistant")
MAX_READ_STEPS = 4


def execute(service, action, args):
    return run_tool_action(
        service,
        action,
        args,
        embed_fn=embed_text,
        search_fn=search_user_context,
        memory_upsert_fn=upsert_memory_node,
    )


def propose(user_id: UUID, plan: Plan):
    op = {"action": plan.action, "args": plan.args}
    reply = (plan.reply or "").strip()
    if not reply or claims_completion(reply):
        reply = f"I've prepared this {plan.action.replace('_', ' ')} — take a look below and confirm when ready."
    return {
        "reply": reply,
        "pending": reserve(user_id, "action", op),
        **({"target": plan.target} if plan.target else {}),
        **op,
    }


def run_or_propose(user_id: UUID, plan: Plan) -> dict:
    if plan.action in READ_ACTIONS:
        try:
            result = execute(GoogleService(user_id), plan.action, plan.args)
        except HTTPException as exc:
            if exc.status_code in (404, 409, 413):
                return {"reply": str(exc.detail)}
            raise
        except GoogleHttpError as exc:
            status = getattr(getattr(exc, "resp", None), "status", None)
            if status == 404:
                return {"reply": "That item isn’t available anymore — it may have been moved or deleted."}
            if status == 403:
                return {"reply": "Google denied access to that item. Try reconnecting in Apps."}
            logger.exception("Google API error for %s", plan.action)
            raise HTTPException(502, "Could not load results. Check Apps before retrying.")
        except Exception:
            logger.exception("Read action %s failed", plan.action)
            raise HTTPException(502, "Could not load results. Check Apps before retrying.")
        if plan.action == "memory_search":
            plan.reply = (
                "Here’s what I found from our earlier chats: " + result[0]["text"][:300]
                if result
                else "I checked your earlier conversations and didn’t find anything matching that."
            )
        if plan.action.endswith("_read") and isinstance(result, dict):
            result = dict(result, id=plan.args["id"])
        default_reply = f"Here are the {plan.action.replace('_', ' ')} results."
        return {"reply": plan.reply.strip() or default_reply, "action": plan.action, "result": result}
    return propose(user_id, plan)


def direct_read(history: list[str], user_id: UUID):
    action = references.quick_read(history)
    if action:
        plan = Plan(action=action, args={}, reply="Opened that for you.")
        question = validate_plan(plan, history)
        return {"reply": question} if question else run_or_propose(user_id, plan)


async def model_context(user_id, zone: str, history: list[str], profile: dict | None = None) -> str:
    return await build_model_context(user_id, zone, history, get_user_profile, profile)


@router.post("/turn")
async def turn(body: Turn, user_id: UUID = Depends(get_current_user_id)):
    if not settings.groq_api_key:
        raise HTTPException(503, "Set GROQ_API_KEY to enable assistant conversations")
    prompt = assistant_system_prompt("{reply:string, action:string, args:object}")
    history = turn_history(body)
    if is_reference_click(body.message):
        if result := direct_read(history, user_id):
            return result

    profile = await load_user_profile(user_id, get_user_profile)
    user_email = str(profile.get("email") or "")
    steps: list[dict] = []
    seen_calls: set[tuple[str, str]] = set()
    try:
        for step in range(MAX_READ_STEPS):
            response = await _get_client().chat.completions.create(
                model=settings.reasoning_llm_model,
                temperature=0.3,
                max_tokens=4096,
                response_format={"type": "json_object"},
                messages=[
                    {"role": "system", "content": prompt},
                    {"role": "user", "content": await model_context(user_id, body.zone, history, profile)},
                ],
            )
            plan = Plan.model_validate_json(response.choices[0].message.content)
            if not plan.action:
                if needs_memory_fallback(body.message, plan.reply, steps) and step < MAX_READ_STEPS - 1:
                    mem = run_or_propose(user_id, Plan(action="memory_search", args={"query": body.message}, reply=""))
                    if mem.get("result"):
                        steps.append({"action": "memory_search", "result": mem["result"]})
                        history = [*history, server_tool_context("memory_search", mem["result"])]
                        continue
                return attach_results({"reply": plan.reply}, steps)
            if plan.action in PERSONAL and not matches_personal_request(plan.action, history):
                return attach_results({"reply": casual_reply(plan)}, steps)
            question = validate_plan(plan, history, user_email=user_email)
            if question:
                return attach_results({"reply": question}, steps)
            if plan.action not in READ_ACTIONS:
                return attach_results(propose(user_id, plan), steps)

            call_sig = (plan.action, json.dumps(plan.args, sort_keys=True))
            if call_sig in seen_calls:
                break
            seen_calls.add(call_sig)
            res = run_or_propose(user_id, plan)
            if "result" not in res:
                return attach_results(res, steps)
            steps.append({"action": res["action"], "result": res["result"]})
            if not should_continue_after_read(body.message, res["action"], step, MAX_READ_STEPS, res.get("result")):
                return attach_results(res, steps)
            history = [*history, server_tool_context(res["action"], res["result"])]
    except GroqAPIError as exc:
        if "json" in str(exc).lower():
            plain = await plain_markdown_reply(user_id, body.zone, history, get_user_profile, _get_client, profile)
            return attach_results({"reply": plain}, steps)
        logger.exception("Groq API error in turn")
        raise HTTPException(503, "Assistant unavailable. Try again later.")
    except (ValueError, ValidationError):
        raise HTTPException(422, "Please rephrase that request")
    except HTTPException:
        raise
    except Exception:
        logger.exception("Assistant turn failed")
        raise HTTPException(503, "Assistant unavailable. Try again later.")
    return attach_results({"reply": "Here’s what I found."}, steps)


@router.post("/turn/stream")
async def turn_stream(body: Turn, user_id: UUID = Depends(get_current_user_id)):
    if not settings.groq_api_key:
        raise HTTPException(503, "Set GROQ_API_KEY to enable assistant conversations")
    prompt = assistant_system_prompt('{"action":string,"args":object,"reply":string} (always output "action" first)')
    history = turn_history(body)

    def sse(event: str, payload: dict) -> str:
        return f"event: {event}\ndata: {json.dumps(payload)}\n\n"

    async def event_stream():
        step_history = list(history)
        steps: list[dict] = []
        seen_calls: set[tuple[str, str]] = set()
        profile: dict | None = None
        try:
            if is_reference_click(body.message):
                if result := direct_read(step_history, user_id):
                    yield sse("done", result)
                    return

            profile = await load_user_profile(user_id, get_user_profile)
            user_email = str(profile.get("email") or "")
            for step in range(MAX_READ_STEPS):
                buf = ""
                state = {"action_checked": False, "allow_stream": False, "pos": -1, "reply_done": False}
                stream = await _get_client().chat.completions.create(
                    model=settings.reasoning_llm_model,
                    temperature=0.3,
                    max_tokens=4096,
                    stream=True,
                    response_format={"type": "json_object"},
                    messages=[
                        {"role": "system", "content": prompt},
                        {"role": "user", "content": await model_context(user_id, body.zone, step_history, profile)},
                    ],
                )
                async for chunk in stream:
                    piece = chunk.choices[0].delta.content if chunk.choices else None
                    if not piece:
                        continue
                    buf += piece
                    delta = extract_reply_delta(buf, state)
                    if delta:
                        yield sse("delta", {"delta": delta})

                plan = Plan.model_validate_json(buf)
                if not plan.action:
                    if needs_memory_fallback(body.message, plan.reply, steps) and step < MAX_READ_STEPS - 1:
                        mem = run_or_propose(user_id, Plan(action="memory_search", args={"query": body.message}, reply=""))
                        if mem.get("result"):
                            steps.append({"action": "memory_search", "result": mem["result"]})
                            step_history = [*step_history, server_tool_context("memory_search", mem["result"])]
                            continue
                    yield sse("done", attach_results({"reply": plan.reply}, steps))
                    return
                if plan.action in PERSONAL and not matches_personal_request(plan.action, step_history):
                    yield sse("done", attach_results({"reply": casual_reply(plan)}, steps))
                    return
                question = validate_plan(plan, step_history, user_email=user_email)
                if question:
                    yield sse("done", attach_results({"reply": question}, steps))
                    return
                if plan.action not in READ_ACTIONS:
                    yield sse("done", attach_results(propose(user_id, plan), steps))
                    return

                call_sig = (plan.action, json.dumps(plan.args, sort_keys=True))
                if call_sig in seen_calls:
                    break
                seen_calls.add(call_sig)
                res = run_or_propose(user_id, plan)
                if "result" not in res:
                    yield sse("done", attach_results(res, steps))
                    return
                steps.append({"action": res["action"], "result": res["result"]})
                if not should_continue_after_read(body.message, res["action"], step, MAX_READ_STEPS, res.get("result")):
                    yield sse("done", attach_results(res, steps))
                    return
                step_history = [*step_history, server_tool_context(res["action"], res["result"])]

            yield sse("done", attach_results({"reply": "Here’s what I found."}, steps))
        except GroqAPIError as exc:
            if "json" in str(exc).lower():
                try:
                    plain = await plain_markdown_reply(user_id, body.zone, step_history, get_user_profile, _get_client, profile)
                    yield sse("done", attach_results({"reply": plain}, steps))
                    return
                except Exception:
                    logger.exception("Plain markdown fallback failed")
            yield sse("error", {"detail": "Assistant unavailable. Try again later."})
        except (ValueError, ValidationError):
            yield sse("error", {"detail": "Please rephrase that request"})
        except HTTPException as exc:
            yield sse("error", {"detail": str(exc.detail)})
        except Exception:
            logger.exception("Streaming assistant turn failed")
            yield sse("error", {"detail": "Assistant unavailable. Try again later."})

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/tools")
def voice_tools(user_id: UUID = Depends(get_current_user_id)):
    """Field definitions only. Provider credentials never enter the call."""
    return FIELDS


@router.post("/tools/prepare")
def prepare_voice_tool(body: VoiceTool, user_id: UUID = Depends(get_current_user_id)):
    lines = body.transcript.splitlines()
    if body.action in PERSONAL and not matches_personal_request(body.action, lines):
        return {"reply": casual_reply(body)}
    try:
        question = validate_plan(body, lines)
    except ValueError:
        raise HTTPException(422, "Invalid action or arguments")
    if question:
        return {"reply": question}
    return run_or_propose(user_id, body)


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


@router.post("/{request_id}/confirm")
def confirm(request_id: UUID, user_id: UUID = Depends(get_current_user_id)):
    op = consume(user_id, "action", request_id)
    try:
        result = execute(GoogleService(user_id), **op)
        return {"result": result, "reply": DONE_REPLIES.get(op.get("action", ""), "Done.")}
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
