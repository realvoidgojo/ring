"""Assistant HTTP routes delegating typed tool registry, provider adapter, and policy checks."""
from __future__ import annotations

import json
import logging
import re
from uuid import UUID

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from googleapiclient.errors import HttpError as GoogleHttpError
from groq import APIError as GroqAPIError
from pydantic import BaseModel, Field, ValidationError
from starlette.concurrency import run_in_threadpool

from app.services.usage import metered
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
from app.services.assistant.action_state import (
    build_execution_receipt,
    cancel_action_record,
    confirm_action_record,
    extract_suggested_actions,
    extract_verified_emails,
    get_active_action,
    get_user_capabilities,
    missing_fields_for_action,
    save_action_state,
    update_action_args,
)
from app.services.assistant.drive_evidence import (
    Evidence,
    MARKER,
    NO_EVIDENCE,
    build_evidence,
    requested_action,
)
from app.services.vector_store import get_user_profile, search_user_context, upsert_memory_node

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/assistant")
MAX_READ_STEPS = 4

PROPOSAL_REPLIES: dict[str, str] = {
    "mail_send": "Ready to send this email — review the details below.",
    "draft_create": "Ready to save this Gmail draft — review the details below.",
    "draft_update": "Ready to update this Gmail draft — review the details below.",
    "calendar_create": "Ready to schedule this event — review the details below.",
    "calendar_update": "Ready to update this event — review the details below.",
    "task_create": "Ready to add this task — confirm below.",
    "task_update": "Ready to update this task — confirm below.",
    "task_complete": "Ready to mark this task as completed — confirm below.",
    "task_reopen": "Ready to reopen this task — confirm below.",
    "task_delete": "Ready to delete this task — confirm below.",
    "task_move": "Ready to move this task — confirm below.",
    "reminder_create": "Ready to set this reminder — confirm below.",
    "memory_save": "Ready to save this note to memory — confirm below.",
    "drive_create": "Ready to create this file in Drive — review below.",
}


class ActionCreateRequest(BaseModel):
    conversation_id: UUID
    action: str = Field(min_length=1, max_length=64)
    args: dict[str, str] = Field(default_factory=dict)
    citations: list[dict] = Field(default_factory=list)


class ActionUpdateRequest(BaseModel):
    args: dict[str, str] = Field(default_factory=dict)


class ActionConfirmRequest(BaseModel):
    args: dict[str, str] | None = None


def execute(service, action, args):
    return run_tool_action(
        service,
        action,
        args,
        embed_fn=embed_text,
        search_fn=search_user_context,
        memory_upsert_fn=upsert_memory_node,
    )


def propose(
    user_id: UUID,
    plan: Plan,
    *,
    conversation_id: UUID | None = None,
    citations: list[dict] | None = None,
):
    op = {"action": plan.action, "args": plan.args}
    reply = (plan.reply or "").strip()
    if not reply or claims_completion(reply):
        reply = PROPOSAL_REPLIES.get(
            plan.action,
            f"Ready to complete {plan.action.replace('_', ' ')} — review below.",
        )
    pending_id = reserve(user_id, "action", op)
    saved = (
        save_action_state(
            user_id,
            conversation_id,
            action=plan.action,
            status="awaiting_confirmation",
            args=plan.args,
            citations=citations,
            target=plan.target,
        )
        if conversation_id is not None
        else None
    )
    out = {
        "reply": reply,
        "pending": pending_id,
        **({"action_id": str(saved["id"])} if saved else {}),
        **({"target": plan.target} if plan.target else {}),
        **op,
    }
    return out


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
    *,
    conversation_id: UUID | None = None,
) -> tuple[dict | None, dict | None]:
    """Validate and route a single typed tool call; returns (terminal_response, read_result)."""
    plan = Plan(reply=reply, action=tc.name, args=tc.raw_args)
    spec = get_tool_spec(plan.action)
    plan.args = check_argument_structure(spec, plan.args)
    if spec.requires_explicit_personal_intent and not matches_personal_request(plan.action, history):
        return attach_results({"reply": casual_reply(plan)}, steps), None
    question = validate_plan(plan, history, user_email=user_email)
    if question:
        if conversation_id is not None and spec.mode == "write" and "to" in spec.field_names and not plan.args.get("to"):
            save_action_state(
                user_id,
                conversation_id,
                action=plan.action,
                status="awaiting_fields",
                args=plan.args,
                missing_fields=["to"],
                target=plan.target,
            )
        return attach_results({"reply": question}, steps), None
    if spec.requires_confirmation:
        return (
            attach_results(
                await run_in_threadpool(propose, user_id, plan, conversation_id=conversation_id),
                steps,
            ),
            None,
        )

    call_sig = (plan.action, json.dumps(plan.args, sort_keys=True))
    if call_sig in seen_calls:
        return attach_results({"reply": "Here’s what I found."}, steps), None
    seen_calls.add(call_sig)
    res = await run_in_threadpool(run_or_propose, user_id, plan)
    if "result" not in res:
        return attach_results(res, steps), None
    steps.append({"action": res["action"], "result": res["result"]})
    return None, res


