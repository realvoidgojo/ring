from fastapi import APIRouter

from app.api.routes import context, conversations, memory, reminders, tasks, ws, google_auth, notion_auth, google_tasks, calendar, auth, notes, brief, vapi

api_router = APIRouter(prefix="/api")
api_router.include_router(conversations.router, tags=["conversations"])
api_router.include_router(context.router, tags=["context"])
api_router.include_router(tasks.router, tags=["tasks"])
api_router.include_router(reminders.router, tags=["reminders"])
api_router.include_router(memory.router, tags=["memory"])
api_router.include_router(google_auth.router, tags=["google-auth"])
api_router.include_router(google_tasks.router, tags=["google-tasks"])
api_router.include_router(calendar.router, tags=["calendar"])
api_router.include_router(ws.router, tags=["websocket"])
api_router.include_router(auth.router, tags=["auth"])
api_router.include_router(notes.router, tags=["notes"])
api_router.include_router(notion_auth.router, tags=["notion-auth"])
api_router.include_router(brief.router, tags=["brief"])
api_router.include_router(vapi.router, tags=["vapi"])

