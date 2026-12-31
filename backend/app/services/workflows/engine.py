"""Durable workflow execution engine: bounded read parallelism, retries, approval pauses, and cancellation."""
from __future__ import annotations

import asyncio
import logging
import random
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from googleapiclient.errors import HttpError as GoogleHttpError
import httpx
from starlette.concurrency import run_in_threadpool

from app.services import pending, references
from app.services.assistant.registry import (
    ToolValidationError,
    check_argument_structure,
    get_tool_spec,
    validate_strict_schema,
)
from app.services.assistant.tools_google import DONE_REPLIES, header_val, run_tool_action
from app.services.db import DatabaseService as DB
from app.services.embeddings import embed_text
from app.services.google_service import GoogleService
from app.services.vector_store import search_user_context, upsert_memory_node
from app.services.workflows import store

logger = logging.getLogger(__name__)

MAX_WORKFLOW_READ_CONCURRENCY = 2
MAX_READ_ATTEMPTS = 3
MAX_RETRY_AFTER_SECONDS = 5.0
READ_BACKOFF_BASE = 0.05

_PROVIDER_LIMITS = {"mail": 2, "drive": 2, "calendar": 2, "tasks": 2, "memory": 2, "personal": 2}
_PROVIDER_SEMAPHORES: dict[str, asyncio.Semaphore] = {}


def _provider_semaphore(category: str) -> asyncio.Semaphore:
    sem = _PROVIDER_SEMAPHORES.get(category)
    if sem is None:
        sem = asyncio.Semaphore(_PROVIDER_LIMITS.get(category, 2))
        _PROVIDER_SEMAPHORES[category] = sem
    return sem


def execute_tool(service, action: str, args: dict[str, str]):
    return run_tool_action(
        service,
        action,
        args,
        embed_fn=embed_text,
        search_fn=search_user_context,
        memory_upsert_fn=upsert_memory_node,
    )


def _retry_after_delay(exc: GoogleHttpError, attempt: int) -> float | None:
    status = getattr(getattr(exc, "resp", None), "status", None)
    if status not in {429, 500, 502, 503, 504}:
        return None
    resp = getattr(exc, "resp", None)
    raw_retry = None
    if isinstance(resp, dict):
        raw_retry = resp.get("retry-after") or resp.get("Retry-After")
    elif hasattr(resp, "get"):
        raw_retry = resp.get("retry-after") or resp.get("Retry-After")
    if raw_retry is not None:
        try:
            delay = float(raw_retry)
            if delay > MAX_RETRY_AFTER_SECONDS:
                return -1.0  # Explicitly fail fast instead of stalling workflow worker
            return max(0.0, delay)
        except ValueError:
            pass
    base = READ_BACKOFF_BASE * (2**attempt)
    return base + random.uniform(0.0, READ_BACKOFF_BASE)


def _verify_connector_ready(user_id: UUID, action: str) -> None:
    """Re-verify Google Workspace enablement at execution time."""
    spec = get_tool_spec(action)
    if spec.category in ("personal", "memory", "tasks"):
        return
    status = GoogleService(user_id).get_status()
    flag = {
        "mail": "enabled_mail",
        "drive": "enabled_drive",
        "calendar": "enabled_calendar",
    }[spec.category]
    if not status.get("connected") or not status.get(flag):
        raise HTTPException(409, f"Connect {spec.category.title()} in My Apps")


