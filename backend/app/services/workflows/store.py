"""PostgreSQL persistence, legal state transitions, and atomic lease locking for workflows."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from psycopg.types.json import Jsonb

from app.services.db import DatabaseService as DB

WORKFLOW_TERMINAL_STATES = {"succeeded", "failed", "cancelled", "expired", "uncertain"}

LEGAL_WORKFLOW_TRANSITIONS: dict[str, set[str]] = {
    "queued": {"running", "awaiting_approval", "cancelled", "expired", "failed"},
    "running": {"running", "awaiting_approval", "succeeded", "failed", "cancelled", "expired", "uncertain"},
    "awaiting_approval": {"running", "succeeded", "failed", "cancelled", "expired", "uncertain"},
    "succeeded": set(),
    "failed": set(),
    "cancelled": set(),
    "expired": set(),
    "uncertain": set(),
}


def assert_legal_transition(current_status: str, next_status: str) -> None:
    if next_status == current_status:
        return
    allowed = LEGAL_WORKFLOW_TRANSITIONS.get(current_status, set())
    if next_status not in allowed:
        raise RuntimeError(f"Illegal workflow transition: {current_status} -> {next_status}")


def create_workflow_records(user_id: UUID, goal: str, steps: list[dict[str, Any]]) -> dict[str, Any]:
    wf_id = str(uuid4())
    uid = str(user_id)
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(hours=24)

    wf_rows = DB.query(
        """
        INSERT INTO workflows (id, user_id, status, goal, plan, expires_at, created_at, updated_at)
        VALUES (%s, %s, 'queued', %s, %s, %s, %s, %s)
        RETURNING *
        """,
        (wf_id, uid, goal, Jsonb(steps), expires_at, now, now),
    )
    wf = wf_rows[0]

    step_rows: list[dict[str, Any]] = []
    for step in steps:
        inserted = DB.query(
            """
            INSERT INTO workflow_steps (
                workflow_id, step_id, user_id, step_order, action, args, depends_on,
                mode, idempotency_key, status, attempts, created_at, updated_at
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, 'pending', 0, %s, %s)
            RETURNING *
            """,
            (
                wf_id,
                step["step_id"],
                uid,
                step["step_order"],
                step["action"],
                Jsonb(step["args"]),
                step["depends_on"],
                step["mode"],
                f"{wf_id}:{step['step_id']}",
                now,
                now,
            ),
        )
        step_rows.append(inserted[0])

    return format_workflow_view(wf, step_rows)


def expire_if_needed(workflow_id: str, user_id: str) -> None:
    now = datetime.now(timezone.utc)
    expired = DB.query(
        """
        UPDATE workflows
        SET status = 'expired', lease_owner = NULL, lease_expires_at = NULL,
            active_approval_id = NULL, waiting_step_id = NULL, updated_at = %s
        WHERE id = %s AND user_id = %s
          AND status IN ('queued', 'running', 'awaiting_approval')
          AND expires_at <= %s
        RETURNING id
        """,
        (now, workflow_id, user_id, now),
    )
    if expired:
        DB.execute(
            """
            UPDATE workflow_steps
            SET status = 'skipped', updated_at = %s
            WHERE workflow_id = %s AND user_id = %s AND status IN ('pending', 'awaiting_approval')
            """,
            (now, workflow_id, user_id),
        )


def get_workflow_with_steps(workflow_id: UUID | str, user_id: UUID | str) -> dict[str, Any]:
    wf_id, uid = str(workflow_id), str(user_id)
    expire_if_needed(wf_id, uid)
    wf_rows = DB.query("SELECT * FROM workflows WHERE id = %s AND user_id = %s", (wf_id, uid))
    if not wf_rows:
        raise HTTPException(404, "Workflow not found")
    steps = DB.query(
        "SELECT * FROM workflow_steps WHERE workflow_id = %s AND user_id = %s ORDER BY step_order ASC",
        (wf_id, uid),
    )
    return format_workflow_view(wf_rows[0], steps)


def list_user_workflows(user_id: UUID | str, limit: int = 20) -> list[dict[str, Any]]:
    rows = DB.query(
        "SELECT * FROM workflows WHERE user_id = %s ORDER BY created_at DESC LIMIT %s",
        (str(user_id), limit),
    )
    out: list[dict[str, Any]] = []
    for wf in rows:
        steps = DB.query(
            "SELECT * FROM workflow_steps WHERE workflow_id = %s AND user_id = %s ORDER BY step_order ASC",
            (wf["id"], str(user_id)),
        )
        out.append(format_workflow_view(wf, steps))
    return out


def acquire_workflow_lease(
    workflow_id: str,
    user_id: str,
    worker_id: str,
    lease_seconds: int = 60,
) -> dict[str, Any] | None:
    """Atomically claim a queued or stale-leased running workflow without duplicate execution."""
    now = datetime.now(timezone.utc)
    lease_until = now + timedelta(seconds=lease_seconds)
    rows = DB.query(
        """
        UPDATE workflows
        SET status = 'running',
            lease_owner = %s,
            lease_expires_at = %s,
            updated_at = %s
        WHERE id = %s
          AND user_id = %s
          AND status IN ('queued', 'running')
          AND cancel_requested = false
          AND expires_at > %s
          AND (lease_owner IS NULL OR lease_expires_at < %s)
        RETURNING *
        """,
        (worker_id, lease_until, now, workflow_id, user_id, now, now),
    )
    return rows[0] if rows else None


def recover_interrupted_steps(workflow_id: str, user_id: str) -> bool:
    """Safely recover steps interrupted by a prior worker crash after stale lease takeover.

    Safe reads below max attempts reset to pending; writes with attempts >= 1 become uncertain
    so non-idempotent writes are never blindly retried after a crash.
    Returns True if any interrupted write became uncertain.
    """
    now = datetime.now(timezone.utc)
    DB.execute(
        """
        UPDATE workflow_steps
        SET status = 'pending', updated_at = %s
        WHERE workflow_id = %s AND user_id = %s AND status = 'running' AND mode = 'read'
        """,
        (now, workflow_id, user_id),
    )
    uncertain_writes = DB.query(
        """
        UPDATE workflow_steps
        SET status = 'uncertain',
            error_message = 'Process restarted while write was in flight; verify your connected app before retrying.',
            updated_at = %s
        WHERE workflow_id = %s AND user_id = %s AND status = 'running' AND mode = 'write'
        RETURNING step_id
        """,
        (now, workflow_id, user_id),
    )
    return bool(uncertain_writes)


def get_workflow_step_record(workflow_id: str, user_id: str, step_id: str) -> dict[str, Any]:
    rows = DB.query(
        "SELECT * FROM workflow_steps WHERE workflow_id = %s AND user_id = %s AND step_id = %s",
        (workflow_id, user_id, step_id),
    )
    if not rows:
        raise HTTPException(404, "Workflow step not found")
    return rows[0]


def increment_step_attempt(workflow_id: str, user_id: str, step_id: str) -> None:
    DB.execute(
        "UPDATE workflow_steps SET attempts = attempts + 1, updated_at = %s "
        "WHERE workflow_id = %s AND user_id = %s AND step_id = %s",
        (datetime.now(timezone.utc), workflow_id, user_id, step_id),
    )


def set_cancel_requested(workflow_id: str, user_id: str) -> None:
    DB.execute(
        "UPDATE workflows SET cancel_requested = true, updated_at = %s WHERE id = %s AND user_id = %s",
        (datetime.now(timezone.utc), workflow_id, user_id),
    )


def claim_step_attempt(
    workflow_id: str,
    user_id: str,
    step_id: str,
    *,
    allowed_statuses: tuple[str, ...] = ("pending",),
    max_attempts: int | None = None,
) -> dict[str, Any] | None:
    """Atomically transition a step to running and increment its attempts counter."""
    now = datetime.now(timezone.utc)
    if max_attempts is not None:
        rows = DB.query(
            """
            UPDATE workflow_steps
            SET status = 'running', attempts = attempts + 1, updated_at = %s
            WHERE workflow_id = %s AND user_id = %s AND step_id = %s
              AND status = ANY(%s) AND attempts < %s
            RETURNING *
            """,
            (now, workflow_id, user_id, step_id, list(allowed_statuses), max_attempts),
        )
    else:
        rows = DB.query(
            """
            UPDATE workflow_steps
            SET status = 'running', attempts = attempts + 1, updated_at = %s
            WHERE workflow_id = %s AND user_id = %s AND step_id = %s
              AND status = ANY(%s)
            RETURNING *
            """,
            (now, workflow_id, user_id, step_id, list(allowed_statuses)),
        )
    return rows[0] if rows else None


def recover_interrupted_steps(workflow_id: str, user_id: str) -> bool:
    """Safely recover steps interrupted by a prior worker crash after stale lease takeover.

    Safe reads below max attempts reset to pending; writes with attempts >= 1 become uncertain
    so non-idempotent writes are never blindly retried after a crash.
    Returns True if any interrupted write became uncertain.
    """
    now = datetime.now(timezone.utc)
    DB.execute(
        """
        UPDATE workflow_steps
        SET status = 'pending', updated_at = %s
        WHERE workflow_id = %s AND user_id = %s AND status = 'running' AND mode = 'read'
        """,
        (now, workflow_id, user_id),
    )
    uncertain_writes = DB.query(
        """
        UPDATE workflow_steps
        SET status = 'uncertain',
            error_message = 'Process restarted while write was in flight; verify your connected app before retrying.',
            updated_at = %s
        WHERE workflow_id = %s AND user_id = %s AND status = 'running' AND mode = 'write'
        RETURNING step_id
        """,
        (now, workflow_id, user_id),
    )
    return bool(uncertain_writes)


def get_workflow_step_record(workflow_id: str, user_id: str, step_id: str) -> dict[str, Any]:
    rows = DB.query(
        "SELECT * FROM workflow_steps WHERE workflow_id = %s AND user_id = %s AND step_id = %s",
        (workflow_id, user_id, step_id),
    )
    if not rows:
        raise HTTPException(404, "Workflow step not found")
    return rows[0]


def increment_step_attempt(workflow_id: str, user_id: str, step_id: str) -> None:
    DB.execute(
        "UPDATE workflow_steps SET attempts = attempts + 1, updated_at = %s "
        "WHERE workflow_id = %s AND user_id = %s AND step_id = %s",
        (datetime.now(timezone.utc), workflow_id, user_id, step_id),
    )


def set_cancel_requested(workflow_id: str, user_id: str) -> None:
    DB.execute(
        "UPDATE workflows SET cancel_requested = true, updated_at = %s WHERE id = %s AND user_id = %s",
        (datetime.now(timezone.utc), workflow_id, user_id),
    )


def update_step_state(
    workflow_id: str,
    user_id: str,
    step_id: str,
    status: str,
    *,
    result_summary: dict[str, Any] | None = None,
    error_message: str | None = None,
    approval_id: str | None = None,
    clear_approval: bool = False,
) -> None:
    now = datetime.now(timezone.utc)
    DB.execute(
        """
        UPDATE workflow_steps
        SET status = %s,
            result_summary = COALESCE(%s, result_summary),
            error_message = COALESCE(%s, error_message),
            approval_id = CASE WHEN %s THEN NULL ELSE COALESCE(%s, approval_id) END,
            updated_at = %s
        WHERE workflow_id = %s AND user_id = %s AND step_id = %s
        """,
        (
            status,
            Jsonb(result_summary) if result_summary is not None else None,
            error_message,
            clear_approval,
            approval_id,
            now,
            workflow_id,
            user_id,
            step_id,
        ),
    )


def update_workflow_state(
    workflow_id: str,
    user_id: str,
    status: str,
    *,
    active_approval_id: str | None = None,
    waiting_step_id: str | None = None,
    error_summary: str | None = None,
    release_lease: bool = True,
    clear_approval: bool = False,
) -> None:
    now = datetime.now(timezone.utc)
    DB.execute(
        """
        UPDATE workflows
        SET status = %s,
            active_approval_id = CASE WHEN %s THEN NULL ELSE COALESCE(%s, active_approval_id) END,
            waiting_step_id = CASE WHEN %s THEN NULL ELSE COALESCE(%s, waiting_step_id) END,
            error_summary = COALESCE(%s, error_summary),
            lease_owner = CASE WHEN %s THEN NULL ELSE lease_owner END,
            lease_expires_at = CASE WHEN %s THEN NULL ELSE lease_expires_at END,
            updated_at = %s
        WHERE id = %s AND user_id = %s
        """,
        (
            status,
            clear_approval,
            active_approval_id,
            clear_approval,
            waiting_step_id,
            error_summary,
            release_lease,
            release_lease,
            now,
            workflow_id,
            user_id,
        ),
    )


def is_cancel_requested(workflow_id: str, user_id: str) -> bool:
    rows = DB.query(
        "SELECT cancel_requested FROM workflows WHERE id = %s AND user_id = %s",
        (workflow_id, user_id),
    )
    return bool(rows and rows[0].get("cancel_requested"))


def format_workflow_view(wf: dict[str, Any], steps: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "id": wf["id"],
        "status": wf["status"],
        "goal": wf["goal"],
        "active_approval_id": wf.get("active_approval_id"),
        "waiting_step_id": wf.get("waiting_step_id"),
        "error_summary": wf.get("error_summary"),
        "cancel_requested": bool(wf.get("cancel_requested", False)),
        "expires_at": wf.get("expires_at"),
        "created_at": wf.get("created_at"),
        "updated_at": wf.get("updated_at"),
        "steps": [
            {
                "step_id": s["step_id"],
                "step_order": s["step_order"],
                "action": s["action"],
                "mode": s["mode"],
                "depends_on": list(s.get("depends_on") or []),
                "status": s["status"],
                "attempts": s.get("attempts", 0),
                "idempotency_key": s["idempotency_key"],
                "approval_id": s.get("approval_id"),
                "result_summary": s.get("result_summary"),
                "error_message": s.get("error_message"),
            }
            for s in steps
        ],
    }
