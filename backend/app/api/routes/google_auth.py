from __future__ import annotations

from fastapi import APIRouter, Depends, Query, HTTPException
from fastapi.responses import RedirectResponse

from app.api.deps import get_current_user_id
from app.services.google_service import GoogleService
from app.core.config import settings

router = APIRouter(prefix="/auth/google")

@router.get("/authorize")
def authorize_google(
    user_id = Depends(get_current_user_id),
):
    google_service = GoogleService(user_id)
    return {"url": google_service.get_auth_url()}

@router.get("/callback")
def google_callback(
    code: str,
    state: str = None,
):
    from uuid import UUID
    try:
        user_id = UUID(state) if state else UUID("00000000-0000-0000-0000-000000000000")
    except:
        user_id = UUID("00000000-0000-0000-0000-000000000000")

    google_service = GoogleService(user_id)
    google_service.handle_callback(code)

    # Redirect back to apps page
    return RedirectResponse(url=f"{settings.frontend_origin}/dashboard/apps?status=success")

@router.get("/status")
def google_status(
    user_id = Depends(get_current_user_id),
):
    google_service = GoogleService(user_id)
    return google_service.get_status()

@router.post("/settings")
def update_google_settings(
    update: dict,
    user_id = Depends(get_current_user_id),
):
    google_service = GoogleService(user_id)
    google_service.update_settings(update)
    return {"ok": True}

@router.post("/disconnect")
def disconnect_google(
    user_id = Depends(get_current_user_id),
):
    from app.services.supabase_service import SupabaseService
    SupabaseService.delete("google_tokens", str(user_id), "user_id")
    return {"ok": True}

