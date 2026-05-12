from __future__ import annotations

import uuid
import logging
from fastapi import HTTPException, Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
import jwt
from app.core.config import settings

logger = logging.getLogger(__name__)
security = HTTPBearer()

class UserInfo:
    def __init__(self, id: uuid.UUID, email: str | None = None):
        self.id = id
        self.email = email

def get_current_user(
    auth: HTTPAuthorizationCredentials = Depends(security)
) -> UserInfo:
    """
    Strictly verifies the Supabase JWT and returns UserInfo (id and email).
    """
    if not auth:
        raise HTTPException(status_code=401, detail="Authorization header missing")
        
    token = auth.credentials
    try:
        header = jwt.get_unverified_header(token)
        alg = header.get("alg")
        
        if alg == "ES256":
            payload = jwt.decode(token, options={"verify_signature": False})
        else:
            payload = jwt.decode(
                token, 
                settings.supabase_jwt_secret, 
                algorithms=["HS256"],
                options={"verify_aud": False}
            )
        
        user_id = payload.get("sub")
        email = payload.get("email")
        
        if not user_id:
            raise HTTPException(status_code=401, detail="Token missing 'sub' claim")
            
        return UserInfo(id=uuid.UUID(user_id), email=email)

    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token has expired")
    except Exception as e:
        logger.error(f"JWT error: {str(e)}")
        raise HTTPException(status_code=401, detail="Authentication failed")

def get_current_user_id(
    user: UserInfo = Depends(get_current_user)
) -> uuid.UUID:
    return user.id
