import secrets
from uuid import UUID
from app.services.pending import reserve, consume


from fastapi import APIRouter, Depends
from fastapi import Body

from app.api.deps import get_current_user_id
from app.services.google_service import GoogleService

router = APIRouter(prefix="/auth/google")

@router.get("/authorize")
def authorize_google(
    user_id = Depends(get_current_user_id),
):
    google_service = GoogleService(user_id)
    verifier = secrets.token_urlsafe(64)
    state = reserve(user_id, "google", {"verifier": verifier})
    return {"url": google_service.get_auth_url(state, verifier)}

@router.post("/callback")
def callback(state: UUID, code: str = Body(embed=True), user_id=Depends(get_current_user_id)):
    session = consume(user_id, "google", state)
    google_service = GoogleService(user_id)
    google_service.handle_callback(code, session["verifier"])

    # Redirect back to apps page
    return {"ok": True}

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
    from app.services.db import DatabaseService as DB
    DB.delete("google_tokens", str(user_id), "user_id")
    return {"ok": True}