def summarize_verified_result(action: str, data: Any) -> dict[str, Any]:
    """Produce a minimal, privacy-safe summary of verified provider results without storing raw bodies."""
    if action in ("mail_list", "mail_search") and isinstance(data, list):
        items = []
        for m in data[:10]:
            headers = m.get("payload", {}).get("headers") if isinstance(m, dict) else []
            items.append(
                {
                    "id": str(m.get("id", "")),
                    "subject": str(header_val(headers, "Subject") or "(No subject)")[:120],
                    "from": str(header_val(headers, "From"))[:80],
                }
            )
        return {"count": len(items), "items": items}
    if action == "drive_search" and isinstance(data, dict):
        files = [
            {"id": str(f.get("id", "")), "name": str(f.get("name", ""))[:120], "mimeType": str(f.get("mimeType", ""))}
            for f in (data.get("files") or [])[:10]
        ]
        return {"count": len(files), "items": files}
    if action == "calendar_list" and isinstance(data, dict):
        events = [
            {
                "id": str(e.get("id", "")),
                "summary": str(e.get("summary", ""))[:120],
                "start": (e.get("start") or {}).get("dateTime") or (e.get("start") or {}).get("date") or "",
            }
            for e in (data.get("items") or [])[:10]
        ]
        return {"count": len(events), "items": events}
    if action == "draft_list" and isinstance(data, dict):
        drafts = [{"id": str(d.get("id", ""))} for d in (data.get("drafts") or [])[:10]]
        return {"count": len(drafts), "items": drafts}
    if action in ("mail_read", "draft_read") and isinstance(data, dict):
        return {
            "id": str(data.get("id", "")),
            "subject": str(header_val(data.get("headers"), "Subject") or "(No subject)")[:120],
            "from": str(header_val(data.get("headers"), "From"))[:80],
            "text_length": len(data.get("text") or ""),
            "preview": str(data.get("text") or "")[:180],
        }
    if action == "drive_read" and isinstance(data, dict):
        return {
            "id": str(data.get("id", "")),
            "name": str(data.get("name", ""))[:120],
            "too_large": bool(data.get("too_large", False)),
            "text_length": len(data.get("text") or ""),
            "preview": str(data.get("text") or "")[:180],
        }
    if action in ("task_list", "task_search") and isinstance(data, dict):
        items = [
            {
                "id": str(t.get("id", "")),
                "title": str(t.get("title", ""))[:120],
                "status": str(t.get("status", "todo")),
                "due_date": str(t.get("due_date") or ""),
                "list": str(t.get("google_tasklist_title") or "Ring")[:60],
            }
            for t in (data.get("items") or [])[:15]
            if isinstance(t, dict)
        ]
        return {"count": len(items), "items": items}
    if action == "memory_search" and isinstance(data, list):
        return {
            "count": len(data),
            "items": [{"score": round(float(m.get("score", 0)), 3)} for m in data[:5] if isinstance(m, dict)],
        }
    if isinstance(data, dict):
        out: dict[str, Any] = {"ok": True}
        for k in ("id", "saved", "summary", "name"):
            if k in data and data[k] is not None:
                out[k] = data[k]
        return out
    return {"ok": True}


def _tool_context_from_step(step: dict[str, Any]) -> str | None:
    """Reconstruct reference-resolution context line cleanly from persisted minimal step summaries."""
    summary = step.get("result_summary")
    if not isinstance(summary, dict):
        return None
    action = step["action"]
    items = summary.get("items") or []
    if action in ("mail_list", "mail_search"):
        parts = [f'{i}. id={it["id"]} subject="{it.get("subject","")}" from="{it.get("from","")}"' for i, it in enumerate(items, 1)]
        return f"Tool [{action}]: " + (" | ".join(parts) if parts else "no emails found")
    if action == "drive_search":
        parts = [f'{i}. id={it["id"]} name="{it.get("name","")}" type="{it.get("mimeType","")}"' for i, it in enumerate(items, 1)]
        return f"Tool [drive_search]: " + (" | ".join(parts) if parts else "empty")
    if action == "calendar_list":
        parts = [f'{i}. id={it["id"]} title="{it.get("summary","")}" start="{it.get("start","")}"' for i, it in enumerate(items, 1)]
        return f"Tool [calendar_list]: " + (" | ".join(parts) if parts else "empty")
    if action == "draft_list":
        parts = [f'{i}. id={it["id"]}' for i, it in enumerate(items, 1)]
        return "Tool [draft_list]: " + (" | ".join(parts) if parts else "empty")
    if action in ("task_list", "task_search"):
        parts = [
            f'{i}. id={it["id"]} title="{it.get("title","")}" status="{it.get("status","todo")}" due="{it.get("due_date","")}" list="{it.get("list","Ring")}"'
            for i, it in enumerate(items, 1)
        ]
        return f"Tool [{action}]: " + (" | ".join(parts) if parts else "no tasks found")
    if action in ("mail_read", "draft_read", "drive_read") and summary.get("id"):
        return f'Tool [{action}]: id={summary["id"]}'
    if summary.get("id"):
        return f'Tool [{action}]: {{"id":"{summary["id"]}"}}'
    return None