def _attach_suggestions(
    result: dict,
    message: str,
    history: list[str],
    capabilities: dict | None,
    user_id: UUID,
    conversation_id: UUID | None,
) -> dict:
    if result.get("pending") or not result.get("reply"):
        return result
    user_turns = [line for line in history if line.startswith("You: ")] + [message]
    caps = capabilities if capabilities is not None else get_user_capabilities(user_id)
    suggestions = extract_suggested_actions(
        result["reply"],
        message,
        result.get("citations"),
        caps,
        user_turns,
    )
    if not suggestions:
        return result
    out = {**result, "suggested_actions": suggestions}
    if conversation_id is not None:
        email_suggestion = next(
            (s for s in suggestions if s.get("action") in ("mail_send", "draft_create") and s.get("args")),
            None,
        )
        if email_suggestion:
            save_action_state(
                user_id,
                conversation_id,
                action=email_suggestion["action"],
                status="drafting",
                args=email_suggestion["args"],
                missing_fields=email_suggestion.get("missing_fields", []),
                citations=result.get("citations"),
            )
    return out


async def _refine_email_draft(active: dict, message: str, user_emails: list[str]) -> dict[str, str]:
    args = dict(active.get("args") or {})
    prompt = [
        {
            "role": "system",
            "content": (
                "Update the email draft according to the user's instruction. "
                "Return valid JSON only with keys 'subject' and 'body'. "
                "Do not add URLs or citation brackets."
            ),
        },
        {
            "role": "user",
            "content": json.dumps(
                {
                    "current_subject": args.get("subject", ""),
                    "current_body": args.get("body", ""),
                    "instruction": message,
                },
                ensure_ascii=False,
            ),
        },
    ]
    adapter = GroqAssistantAdapter(_get_client, allowed_tools=())
    turn = await adapter.complete_turn(prompt)
    raw = (turn.reply or "").strip()
    subject = str(args.get("subject") or "Follow-up")
    body_text = str(args.get("body") or "")
    try:
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw).strip()
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            if isinstance(parsed.get("subject"), str) and parsed["subject"].strip():
                subject = parsed["subject"].strip()[:200]
            if isinstance(parsed.get("body"), str) and parsed["body"].strip():
                body_text = parsed["body"].strip()[:8000]
    except Exception:
        if raw:
            body_text = raw[:8000]
    to_addr = user_emails[-1] if user_emails else str(args.get("to") or "")
    return {"to": to_addr, "subject": subject, "body": body_text}


