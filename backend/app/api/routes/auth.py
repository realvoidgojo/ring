from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.api.deps import get_current_user_id
from app.core.config import settings

from app.services.google_service import SCOPES

router = APIRouter(prefix="/auth")

class TokenSyncRequest(BaseModel):
    provider_token: str
    provider_refresh_token: str | None = None

@router.post("/sync_tokens")
def sync_tokens(
    req: TokenSyncRequest,
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """
    Endpoint called by the frontend immediately after a successful Supabase Google OAuth login.
    Syncs the provider tokens to the backend database.
    """
    if user_id == uuid.UUID("00000000-0000-0000-0000-000000000000"):
        raise HTTPException(status_code=401, detail="Cannot sync tokens for guest user")

    # Prepare token data for Supabase
    token_data = {
        "access_token": req.provider_token,
        "token_uri": "https://oauth2.googleapis.com/token",
        "client_id": settings.google_client_id or "",
        "client_secret": settings.google_client_secret or "",
        "scopes": SCOPES,
        "expiry": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
        "enabled_calendar": 1,
        "enabled_mail": 1,
        "enabled_drive": 1
    }
    
    if req.provider_refresh_token:
        token_data["refresh_token"] = req.provider_refresh_token

    try:
        from app.services.supabase_service import SupabaseService
        SupabaseService.sync_google_token(str(user_id), token_data)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to sync tokens via Supabase SDK: {str(e)}")

class ProfileUpdate(BaseModel):
    display_name: str

@router.get("/profile")
def get_profile(user_id: uuid.UUID = Depends(get_current_user_id)):
    from app.services.supabase_service import SupabaseService
    profile = SupabaseService.get_by_id("profiles", str(user_id), "user_id")
    return profile or {"user_id": str(user_id), "display_name": None, "onboarded": False}

@router.post("/profile")
def update_profile(
    payload: ProfileUpdate,
    user_id: uuid.UUID = Depends(get_current_user_id)
):
    from app.services.supabase_service import SupabaseService
    data = {
        "user_id": str(user_id),
        "display_name": payload.display_name,
        "onboarded": True,
        "updated_at": datetime.now(timezone.utc).isoformat()
    }
    SupabaseService.upsert("profiles", data)
    return {"ok": True, "display_name": payload.display_name}