def _resolve_step_args(
    step: dict[str, Any],
    all_steps: list[dict[str, Any]],
    goal: str,
) -> dict[str, str]:
    spec = get_tool_spec(step["action"])
    args = check_argument_structure(spec, dict(step.get("args") or {}))
    if "id" in spec.field_names:
        history = [goal]
        for prev in all_steps:
            if prev["status"] == "succeeded":
                ctx = _tool_context_from_step(prev)
                if ctx:
                    history.append(ctx)
        history.append(goal)
        resolved_id = references.resolve(spec.name, history, args.get("id", ""))
        if not resolved_id:
            raise ToolValidationError(f"Could not resolve target item for {spec.name}")
        args["id"] = resolved_id
    return validate_strict_schema(spec, args)


async def _execute_read_with_retry(
    workflow_id: str,
    user_id: UUID,
    step: dict[str, Any],
    resolved_args: dict[str, str],
    wf_sem: asyncio.Semaphore,
) -> tuple[str, dict[str, Any] | None, str | None]:
    spec = get_tool_spec(step["action"])
    prov_sem = _provider_semaphore(spec.category)
    uid = str(user_id)

    async with wf_sem:
        async with prov_sem:
            if await run_in_threadpool(store.is_cancel_requested, workflow_id, uid):
                return "cancelled", None, "Workflow cancelled before step started"
            claimed = await run_in_threadpool(
                store.claim_step_attempt,
                workflow_id,
                uid,
                step["step_id"],
                allowed_statuses=("pending",),
                max_attempts=MAX_READ_ATTEMPTS,
            )
            if not claimed:
                return "already_claimed", None, None

            last_error = "Step failed"
            for attempt in range(MAX_READ_ATTEMPTS):
                if attempt > 0:
                    await run_in_threadpool(store.increment_step_attempt, workflow_id, uid, step["step_id"])
                if await run_in_threadpool(store.is_cancel_requested, workflow_id, uid):
                    return "cancelled", None, "Workflow cancelled"
                try:
                    await run_in_threadpool(_verify_connector_ready, user_id, spec.name)
                    raw = await run_in_threadpool(execute_tool, GoogleService(user_id), spec.name, resolved_args)
                    summary = summarize_verified_result(spec.name, raw)
                    return "succeeded", summary, None
                except HTTPException as exc:
                    return "failed", None, str(exc.detail)
                except GoogleHttpError as exc:
                    delay = _retry_after_delay(exc, attempt)
                    if delay is not None and delay < 0:
                        return "failed", None, "Provider rate limit retry window exceeded; retry later"
                    if delay is not None and attempt < MAX_READ_ATTEMPTS - 1:
                        await asyncio.sleep(delay)
                        continue
                    status = getattr(getattr(exc, "resp", None), "status", None)
                    last_error = f"Google provider error (HTTP {status or 'unknown'})"
                    return "failed", None, last_error
                except (TimeoutError, httpx.TimeoutException):
                    if attempt < MAX_READ_ATTEMPTS - 1:
                        await asyncio.sleep(READ_BACKOFF_BASE * (2**attempt))
                        continue
                    return "failed", None, "Provider timed out after bounded retries"
                except Exception as exc:
                    logger.warning("Read step %s failed (%s)", spec.name, type(exc).__name__)
                    return "failed", None, f"Provider request failed ({type(exc).__name__})"
            return "failed", None, last_error


