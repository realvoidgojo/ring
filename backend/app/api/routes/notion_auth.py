from __future__ import annotations

import httpx
import base64
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import RedirectResponse

from app.api.deps import get_current_user_id
from app.core.config import settings
from app.services.supabase_service import SupabaseService

router = APIRouter(prefix="/auth/notion")

@router.get("/authorize")
def authorize_notion(
    user_id = Depends(get_current_user_id),
):
    if not settings.notion_client_id:
        raise HTTPException(status_code=400, detail="Notion OAuth is not configured")
        
    url = f"https://api.notion.com/v1/oauth/authorize?client_id={settings.notion_client_id}&response_type=code&owner=user&redirect_uri={settings.notion_redirect_uri}&state={str(user_id)}"
    return {"url": url}

@router.get("/callback")
def notion_callback(
    code: str,
    state: str = None,
):
    from uuid import UUID
    try:
        user_id = UUID(state) if state else UUID("00000000-0000-0000-0000-000000000000")
    except:
        user_id = UUID("00000000-0000-0000-0000-000000000000")

    if not settings.notion_client_id or not settings.notion_client_secret:
        raise HTTPException(status_code=500, detail="Notion OAuth is not configured")

    # Exchange code for token
    auth_str = f"{settings.notion_client_id}:{settings.notion_client_secret}"
    b64_auth = base64.b64encode(auth_str.encode()).decode()

    headers = {
        "Authorization": f"Basic {b64_auth}",
        "Content-Type": "application/json",
    }
    
    body = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": settings.notion_redirect_uri
    }

    try:
        with httpx.Client() as client:
            resp = client.post("https://api.notion.com/v1/oauth/token", json=body, headers=headers)
            resp.raise_for_status()
            data = resp.json()
            
            # Extract only the keys present in our schema to avoid PGRST errors
            token_data = {
                "access_token": data.get("access_token"),
                "workspace_id": data.get("workspace_id"),
                "workspace_name": data.get("workspace_name"),
                "workspace_icon": data.get("workspace_icon"),
                "bot_id": data.get("bot_id"),
                "owner": data.get("owner"),
                "duplicated_template_id": data.get("duplicated_template_id"),
            }
            # Remove keys with None values in case they're missing
            token_data = {k: v for k, v in token_data.items() if v is not None}
            
            SupabaseService.sync_notion_token(str(user_id), token_data)
    except Exception as e:
        print(f"Notion OAuth error: {e}")
        return RedirectResponse(url=f"{settings.frontend_origin}/dashboard/apps?status=error")

    # Redirect back to apps page
    return RedirectResponse(url=f"{settings.frontend_origin}/dashboard/apps?status=success")

@router.get("/status")
def notion_status(
    user_id = Depends(get_current_user_id),
):
    token = SupabaseService.get_notion_token(str(user_id))
    return {
        "connected": bool(token),
        "workspace_name": token.get("workspace_name") if token else None,
    }

@router.post("/disconnect")
def disconnect_notion(
    user_id = Depends(get_current_user_id),
):
    SupabaseService.delete_notion_token(str(user_id))
    return {"ok": True}