async def _try_active_action_turn(user_id: UUID, body: Turn, capabilities: dict | None = None) -> dict | None:
    if not body.conversation_id:
        return None
    active = await run_in_threadpool(get_active_action, user_id, body.conversation_id)
    if not active:
        return None

    msg = body.message.strip()
    if re.fullmatch(r"(?:cancel|never ?mind|forget it|stop|don'?t send(?: it)?|abort)[.!?]*", msg, re.I):
        await run_in_threadpool(cancel_action_record, user_id, active["id"])
        return {"reply": "No problem — cancelled."}

    args = {k: str(v) for k, v in (active.get("args") or {}).items()}
    citations = active.get("citations") or []
    verified_emails = extract_verified_emails([msg])

    # Slot-fill when waiting specifically for missing recipient email
    if active["status"] == "awaiting_fields" and "to" in (active.get("missing_fields") or []):
        if verified_emails and len(msg.split()) <= 8 and not re.search(r"[?]$", msg):
            args["to"] = verified_emails[-1]
            plan = Plan(action=active["action"], args=args, reply="")
            question = validate_plan(plan, [msg, args["to"]])
            if question:
                return {"reply": question}
            proposal = await run_in_threadpool(
                propose,
                user_id,
                plan,
                conversation_id=body.conversation_id,
                citations=citations,
            )
            return {**proposal, "citations": citations}

    if active["action"] not in ("mail_send", "draft_create"):
        return None

    pure_execute = re.fullmatch(
        r"(?:please\s+)?(?:send(?:\s+(?:it|this|that|the email|this email))?(?:\s+to\s+(?:him|her|them))?(?:\s+now)?|"
        r"yes,?\s*send(?:\s+it)?|go ahead(?:\s+and\s+send)?|confirm|"
        r"save(?:\s+(?:it|this|that))?\s+(?:as\s+(?:a\s+)?)?(?:gmail\s+)?draft)"
        r"(?:\s+to\s+[^\s@]+@[^\s@]+)?[.!?]*",
        msg,
        re.I,
    )
    if pure_execute:
        target_action = "draft_create" if "draft" in msg.lower() else active["action"]
        if verified_emails:
            args["to"] = verified_emails[-1]
        missing = missing_fields_for_action(target_action, args)
        if "to" in missing:
            saved = await run_in_threadpool(
                save_action_state,
                user_id,
                body.conversation_id,
                action=target_action,
                status="awaiting_fields",
                args=args,
                missing_fields=["to"],
                citations=citations,
                action_id=active["id"],
            )
            return {
                "reply": "What email address should I send this to?",
                **({"action_id": str(saved["id"])} if saved else {}),
            }
        plan = Plan(action=target_action, args=args, reply="")
        proposal = await run_in_threadpool(
            propose,
            user_id,
            plan,
            conversation_id=body.conversation_id,
            citations=citations,
        )
        return {**proposal, "citations": citations}

    wants_send = requested_action(msg) or (
        "mail_send"
        if re.search(r"\bsend\b", msg, re.I)
        and not re.search(r"\b(?:don't|do not|never|avoid|without)\b.{0,20}\bsend\b", msg, re.I)
        and not re.match(r"^(?:explain|what|why|how)\b", msg, re.I)
        else None
    )
    is_refinement = bool(
        re.search(
            r"\b(?:your name|sign(?:ed|ature)?|name is|name was|shorter|longer|formal|casual|friendly|"
            r"subject|recipient|change (?:it|the|to)|tone|rewrite|edit|update|make it)\b",
            msg,
            re.I,
        )
    )
    if is_refinement or (wants_send and args.get("body")):
        updated_args = await _refine_email_draft(active, msg, verified_emails)
        target_action = (
            "draft_create"
            if wants_send == "draft_create" or ("draft" in msg.lower() and "send" not in msg.lower())
            else active["action"]
        )
        missing = missing_fields_for_action(target_action, updated_args)
        if wants_send:
            if "to" in missing:
                saved = await run_in_threadpool(
                    save_action_state,
                    user_id,
                    body.conversation_id,
                    action=target_action,
                    status="awaiting_fields",
                    args=updated_args,
                    missing_fields=["to"],
                    citations=citations,
                    action_id=active["id"],
                )
                return {
                    "reply": "What email address should I send this to?",
                    **({"action_id": str(saved["id"])} if saved else {}),
                }
            plan = Plan(action=target_action, args=updated_args, reply="")
            proposal = await run_in_threadpool(
                propose,
                user_id,
                plan,
                conversation_id=body.conversation_id,
                citations=citations,
            )
            return {**proposal, "citations": citations}

        saved = await run_in_threadpool(
            save_action_state,
            user_id,
            body.conversation_id,
            action=target_action,
            status="drafting",
            args=updated_args,
            missing_fields=missing,
            citations=citations,
            action_id=active["id"],
        )
        preview = (
            f"**Subject:** {updated_args['subject']}\n"
            + (f"**To:** {updated_args['to']}\n" if updated_args.get("to") else "")
            + f"\n{updated_args['body']}"
        )
        res = {"reply": preview, "citations": citations}
        return await run_in_threadpool(
            _attach_suggestions,
            res,
            msg,
            [*body.history, msg],
            capabilities,
            user_id,
            body.conversation_id,
        )
    return None


async def _source_context(body, user_id, capabilities: dict | None = None):
    if body.conversation_id:
        return await build_evidence(
            user_id,
            body,
            GroqAssistantAdapter(_get_client, allowed_tools=()),
            capabilities=capabilities,
        )
    return None


