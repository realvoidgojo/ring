"""Assistant HTTP routes delegating typed tool registry, provider adapter, and policy checks."""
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
from starlette.concurrency import run_in_threadpool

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
    build_model_context,
    build_provider_messages,
    load_user_profile,
)
from app.services.assistant.provider import (
    GroqAssistantAdapter,
    MalformedToolCallError,
    ToolCallRequest,
    format_assistant_tool_call_message,
    format_tool_result_message,
)
from app.services.assistant.registry import ToolValidationError, check_argument_structure, get_tool_spec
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
from app.services.drive_sources import require_current_selection
from app.services.assistant.drive_evidence import Evidence, MARKER, NO_EVIDENCE, build_evidence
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
    spec = get_tool_spec(plan.action)
    if spec.mode == "read":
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
        except TimeoutError:
            logger.warning("Read action %s timed out", plan.action)
            raise HTTPException(504, "The connected app took too long to respond. Please try again.")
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


async def _handle_tool_step(
    user_id: UUID,
    tc: ToolCallRequest,
    reply: str,
    history: list[str],
    user_email: str,
    steps: list[dict],
    seen_calls: set[tuple[str, str]],
) -> tuple[dict | None, dict | None]:
    """Validate and route a single typed tool call; returns (terminal_response, read_result)."""
    plan = Plan(reply=reply, action=tc.name, args=tc.raw_args)
    spec = get_tool_spec(plan.action)
    plan.args = check_argument_structure(spec, plan.args)
    if spec.requires_explicit_personal_intent and not matches_personal_request(plan.action, history):
        return attach_results({"reply": casual_reply(plan)}, steps), None
    question = validate_plan(plan, history, user_email=user_email)
    if question:
        return attach_results({"reply": question}, steps), None
    if spec.requires_confirmation:
        return attach_results(await run_in_threadpool(propose, user_id, plan), steps), None

    call_sig = (plan.action, json.dumps(plan.args, sort_keys=True))
    if call_sig in seen_calls:
        return attach_results({"reply": "Here’s what I found."}, steps), None
    seen_calls.add(call_sig)
    res = await run_in_threadpool(run_or_propose, user_id, plan)
    if "result" not in res:
        return attach_results(res, steps), None
    steps.append({"action": res["action"], "result": res["result"]})
    return None, res


async def _source_context(body, user_id):
    if body.conversation_id:
        return await build_evidence(user_id, body, GroqAssistantAdapter(_get_client, allowed_tools=()))
    return None


async def _source_result(user_id, body, evidence: Evidence, provider_turn):
    await run_in_threadpool(require_current_selection, user_id, body.conversation_id, evidence.selected)
    tc = provider_turn.tool_call
    if tc is None:
        return evidence.answer(provider_turn.reply)
    # Never dispatch arbitrary calls, even if the model ignores the tool allowlist.
    if not evidence.action or tc.name != evidence.action:
        return {"reply": "I can only answer from the selected sources here.", "citations": []}
    args = check_argument_structure(get_tool_spec(tc.name), tc.raw_args)
    answer = evidence.answer(args.get("body", ""))
    if not answer["citations"]:
        return answer
    args["body"] = re.sub(r"[ \t]+([.,!?])", r"\1", MARKER.sub("", answer["reply"])).strip()
    args["subject"] = MARKER.sub("", evidence.clean(args.get("subject", ""))).strip()
    plan = Plan(action=tc.name, args=args, reply="")
    # Never use addresses from passages, model replies, or prior tool results.
    question = validate_plan(plan, [body.message])
    if question:
        return {"reply": question, "citations": []}
    proposal = await run_in_threadpool(propose, user_id, plan)
    return {**proposal, "citations": answer["citations"]}


