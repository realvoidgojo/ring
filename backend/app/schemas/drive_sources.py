from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, computed_field


class DriveFile(BaseModel):
    file_id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,256}$")


class DriveDocument(DriveFile):
    id: UUID
    name: str
    mime_type: str
    web_link: str | None
    modified_time: datetime
    status: str
    error: str | None
    indexed_at: datetime | None

    @computed_field
    @property
    def label(self) -> str:
        from app.services.document_parsers.registry import FORMATS
        fmt = FORMATS.get(self.mime_type)
        return fmt.label if fmt else "Document"


class SourceSelection(BaseModel):
    document_ids: list[UUID] = Field(max_length=20)
    enabled: bool

    @field_validator("document_ids")
    @classmethod
    def unique_ids(cls, ids):
        if len(set(ids)) != len(ids):
            raise ValueError("Duplicate document")
        return ids


class InitialSources(SourceSelection):
    request_id: UUID
    document_ids: list[UUID] = Field(min_length=1, max_length=20)


class ChatSources(BaseModel):
    enabled: bool
    documents: list[DriveDocument]
