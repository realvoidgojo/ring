from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_current_user_id
from app.schemas.drive_sources import ChatSources, DriveDocument, DriveFile, SourceSelection
from app.services.drive_sources import discover, document, read_sources, save_sources, stage

router = APIRouter()


@router.get("/drive/sources")
def search_sources(query: str = Query("", max_length=512),
                   page_token: str | None = Query(None, max_length=4096),
                   user_id: UUID = Depends(get_current_user_id)):
    return discover(user_id, query, page_token)


@router.post("/drive/sources", response_model=DriveDocument)
def register_source(body: DriveFile, user_id: UUID = Depends(get_current_user_id)):
    return stage(user_id, body.file_id)


@router.get("/drive/sources/{document_id}", response_model=DriveDocument)
def source_status(document_id: UUID, user_id: UUID = Depends(get_current_user_id)):
    return document(user_id, document_id)


@router.post("/drive/sources/{document_id}/refresh", response_model=DriveDocument)
def refresh_source(document_id: UUID, user_id: UUID = Depends(get_current_user_id)):
    return document(user_id, document_id, refresh=True)


@router.get("/conversations/{conversation_id}/sources", response_model=ChatSources)
def chat_sources(conversation_id: UUID, user_id: UUID = Depends(get_current_user_id)):
    return read_sources(user_id, conversation_id)


@router.put("/conversations/{conversation_id}/sources", response_model=ChatSources)
def replace_sources(conversation_id: UUID, body: SourceSelection, user_id: UUID = Depends(get_current_user_id)):
    save_sources(user_id, body, chat=conversation_id)
    return read_sources(user_id, conversation_id)
