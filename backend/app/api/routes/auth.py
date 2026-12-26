from __future__ import annotations

from datetime import datetime, timezone
import logging
import secrets
import uuid

from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
from google_auth_oauthlib.flow import Flow
from pydantic import BaseModel

from app.api.deps import create_access_token, get_current_user, get_current_user_id, UserInfo
from app.core.config import settings
from app.services.db import DatabaseService as DB
from app.services.pending import consume, reserve

logger = logging.getLogger(__name__)

LOGIN_SCOPES = [
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
]

public_router = APIRouter(prefix="/auth")
router = APIRouter(prefix="/auth")


def _login_flow(verifier: str) -> Flow:
    if not settings.google_client_id or not settings.google_client_secret:
        raise HTTPException(503, "Google OAuth is not configured")
    flow = Flow.from_client_config(
        client_config={
            "web": {
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                "token_uri": "https://oauth2.googleapis.com/token",
            }
        },
        scopes=LOGIN_SCOPES,
        code_verifier=verifier,
        autogenerate_code_verifier=False,
    )
    flow.redirect_uri = settings.google_login_redirect_uri
    return flow


@public_router.get("/config")
def auth_config():
    return {
        "google_login_enabled": bool(
            settings.google_client_id
            and settings.google_client_secret
            and settings.auth_secret
        )
    }


@public_router.get("/login/google")
def login_google():
    if not settings.auth_secret:
        raise HTTPException(503, "Authentication secret is not configured")
    verifier = secrets.token_urlsafe(64)
    flow = _login_flow(verifier)
    state = reserve(None, "login", {"verifier": verifier})
    auth_url, _ = flow.authorization_url(
        access_type="online",
        prompt="select_account",
        state=state,
    )
    return {"url": auth_url}


def _set_session_cookie(response: Response, token: str, request: Request) -> None:
    is_https = request.url.scheme == "https" or settings.frontend_origin.startswith("https://")
    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        max_age=settings.auth_token_ttl_seconds,
        httponly=True,
        secure=is_https,
        samesite="lax",
        path="/",
    )


@public_router.post("/login/google/callback")
def login_google_callback(
    request: Request,
    response: Response,
    state: uuid.UUID,
    code: str = Body(embed=True),
):
    if not settings.auth_secret:
        raise HTTPException(503, "Authentication secret is not configured")
    session = consume(None, "login", state)
    flow = _login_flow(session["verifier"])
    try:
        flow.fetch_token(code=code)
        raw_id_token = flow.credentials.id_token
        if not raw_id_token:
            raise ValueError("Missing Google ID token")
        claims = google_id_token.verify_oauth2_token(
            raw_id_token,
            google_requests.Request(),
            settings.google_client_id,
        )
        if not claims.get("email_verified") or not claims.get("sub") or not claims.get("email"):
            raise ValueError("Unverified Google account")
    except Exception as exc:
        logger.warning("Google login callback failed: %s", exc)
        raise HTTPException(401, "Google sign-in failed")

    rows = DB.query(
        """
        INSERT INTO users (google_sub, email, display_name, avatar_url)
        VALUES (%s, %s, %s, %s)
        ON CONFLICT (google_sub) DO UPDATE SET
          email = EXCLUDED.email,
          avatar_url = COALESCE(EXCLUDED.avatar_url, users.avatar_url),
          display_name = COALESCE(users.display_name, EXCLUDED.display_name),
          updated_at = now()
        RETURNING id, email, display_name, avatar_url, onboarded
        """,
        (
            claims["sub"],
            claims["email"],
            claims.get("name") or claims["email"].split("@")[0],
            claims.get("picture"),
        ),
    )
    user = rows[0]
    token = create_access_token(uuid.UUID(user["id"]), user["email"])
    _set_session_cookie(response, token, request)
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in": settings.auth_token_ttl_seconds,
        "user": user,
    }


@public_router.post("/logout")
def logout(response: Response):
    response.delete_cookie(key=settings.session_cookie_name, path="/")
    return {"ok": True}


@router.get("/session")
def get_session(current: UserInfo = Depends(get_current_user)):
    user = DB.get_by_id("users", str(current.id), "id")
    if not user:
        return {
            "user": {
                "id": str(current.id),
                "email": current.email,
                "display_name": None,
                "onboarded": False,
            }
        }
    return {
        "user": {
            "id": user["id"],
            "email": user.get("email"),
            "display_name": user.get("display_name"),
            "avatar_url": user.get("avatar_url"),
            "onboarded": bool(user.get("onboarded", False)),
        }
    }


@router.post("/refresh")
def refresh_session(
    request: Request,
    response: Response,
    current: UserInfo = Depends(get_current_user),
):
    token = create_access_token(current.id, current.email)
    _set_session_cookie(response, token, request)
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in": settings.auth_token_ttl_seconds,
    }


class ProfileUpdate(BaseModel):
    display_name: str


@router.get("/profile")
def get_profile(user_id: uuid.UUID = Depends(get_current_user_id)):
    user = DB.get_by_id("users", str(user_id), "id")
    if not user:
        return {"user_id": str(user_id), "display_name": None, "onboarded": False}
    return {
        "user_id": user["id"],
        "email": user.get("email"),
        "display_name": user.get("display_name"),
        "avatar_url": user.get("avatar_url"),
        "onboarded": bool(user.get("onboarded", False)),
    }


@router.post("/profile")
def update_profile(
    payload: ProfileUpdate,
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    DB.update(
        "users",
        str(user_id),
        {
            "display_name": payload.display_name,
            "onboarded": True,
            "updated_at": datetime.now(timezone.utc),
        },
        id_col="id",
    )
    return {"ok": True, "display_name": payload.display_name}