async def run_workflow(workflow_id: UUID | str, user_id: UUID | str) -> dict[str, Any]:
    """Claim lease and advance durable workflow until paused for approval or terminal state."""
    wf_id, uid = str(workflow_id), str(user_id)
    uid_obj = UUID(uid)
    await run_in_threadpool(store.expire_if_needed, wf_id, uid)

    worker_id = f"worker-{uuid4().hex[:12]}"
    lease = await run_in_threadpool(store.acquire_workflow_lease, wf_id, uid, worker_id)
    if not lease:
        return await run_in_threadpool(store.get_workflow_with_steps, wf_id, uid)

    await run_in_threadpool(store.recover_interrupted_steps, wf_id, uid)
    wf_sem = asyncio.Semaphore(MAX_WORKFLOW_READ_CONCURRENCY)
    try:
        while True:
            if await run_in_threadpool(store.is_cancel_requested, wf_id, uid):
                await _finalize_cancelled(wf_id, uid)
                break

            view = await run_in_threadpool(store.get_workflow_with_steps, wf_id, uid)
            if view["status"] in store.WORKFLOW_TERMINAL_STATES:
                break

            steps = view["steps"]
            status_by_id = {s["step_id"]: s["status"] for s in steps}

            # If any step previously failed/cancelled/expired/uncertain, skip remaining pending dependents cleanly
            blocked = [s for s in steps if s["status"] in ("failed", "cancelled", "uncertain")]
            if blocked:
                for s in steps:
                    if s["status"] == "pending":
                        await run_in_threadpool(
                            store.update_step_state,
                            wf_id,
                            uid,
                            s["step_id"],
                            "skipped",
                            error_message="Skipped because a prior step did not succeed",
                        )
                final_state = blocked[0]["status"] if blocked[0]["status"] in ("failed", "cancelled", "uncertain") else "failed"
                await run_in_threadpool(
                    store.update_workflow_state,
                    wf_id,
                    uid,
                    final_state,
                    error_summary=blocked[0].get("error_message"),
                )
                break

            runnable = [
                s
                for s in steps
                if s["status"] == "pending"
                and all(status_by_id.get(dep) == "succeeded" for dep in s["depends_on"])
            ]
            if not runnable:
                if all(s["status"] == "succeeded" for s in steps):
                    await run_in_threadpool(store.update_workflow_state, wf_id, uid, "succeeded")
                else:
                    await run_in_threadpool(
                        store.update_workflow_state,
                        wf_id,
                        uid,
                        "failed",
                        error_summary="Workflow could not progress remaining steps",
                    )
                break

            read_batch = [s for s in runnable if s["mode"] == "read"]
            write_candidates = [s for s in runnable if s["mode"] == "write"]

            # Always execute independent read-only steps first (parallel & bounded) before any write pause
            if read_batch:
                resolved_pairs: list[tuple[dict[str, Any], dict[str, str]]] = []
                prep_failed = False
                for step in read_batch:
                    try:
                        full_row = await run_in_threadpool(
                            store.get_workflow_step_record, wf_id, uid, step["step_id"]
                        )
                        resolved = _resolve_step_args(full_row, steps, view["goal"])
                        resolved_pairs.append((full_row, resolved))
                    except Exception as exc:
                        await run_in_threadpool(
                            store.update_step_state,
                            wf_id,
                            uid,
                            step["step_id"],
                            "failed",
                            error_message=str(exc),
                        )
                        prep_failed = True
                if prep_failed:
                    continue

                outcomes = await asyncio.gather(
                    *(
                        _execute_read_with_retry(wf_id, uid_obj, full_step, r_args, wf_sem)
                        for full_step, r_args in resolved_pairs
                    )
                )
                for (full_step, _), (out_status, summary, err) in zip(resolved_pairs, outcomes, strict=True):
                    if out_status == "already_claimed":
                        continue
                    await run_in_threadpool(
                        store.update_step_state,
                        wf_id,
                        uid,
                        full_step["step_id"],
                        out_status,
                        result_summary=summary,
                        error_message=err,
                    )
                continue

            # Write step: pause for explicit single-use, user-bound confirmation; never execute here!
            next_write = write_candidates[0]
            try:
                full_row = await run_in_threadpool(
                    store.get_workflow_step_record, wf_id, uid, next_write["step_id"]
                )
                resolved_write_args = _resolve_step_args(full_row, steps, view["goal"])
            except Exception as exc:
                await run_in_threadpool(
                    store.update_step_state,
                    wf_id,
                    uid,
                    next_write["step_id"],
                    "failed",
                    error_message=str(exc),
                )
                continue

            approval_id = await run_in_threadpool(
                pending.reserve,
                uid_obj,
                "workflow_action",
                {
                    "workflow_id": wf_id,
                    "step_id": next_write["step_id"],
                    "action": next_write["action"],
                    "args": resolved_write_args,
                    "idempotency_key": next_write["idempotency_key"],
                },
            )
            await run_in_threadpool(
                store.update_step_state,
                wf_id,
                uid,
                next_write["step_id"],
                "awaiting_approval",
                approval_id=approval_id,
            )
            await run_in_threadpool(
                store.update_workflow_state,
                wf_id,
                uid,
                "awaiting_approval",
                active_approval_id=approval_id,
                waiting_step_id=next_write["step_id"],
            )
            break
    except Exception as exc:
        logger.exception("Workflow execution error (%s)", type(exc).__name__)
        await run_in_threadpool(
            store.update_workflow_state,
            wf_id,
            uid,
            "failed",
            error_summary="Workflow halted due to an unexpected error",
        )
    return await run_in_threadpool(store.get_workflow_with_steps, wf_id, uid)