async def _source_result(user_id, body, evidence: Evidence, provider_turn, capabilities: dict):
    await run_in_threadpool(require_current_selection, user_id, body.conversation_id, evidence.selected)
    tc = provider_turn.tool_call
    if tc is None:
        answer = evidence.answer(provider_turn.reply)
        return await run_in_threadpool(
            _attach_suggestions,
            answer,
            body.message,
            body.history,
            capabilities,
            user_id,
            body.conversation_id,
        )
    allowed = evidence.tools or ((evidence.action,) if evidence.action else ())
    # Never dispatch arbitrary calls, even if the model ignores the tool allowlist.
    if tc.name not in allowed:
        return {"reply": "I can only answer from the selected sources here.", "citations": []}
    spec = get_tool_spec(tc.name)
    args = check_argument_structure(spec, tc.raw_args)
    if spec.mode == "read":
        plan = Plan(action=tc.name, args=args, reply="")
        return await run_in_threadpool(run_or_propose, user_id, plan)

    citations: list[dict] = []
    if tc.name in ("mail_send", "draft_create"):
        answer = evidence.answer(args.get("body", ""))
        if not answer["citations"]:
            return answer
        citations = answer["citations"]
        args["body"] = re.sub(r"[ \t]+([.,!?])", r"\1", MARKER.sub("", answer["reply"])).strip()
        args["subject"] = MARKER.sub("", evidence.clean(args.get("subject", ""))).strip()
    plan = Plan(action=tc.name, args=args, reply="")
    # Never use addresses from passages, model replies, or prior tool results.
    active = await run_in_threadpool(get_active_action, user_id, body.conversation_id) if body.conversation_id else None
    verified_seed = []
    if active and isinstance(active.get("args"), dict) and active["args"].get("to"):
        verified_seed.append(str(active["args"]["to"]))
    question = validate_plan(plan, [body.message, *verified_seed])
    if question:
        # Discard unsupported recipients before they can become trusted action state.
        if plan.args.get("to") and plan.args["to"].casefold() not in {
            email.casefold() for email in extract_verified_emails([body.message, *verified_seed])
        }:
            return {"reply": question, "citations": citations}
        if body.conversation_id and "to" in spec.field_names:
            await run_in_threadpool(
                save_action_state,
                user_id,
                body.conversation_id,
                action=tc.name,
                status="awaiting_fields",
                args=plan.args,
                missing_fields=["to"],
                citations=citations,
            )
        return {"reply": question, "citations": citations}
    proposal = await run_in_threadpool(
        propose,
        user_id,
        plan,
        conversation_id=body.conversation_id,
        citations=citations,
    )
    return {**proposal, "citations": citations}


async def _source_events(user_id, body, evidence, capabilities: dict, *, stream):
    """Both transports share the same evidence, model policy and final validation."""
    tools = evidence.tools or ((evidence.action,) if evidence.action else ())
    if not evidence.docs:
        yield "done", {"reply": NO_EVIDENCE, "citations": []}
        return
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
        result = await _source_result(user_id, body, evidence, provider_turn, capabilities)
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


@router.get("/capabilities")
def assistant_capabilities(user_id: UUID = Depends(get_current_user_id)):
    return get_user_capabilities(user_id)


@router.post("/actions")
def create_assistant_action(body: ActionCreateRequest, user_id: UUID = Depends(get_current_user_id)):
    conv = DB.get_by_id("conversations", str(body.conversation_id))
    if not conv or conv["user_id"] != str(user_id):
        raise HTTPException(404, "Conversation not found")
    spec = get_tool_spec(body.action)
    if spec.mode != "write":
        raise HTTPException(422, "Only write actions can be staged")
    args = check_argument_structure(spec, body.args)
    missing = missing_fields_for_action(body.action, args)
    status = "awaiting_fields" if missing else "awaiting_confirmation"
    saved = save_action_state(
        user_id,
        body.conversation_id,
        action=body.action,
        status=status,
        args=args,
        missing_fields=missing,
        citations=body.citations,
    )
    if not saved:
        raise HTTPException(503, "Action persistence unavailable")
    return {
        "action_id": str(saved["id"]),
        "action": saved["action"],
        "status": saved["status"],
        "args": saved["args"],
        "missing_fields": saved["missing_fields"],
        "citations": saved["citations"],
    }


@router.patch("/actions/{action_id}")
def patch_assistant_action(
    action_id: UUID,
    body: ActionUpdateRequest,
    user_id: UUID = Depends(get_current_user_id),
):
    updated = update_action_args(user_id, action_id, body.args)
    return {
        "action_id": str(updated["id"]),
        "action": updated["action"],
        "status": updated["status"],
        "args": updated["args"],
        "missing_fields": updated["missing_fields"],
        "citations": updated["citations"],
    }


