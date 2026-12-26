"""Authenticated HTTP endpoints for durable multi-step workflows."""
from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from starlette.concurrency import run_in_threadpool

from app.api.deps import UserInfo, get_current_user, get_current_user_id
from app.services.workflows import engine, planner, store

router = APIRouter(prefix="/workflows")


@router.post("")
async def create_workflow(
    payload: planner.WorkflowCreateInput,
    user: UserInfo = Depends(get_current_user),
):
    try:
        steps = planner.validate_workflow_plan(payload, user_email=user.email or "")
    except planner.WorkflowPlanError as exc:
        raise HTTPException(422, str(exc)) from exc

    created = await run_in_threadpool(store.create_workflow_records, user.id, payload.goal, steps)
    return await engine.run_workflow(created["id"], user.id)


@router.get("")
async def list_workflows(
    limit: int = Query(default=20, ge=1, le=50),
    user_id: UUID = Depends(get_current_user_id),
):
    return await run_in_threadpool(store.list_user_workflows, user_id, limit)


@router.get("/{workflow_id}")
async def get_workflow(workflow_id: UUID, user_id: UUID = Depends(get_current_user_id)):
    return await run_in_threadpool(store.get_workflow_with_steps, workflow_id, user_id)


@router.post("/{workflow_id}/resume")
async def resume_workflow(workflow_id: UUID, user_id: UUID = Depends(get_current_user_id)):
    return await engine.run_workflow(workflow_id, user_id)


@router.post("/{workflow_id}/approve")
async def approve_workflow(
    workflow_id: UUID,
    approval_id: UUID = Body(embed=True),
    user_id: UUID = Depends(get_current_user_id),
):
    return await engine.approve_workflow_step(workflow_id, approval_id, user_id)


@router.post("/{workflow_id}/reject")
async def reject_workflow(
    workflow_id: UUID,
    approval_id: UUID = Body(embed=True),
    user_id: UUID = Depends(get_current_user_id),
):
    return await engine.reject_workflow_step(workflow_id, approval_id, user_id)


@router.post("/{workflow_id}/cancel")
async def cancel_workflow(workflow_id: UUID, user_id: UUID = Depends(get_current_user_id)):
    return await engine.cancel_workflow(workflow_id, user_id)