async def _source_events(user_id, body, evidence, *, stream):
    """Both transports share the same evidence, model policy and final validation."""
    if not evidence.docs:
        yield "done", {"reply": NO_EVIDENCE, "citations": []}
        return
    tools = (evidence.action,) if evidence.action else ()
    adapter = GroqAssistantAdapter(_get_client, allowed_tools=tools)
    try:
        emitted = ""
        if stream:
            provider_turn = None
            pending = ""
            async for item in adapter.stream_turn(evidence.messages):
                if item.turn is not None:
                    provider_turn = item.turn
                # Never expose partial citation IDs, URLs, or unvalidated tool output.
                # Full summaries require coverage validation across all selected files.
                if item.text and not tools and not evidence.whole:
                    pending += item.text
                    if "\n" in pending:
                        complete = pending.rsplit("\n", 1)[0]
                        safe = evidence.clean(complete).strip()
                        if safe != emitted and safe.startswith(emitted) and evidence.citations(safe):
                            await run_in_threadpool(
                                require_current_selection, user_id, body.conversation_id, evidence.selected
                            )
                            yield "delta", {"delta": safe[len(emitted):]}
                            emitted = safe
            if provider_turn is None:
                raise MalformedToolCallError("Empty provider stream")
        else:
            provider_turn = await adapter.complete_turn(evidence.messages)
        result = await _source_result(user_id, body, evidence, provider_turn)
        if stream:
            if not result["reply"].startswith(emitted):
                raise HTTPException(503, "Could not verify the streamed answer. Please retry.")
            remaining = result["reply"][len(emitted):]
            if remaining:
                yield "delta", {"delta": remaining}
        yield "done", result
    except HTTPException:
        raise
    except (MalformedToolCallError, ToolValidationError, ValidationError):
        raise HTTPException(422, "Please rephrase that request") from None
    except Exception as exc:
        logger.warning("Drive answer failed (%s)", type(exc).__name__)
        raise HTTPException(503, "Could not answer from these sources. Please retry.") from None


@router.post("/turn")
async def turn(body: Turn, user_id: UUID = Depends(get_current_user_id)):
    evidence = await _source_context(body, user_id)
    if not settings.groq_api_key:
        raise HTTPException(503, "Set GROQ_API_KEY to enable assistant conversations")
    if evidence is not None:
        async for _, result in _source_events(user_id, body, evidence, stream=False):
            return result
    history = turn_history(body)
    if is_reference_click(body.message):
        if result := await run_in_threadpool(direct_read, history, user_id):
            return result

    profile = await load_user_profile(user_id, get_user_profile)
    user_email = str(profile.get("email") or "")
    messages = await build_provider_messages(user_id, body.zone, history, get_user_profile, profile)
    adapter = GroqAssistantAdapter(_get_client)
    steps: list[dict] = []
    seen_calls: set[tuple[str, str]] = set()
    try:
        for step in range(MAX_READ_STEPS):
            provider_turn = await adapter.complete_turn(messages)
            tc = provider_turn.tool_call
            if tc is None:
                if needs_memory_fallback(body.message, provider_turn.reply, steps) and step < MAX_READ_STEPS - 1:
                    mem_plan = Plan(action="memory_search", args={"query": body.message}, reply="")
                    mem = await run_in_threadpool(run_or_propose, user_id, mem_plan)
                    if mem.get("result"):
                        steps.append({"action": "memory_search", "result": mem["result"]})
                        fallback_tc = ToolCallRequest(
                            id=f"fallback_{step}",
                            name="memory_search",
                            raw_args=mem_plan.args,
                        )
                        messages.append(format_assistant_tool_call_message(fallback_tc))
                        messages.append(format_tool_result_message(fallback_tc.id, "memory_search", mem["result"]))
                        history = [*history, server_tool_context("memory_search", mem["result"])]
                        continue
                return attach_results({"reply": provider_turn.reply}, steps)

            terminal, res = await _handle_tool_step(
                user_id, tc, provider_turn.reply, history, user_email, steps, seen_calls
            )
            if terminal is not None:
                return terminal
            if not should_continue_after_read(body.message, res["action"], step, MAX_READ_STEPS, res.get("result")):
                return attach_results(res, steps)
            messages.append(format_assistant_tool_call_message(tc))
            messages.append(format_tool_result_message(tc.id, res["action"], res["result"]))
            history = [*history, server_tool_context(res["action"], res["result"])]
    except (MalformedToolCallError, ToolValidationError, ValueError, ValidationError):
        raise HTTPException(422, "Please rephrase that request")
    except GroqAPIError as exc:
        logger.warning("Groq turn failed (%s)", type(exc).__name__)
        raise HTTPException(503, "Assistant unavailable. Try again later.")
    except HTTPException:
        raise
    except Exception:
        logger.exception("Assistant turn failed")
        raise HTTPException(503, "Assistant unavailable. Try again later.")
    return attach_results({"reply": "Here’s what I found."}, steps)