@router.post("/actions/{action_id}/confirm")
def confirm_assistant_action(
    action_id: UUID,
    body: ActionConfirmRequest | None = Body(default=None),
    user_id: UUID = Depends(get_current_user_id),
):
    outcome = confirm_action_record(
        user_id,
        action_id,
        body.args if body else None,
        lambda action, args: execute(GoogleService(user_id), action, args),
    )
    return {
        **outcome,
        "reply": DONE_REPLIES.get(outcome["action"], "Done."),
    }


@router.post("/actions/{action_id}/cancel")
def cancel_assistant_action(action_id: UUID, user_id: UUID = Depends(get_current_user_id)):
    return cancel_action_record(user_id, action_id)


@router.post("/turn")
async def turn(body: Turn, user_id: UUID = Depends(get_current_user_id)):
    if not settings.groq_api_key:
        raise HTTPException(503, "Set GROQ_API_KEY to enable assistant conversations")
    capabilities: dict | None = None
    if body.conversation_id:
        if active_reply := await _try_active_action_turn(user_id, body, capabilities):
            return active_reply
        capabilities = await run_in_threadpool(get_user_capabilities, user_id)
    evidence = await _source_context(body, user_id, capabilities)
    if evidence is not None and (evidence.docs or not evidence.tools):
        async for _, result in _source_events(user_id, body, evidence, capabilities or {}, stream=False):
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
                res = attach_results({"reply": provider_turn.reply}, steps)
                return await run_in_threadpool(
                    _attach_suggestions,
                    res,
                    body.message,
                    body.history,
                    capabilities,
                    user_id,
                    body.conversation_id,
                )

            terminal, res = await _handle_tool_step(
                user_id,
                tc,
                provider_turn.reply,
                history,
                user_email,
                steps,
                seen_calls,
                conversation_id=body.conversation_id,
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
    if not settings.groq_api_key:
        raise HTTPException(503, "Set GROQ_API_KEY to enable assistant conversations")
    capabilities: dict | None = None
    active_reply = await _try_active_action_turn(user_id, body, capabilities)
    if active_reply is None and body.conversation_id:
        capabilities = await run_in_threadpool(get_user_capabilities, user_id)
    evidence = None if active_reply is not None else await _source_context(body, user_id, capabilities)
    history = turn_history(body)

    def sse(event: str, payload: dict) -> str:
        return f"event: {event}\ndata: {json.dumps(payload)}\n\n"

    async def event_stream():
        step_history = list(history)
        steps: list[dict] = []
        seen_calls: set[tuple[str, str]] = set()
        try:
            if active_reply is not None:
                if active_reply.get("reply") and not active_reply.get("pending"):
                    yield sse("delta", {"delta": active_reply["reply"]})
                yield sse("done", active_reply)
                return
            if evidence is not None and (evidence.docs or not evidence.tools):
                async for event, payload in _source_events(user_id, body, evidence, capabilities or {}, stream=True):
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
                    res = attach_results({"reply": provider_turn.reply}, steps)
                    final = await run_in_threadpool(
                        _attach_suggestions,
                        res,
                        body.message,
                        body.history,
                        capabilities,
                        user_id,
                        body.conversation_id,
                    )
                    yield sse("done", final)
                    return

                terminal, res = await _handle_tool_step(
                    user_id,
                    tc,
                    provider_turn.reply,
                    step_history,
                    user_email,
                    steps,
                    seen_calls,
                    conversation_id=body.conversation_id,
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
        result = await metered(_get_client().audio.transcriptions.create, "transcription",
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
def confirm(
    request_id: UUID,
    user_id: UUID = Depends(get_current_user_id),
    body: ActionConfirmRequest | None = Body(default=None),
):
    op = consume(user_id, "action", request_id)
    action = op.get("action", "")
    args = dict(op.get("args") or {})
    if isinstance(body, ActionConfirmRequest) and body.args:
        spec = get_tool_spec(action)
        merged = {**args, **{k: v for k, v in body.args.items() if k in spec.field_names and isinstance(v, str)}}
        args = validate_strict_schema(spec, check_argument_structure(spec, merged))
    try:
        result = execute(GoogleService(user_id), action, args)
        return {
            "result": result,
            "receipt": build_execution_receipt(action, args, result),
            "reply": DONE_REPLIES.get(action, "Done."),
        }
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
