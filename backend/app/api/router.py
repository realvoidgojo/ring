from fastapi import APIRouter, Depends
from app.api.deps import get_current_user

from app.api.routes import (
    assistant,
    auth,
    brief,
    calendar,
    context,
    conversations,
    google_auth,
    google_tasks,
    memory,
    notes,
    notion_auth,
    reminders,
    tasks,
)

public_router = APIRouter(prefix="/api")
public_router.include_router(auth.public_router, tags=["auth"])

api_router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])
api_router.include_router(conversations.router, tags=["conversations"])
api_router.include_router(context.router, tags=["context"])
api_router.include_router(tasks.router, tags=["tasks"])
api_router.include_router(reminders.router, tags=["reminders"])
api_router.include_router(memory.router, tags=["memory"])
api_router.include_router(google_auth.router, tags=["google-auth"])
api_router.include_router(google_tasks.router, tags=["google-tasks"])
api_router.include_router(calendar.router, tags=["calendar"])
api_router.include_router(auth.router, tags=["auth"])
api_router.include_router(notes.router, tags=["notes"])
api_router.include_router(notion_auth.router, tags=["notion-auth"])
api_router.include_router(brief.router, tags=["brief"])
api_router.include_router(assistant.router, tags=["assistant"])
