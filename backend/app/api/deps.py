from __future__ import annotations

from datetime import datetime, timedelta, timezone
import logging
import uuid

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt

from app.core.config import settings

logger = logging.getLogger(__name__)
security = HTTPBearer(auto_error=False)

TOKEN_ISSUER = "ring-api"
TOKEN_AUDIENCE = "ring-app"


class UserInfo:
    def __init__(self, id: uuid.UUID, email: str | None = None):
        self.id = id
        self.email = email


def create_access_token(user_id: uuid.UUID, email: str | None = None) -> str:
    if not settings.auth_secret:
        raise RuntimeError("AUTH_SECRET must be set to issue session tokens")
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "email": email,
        "iss": TOKEN_ISSUER,
        "aud": TOKEN_AUDIENCE,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=settings.auth_token_ttl_seconds)).timestamp()),
    }
    return jwt.encode(payload, settings.auth_secret, algorithm="HS256")


def get_current_user(
    request: Request,
    auth: HTTPAuthorizationCredentials | None = Depends(security),
) -> UserInfo:
    """Verify Ring HS256 JWT from Authorization header or HttpOnly session cookie."""
    token = auth.credentials if auth and auth.credentials else request.cookies.get(settings.session_cookie_name)
    if not token:
        raise HTTPException(status_code=401, detail="Authorization missing")

    if not settings.auth_secret:
        raise HTTPException(status_code=503, detail="Authentication unavailable")

    try:
        claims = jwt.decode(
            token,
            settings.auth_secret,
            algorithms=["HS256"],
            audience=TOKEN_AUDIENCE,
            issuer=TOKEN_ISSUER,
            options={"require": ["sub", "exp", "iat", "iss", "aud"]},
        )
        return UserInfo(uuid.UUID(claims["sub"]), claims.get("email"))
    except (jwt.InvalidTokenError, ValueError, KeyError):
        raise HTTPException(status_code=401, detail="Authentication failed")


def get_current_user_id(user: UserInfo = Depends(get_current_user)) -> uuid.UUID:
    return user.id