async def _finalize_cancelled(wf_id: str, uid: str) -> None:
    view = await run_in_threadpool(store.get_workflow_with_steps, wf_id, uid)
    has_uncertain = any(s["status"] == "uncertain" for s in view["steps"])
    has_completed_write = any(s["status"] == "succeeded" and s["mode"] == "write" for s in view["steps"])
    for s in view["steps"]:
        if s["status"] in ("pending", "awaiting_approval"):
            await run_in_threadpool(
                store.update_step_state,
                wf_id,
                uid,
                s["step_id"],
                "cancelled",
                error_message="Cancelled by user",
                clear_approval=True,
            )
    final_status = "uncertain" if has_uncertain else "cancelled"
    summary = (
        "Cancelled remaining work; an in-flight step has an uncertain outcome — verify your connected app."
        if has_uncertain
        else (
            "Cancelled remaining work; an in-flight write completed before cancellation."
            if has_completed_write
            else "Cancelled by user"
        )
    )
    await run_in_threadpool(
        store.update_workflow_state,
        wf_id,
        uid,
        final_status,
        error_summary=summary,
        clear_approval=True,
    )


async def approve_workflow_step(workflow_id: UUID | str, approval_id: UUID, user_id: UUID) -> dict[str, Any]:
    """Consume single-use approval, execute the write once without blind retries, and resume."""
    wf_id, uid = str(workflow_id), str(user_id)
    await run_in_threadpool(store.expire_if_needed, wf_id, uid)
    view = await run_in_threadpool(store.get_workflow_with_steps, wf_id, uid)
    if view["status"] == "expired":
        raise HTTPException(400, "Workflow expired")
    if view["cancel_requested"] or view["status"] == "cancelled":
        raise HTTPException(409, "Workflow was cancelled")

    # Single-use, expiring, user-bound consumption from pending_requests
    op = await run_in_threadpool(pending.consume, user_id, "workflow_action", approval_id)
    if op.get("workflow_id") != wf_id:
        raise HTTPException(400, "Approval does not belong to this workflow")

    step_id = str(op["step_id"])
    # Idempotency guard: only execute if awaiting_approval and attempts == 0 (never blindly retry writes)
    claimed = await run_in_threadpool(
        store.claim_step_attempt,
        wf_id,
        uid,
        step_id,
        allowed_statuses=("awaiting_approval",),
        max_attempts=1,
    )
    if not claimed:
        raise HTTPException(409, "Workflow step already executed or no longer awaiting approval")

    action = str(op["action"])
    args = validate_strict_schema(get_tool_spec(action), op["args"])
    await run_in_threadpool(
        store.update_workflow_state,
        wf_id,
        uid,
        "running",
        clear_approval=True,
        release_lease=False,
    )

    try:
        await run_in_threadpool(_verify_connector_ready, user_id, action)
        raw = await run_in_threadpool(execute_tool, GoogleService(user_id), action, args)
        summary = summarize_verified_result(action, raw)
        summary["reply"] = DONE_REPLIES.get(action, "Done.")
        await run_in_threadpool(
            store.update_step_state,
            wf_id,
            uid,
            step_id,
            "succeeded",
            result_summary=summary,
            clear_approval=True,
        )
    except (TimeoutError, httpx.TimeoutException):
        # Ambiguous write timeout: never retry blindly or claim success!
        msg = (
            f"Write step '{action}' timed out waiting for confirmation; "
            "verify your connected app before retrying to avoid duplicate changes."
        )
        await run_in_threadpool(
            store.update_step_state,
            wf_id,
            uid,
            step_id,
            "uncertain",
            error_message=msg,
            clear_approval=True,
        )
        await run_in_threadpool(
            store.update_workflow_state,
            wf_id,
            uid,
            "uncertain",
            error_summary=msg,
            clear_approval=True,
        )
        return await run_in_threadpool(store.get_workflow_with_steps, wf_id, uid)
    except HTTPException as exc:
        await run_in_threadpool(
            store.update_step_state,
            wf_id,
            uid,
            step_id,
            "failed",
            error_message=str(exc.detail),
            clear_approval=True,
        )
        await run_in_threadpool(
            store.update_workflow_state,
            wf_id,
            uid,
            "failed",
            error_summary=str(exc.detail),
            clear_approval=True,
        )
        return await run_in_threadpool(store.get_workflow_with_steps, wf_id, uid)
    except Exception as exc:
        logger.warning("Approved write step %s failed (%s)", action, type(exc).__name__)
        msg = f"Provider write failed ({type(exc).__name__})"
        await run_in_threadpool(
            store.update_step_state,
            wf_id,
            uid,
            step_id,
            "failed",
            error_message=msg,
            clear_approval=True,
        )
        await run_in_threadpool(
            store.update_workflow_state,
            wf_id,
            uid,
            "failed",
            error_summary=msg,
            clear_approval=True,
        )
        return await run_in_threadpool(store.get_workflow_with_steps, wf_id, uid)

    if await run_in_threadpool(store.is_cancel_requested, wf_id, uid):
        await _finalize_cancelled(wf_id, uid)
        return await run_in_threadpool(store.get_workflow_with_steps, wf_id, uid)

    # Clear active lease cleanly and run remaining steps (if any)
    await run_in_threadpool(store.update_workflow_state, wf_id, uid, "running", clear_approval=True)
    return await run_workflow(wf_id, uid)


