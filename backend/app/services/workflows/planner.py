"""Bounded DAG plan validation reusing Ring's typed tool registry and policy checks."""
from __future__ import annotations

from collections import deque
from datetime import datetime, timezone
import re
from typing import Any

from pydantic import BaseModel, Field

from app.services import references
from app.services.assistant.planning import (
    Plan,
    matches_personal_request,
    normalize_spoken_emails,
)
from app.services.assistant.registry import (
    ToolValidationError,
    check_argument_structure,
    get_tool_spec,
    validate_strict_schema,
)

MAX_WORKFLOW_STEPS = 8


class WorkflowPlanError(ValueError):
    """Raised when a workflow plan violates bounds, DAG structure, schema, or policy."""


class WorkflowStepInput(BaseModel):
    id: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_-]+$")
    action: str = Field(min_length=1, max_length=64)
    args: dict[str, Any] = Field(default_factory=dict)
    depends_on: list[str] = Field(default_factory=list, max_length=MAX_WORKFLOW_STEPS)


class WorkflowCreateInput(BaseModel):
    goal: str = Field(min_length=1, max_length=1000)
    steps: list[WorkflowStepInput] = Field(min_length=1, max_length=MAX_WORKFLOW_STEPS)


def validate_workflow_plan(
    payload: WorkflowCreateInput,
    *,
    user_email: str = "",
) -> list[dict[str, Any]]:
    """Validate bounds, DAG acyclicity, typed argument schemas, and safety policies."""
    steps = payload.steps
    if len(steps) > MAX_WORKFLOW_STEPS:
        raise WorkflowPlanError(f"Workflow exceeds max step bound ({MAX_WORKFLOW_STEPS})")

    seen_ids: set[str] = set()
    by_id: dict[str, WorkflowStepInput] = {}
    for step in steps:
        if step.id in seen_ids:
            raise WorkflowPlanError(f"Duplicate step id: {step.id}")
        seen_ids.add(step.id)
        by_id[step.id] = step

    # Verify dependency references and detect cycles (Kahn's algorithm)
    in_degree: dict[str, int] = {s.id: 0 for s in steps}
    dependents: dict[str, list[str]] = {s.id: [] for s in steps}
    for step in steps:
        seen_deps: set[str] = set()
        for dep in step.depends_on:
            if dep == step.id:
                raise WorkflowPlanError(f"Step {step.id} cannot depend on itself")
            if dep not in by_id:
                raise WorkflowPlanError(f"Step {step.id} references unknown dependency {dep}")
            if dep not in seen_deps:
                seen_deps.add(dep)
                in_degree[step.id] += 1
                dependents[dep].append(step.id)

    queue = deque(s.id for s in steps if in_degree[s.id] == 0)
    topo_order: list[str] = []
    while queue:
        current = queue.popleft()
        topo_order.append(current)
        for nxt in dependents[current]:
            in_degree[nxt] -= 1
            if in_degree[nxt] == 0:
                queue.append(nxt)

    if len(topo_order) != len(steps):
        raise WorkflowPlanError("Workflow plan contains a dependency cycle")

    # Validate each step against the single-source TOOL_REGISTRY and policy checks
    ordered_steps: list[dict[str, Any]] = []
    trusted_sources = [payload.goal]
    if user_email:
        trusted_sources.append(user_email)

    for order_idx, step_id in enumerate(topo_order):
        step = by_id[step_id]
        try:
            spec = get_tool_spec(step.action)
            args = check_argument_structure(spec, step.args)
        except ToolValidationError as exc:
            raise WorkflowPlanError(str(exc)) from exc

        if spec.requires_explicit_personal_intent:
            if not matches_personal_request(spec.name, [payload.goal]):
                raise WorkflowPlanError(f"Goal does not explicitly authorize {spec.name}")

        if spec.name == "reminder_create":
            try:
                when = datetime.fromisoformat(args.get("remind_at", "").replace("Z", "+00:00"))
                if not when.tzinfo or when <= datetime.now(timezone.utc):
                    raise ValueError
            except ValueError as exc:
                raise WorkflowPlanError("reminder_create requires a future RFC3339 remind_at with timezone") from exc

        for fname in spec.field_names:
            if fname in spec.allow_empty_fields:
                continue
            if not args.get(fname, "").strip():
                raise WorkflowPlanError(f"Missing required argument {spec.name}.{fname}")

        if "to" in args:
            pattern = r"(?<![\w@.+-])" + re.escape(args["to"]) + r"(?![\w@+-]|\.\w)"
            if not any(
                re.search(pattern, src, re.I) or re.search(pattern, normalize_spoken_emails(src), re.I)
                for src in trusted_sources
            ):
                raise WorkflowPlanError("Recipient address must come from the user's goal or account")
            if not re.fullmatch(r"[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+", args["to"]):
                raise WorkflowPlanError("Invalid recipient email format")

        if "start" in args:
            try:
                start = datetime.fromisoformat(args["start"].replace("Z", "+00:00"))
                end = datetime.fromisoformat(args["end"].replace("Z", "+00:00"))
            except ValueError as exc:
                raise WorkflowPlanError("Calendar start/end must be valid RFC3339 datetimes") from exc
            if not start.tzinfo or not end.tzinfo or end <= start:
                raise WorkflowPlanError("Calendar end time must be after start time with timezone")

        if "id" in args and not step.depends_on:
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,256}", args["id"]):
                raise WorkflowPlanError(f"Step {step.id} requires a valid id or an upstream discovery step")

        validated_args = validate_strict_schema(spec, args)
        ordered_steps.append(
            {
                "step_id": step.id,
                "step_order": order_idx,
                "action": spec.name,
                "args": validated_args,
                "depends_on": list(dict.fromkeys(step.depends_on)),
                "mode": spec.mode,
                "category": spec.category,
                "requires_confirmation": spec.requires_confirmation,
                "needs_reference_id": "id" in spec.field_names,
            }
        )
    return ordered_steps
