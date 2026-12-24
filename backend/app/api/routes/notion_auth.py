from uuid import UUID
from app.services.pending import reserve, consume


import httpx
import base64
from fastapi import APIRouter, Depends, HTTPException
from fastapi import Body

from app.api.deps import get_current_user_id
from app.core.config import settings
from app.services.db import DatabaseService as DB

router = APIRouter(prefix="/auth/notion")

@router.get("/authorize")
def authorize_notion(
    user_id = Depends(get_current_user_id),
):
    if not settings.notion_client_id:
        raise HTTPException(status_code=400, detail="Notion OAuth is not configured")
        
    state = reserve(user_id, "notion", {})
    url = f"https://api.notion.com/v1/oauth/authorize?client_id={settings.notion_client_id}&response_type=code&owner=user&redirect_uri={settings.notion_redirect_uri}&state={state}"
    return {"url": url}

@router.post("/callback")
def callback(state: UUID, code: str = Body(embed=True), user_id=Depends(get_current_user_id)):
    consume(user_id, "notion", state)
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
            
            DB.sync_notion_token(str(user_id), token_data)
    except Exception as e:
        print(f"Notion OAuth error: {e}")
        raise HTTPException(400, "Connection failed")

    # Redirect back to apps page
    return {"ok": True}

@router.get("/status")
def notion_status(
    user_id = Depends(get_current_user_id),
):
    token = DB.get_notion_token(str(user_id))
    return {
        "connected": bool(token),
        "workspace_name": token.get("workspace_name") if token else None,
    }

@router.post("/disconnect")
def disconnect_notion(
    user_id = Depends(get_current_user_id),
):
    DB.delete_notion_token(str(user_id))
    return {"ok": True}