@router.post("/turn/stream")
async def turn_stream(body: Turn, user_id: UUID = Depends(get_current_user_id)):
    evidence = await _source_context(body, user_id)
    if not settings.groq_api_key:
        raise HTTPException(503, "Set GROQ_API_KEY to enable assistant conversations")
    history = turn_history(body)

    def sse(event: str, payload: dict) -> str:
        return f"event: {event}\ndata: {json.dumps(payload)}\n\n"

    async def event_stream():
        step_history = list(history)
        steps: list[dict] = []
        seen_calls: set[tuple[str, str]] = set()
        try:
            if evidence is not None:
                async for event, payload in _source_events(user_id, body, evidence, stream=True):
                    yield sse(event, payload)
                return
            if is_reference_click(body.message):
                if result := await run_in_threadpool(direct_read, step_history, user_id):
                    yield sse("done", result)
                    return

            profile = await load_user_profile(user_id, get_user_profile)
            user_email = str(profile.get("email") or "")
            messages = await build_provider_messages(user_id, body.zone, step_history, get_user_profile, profile)
            adapter = GroqAssistantAdapter(_get_client)

            for step in range(MAX_READ_STEPS):
                provider_turn = None
                async for item in adapter.stream_turn(messages):
                    if item.text:
                        yield sse("delta", {"delta": item.text})
                    if item.turn is not None:
                        provider_turn = item.turn
                if provider_turn is None:
                    raise MalformedToolCallError("Empty provider stream")

                tc = provider_turn.tool_call
                if tc is None:
                    if needs_memory_fallback(body.message, provider_turn.reply, steps) and step < MAX_READ_STEPS - 1:
                        mem_plan = Plan(action="memory_search", args={"query": body.message}, reply="")
                        mem = await run_in_threadpool(run_or_propose, user_id, mem_plan)
                        if mem.get("result"):
                            steps.append({"action": "memory_search", "result": mem["result"]})
                            fallback_tc = ToolCallRequest(
                                id=f"fallback_{step}",
                                name="memory_search",
                                raw_args=mem_plan.args,
                            )
                            messages.append(format_assistant_tool_call_message(fallback_tc))
                            messages.append(format_tool_result_message(fallback_tc.id, "memory_search", mem["result"]))
                            step_history = [*step_history, server_tool_context("memory_search", mem["result"])]
                            continue
                    yield sse("done", attach_results({"reply": provider_turn.reply}, steps))
                    return

                terminal, res = await _handle_tool_step(
                    user_id, tc, provider_turn.reply, step_history, user_email, steps, seen_calls
                )
                if terminal is not None:
                    yield sse("done", terminal)
                    return
                if not should_continue_after_read(body.message, res["action"], step, MAX_READ_STEPS, res.get("result")):
                    yield sse("done", attach_results(res, steps))
                    return
                messages.append(format_assistant_tool_call_message(tc))
                messages.append(format_tool_result_message(tc.id, res["action"], res["result"]))
                step_history = [*step_history, server_tool_context(res["action"], res["result"])]

            yield sse("done", attach_results({"reply": "Here’s what I found."}, steps))
        except (MalformedToolCallError, ToolValidationError, ValueError, ValidationError):
            yield sse("error", {"detail": "Please rephrase that request"})
        except GroqAPIError as exc:
            logger.warning("Groq stream failed (%s)", type(exc).__name__)
            yield sse("error", {"detail": "Assistant unavailable. Try again later."})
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
    """Field definitions derived from the typed tool registry."""
    return FIELDS


@router.post("/tools/prepare")
def prepare_voice_tool(body: VoiceTool, user_id: UUID = Depends(get_current_user_id)):
    lines = body.transcript.splitlines()
    try:
        spec = get_tool_spec(body.action)
        body.args = check_argument_structure(spec, body.args)
        if spec.requires_explicit_personal_intent and not matches_personal_request(body.action, lines):
            return {"reply": casual_reply(body)}
        question = validate_plan(body, lines)
    except ToolValidationError:
        raise HTTPException(422, "Invalid action or arguments")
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