async def reject_workflow_step(workflow_id: UUID | str, approval_id: UUID, user_id: UUID) -> dict[str, Any]:
    wf_id, uid = str(workflow_id), str(user_id)
    view = await run_in_threadpool(store.get_workflow_with_steps, wf_id, uid)
    op = await run_in_threadpool(pending.consume, user_id, "workflow_action", approval_id)
    if op.get("workflow_id") != wf_id:
        raise HTTPException(400, "Approval does not belong to this workflow")

    step_id = str(op["step_id"])
    await run_in_threadpool(
        store.update_step_state,
        wf_id,
        uid,
        step_id,
        "cancelled",
        error_message="Rejected by user",
        clear_approval=True,
    )
    for s in view["steps"]:
        if s["status"] == "pending":
            await run_in_threadpool(
                store.update_step_state,
                wf_id,
                uid,
                s["step_id"],
                "skipped",
                error_message="Skipped after prior step rejection",
            )
    await run_in_threadpool(
        store.update_workflow_state,
        wf_id,
        uid,
        "cancelled",
        error_summary="Action rejected by user",
        clear_approval=True,
    )
    return await run_in_threadpool(store.get_workflow_with_steps, wf_id, uid)


async def cancel_workflow(workflow_id: UUID | str, user_id: UUID) -> dict[str, Any]:
    wf_id, uid = str(workflow_id), str(user_id)
    view = await run_in_threadpool(store.get_workflow_with_steps, wf_id, uid)
    if view["status"] in store.WORKFLOW_TERMINAL_STATES:
        return view

    await run_in_threadpool(store.set_cancel_requested, wf_id, uid)
    if view.get("active_approval_id"):
        try:
            await run_in_threadpool(
                pending.consume,
                user_id,
                "workflow_action",
                UUID(str(view["active_approval_id"])),
            )
        except HTTPException:
            pass

    in_flight = any(s["status"] == "running" for s in view["steps"])
    for s in view["steps"]:
        if s["status"] in ("pending", "awaiting_approval"):
            await run_in_threadpool(
                store.update_step_state,
                wf_id,
                uid,
                s["step_id"],
                "cancelled",
                error_message="Cancelled by user",
                clear_approval=True,
            )

    if in_flight:
        # Leave workflow status reflecting cancellation pending completion of in-flight call
        await run_in_threadpool(
            store.update_workflow_state,
            wf_id,
            uid,
            "running",
            error_summary="Cancellation requested while an in-flight provider request completes",
            release_lease=False,
            clear_approval=True,
        )
    else:
        await run_in_threadpool(
            store.update_workflow_state,
            wf_id,
            uid,
            "cancelled",
            error_summary="Cancelled by user",
            clear_approval=True,
        )
    return await run_in_threadpool(store.get_workflow_with_steps, wf_id, uid)
