"""Owner-scoped Drive metadata and chat associations. No document text enters chat here."""
from datetime import datetime
import logging
from threading import BoundedSemaphore
from time import monotonic
from uuid import UUID, uuid4

from fastapi import HTTPException
from googleapiclient.errors import HttpError
from psycopg.types.json import Jsonb

from app.core.config import settings
from app.schemas.conversations import ConversationCreate
from app.schemas.drive_sources import ChatSources, DriveDocument, SourceSelection
from app.services import drive_indexing as indexing
from app.services.document_parsers.registry import query_for, resolve
from app.services.conversation_pipeline import summarize_transcript
from app.services.db import DatabaseService as DB
from app.services.google_service import GoogleService

logger = logging.getLogger("ring.drive_sources")
_slots = BoundedSemaphore(2)


def _require_feature_enabled():
    if not settings.drive_sources_enabled:
        raise HTTPException(503, "Drive sources are temporarily disabled.")


def purge_expired():
    DB.execute("""
        DELETE FROM drive_documents d WHERE staged_at <= now() - interval '24 hours'
        AND NOT EXISTS (SELECT FROM conversation_sources s WHERE s.document_id=d.id)
    """)


def _connection(owner):
    rows = DB.query("SELECT drive_connection_id FROM google_tokens WHERE user_id=%s AND enabled_drive", (owner,))
    if not rows:
        raise HTTPException(409, "Connect Google Drive first")
    return rows[0]["drive_connection_id"]


def _metadata(drive, owner, connection, file_id):
    try:
        data = drive.files().get(
            fileId=file_id, supportsAllDrives=True,
            fields="id,name,size,mimeType,webViewLink,modifiedTime,trashed,capabilities(canDownload)",
        ).execute()
    except HttpError as exc:
        reasons = {e.get("reason") for e in (exc.error_details or []) if isinstance(e, dict)}
        denied = reasons & {"insufficientFilePermissions", "appNotAuthorizedToFile"}
        if exc.resp.status == 404 or (exc.resp.status == 403 and denied):
            data = None
        else:
            raise HTTPException(502, "Could not verify Drive access") from None
    except Exception:
        raise HTTPException(502, "Could not verify Drive access") from None
    if not data or data.get("trashed") or not data.get("capabilities", {}).get("canDownload"):
        DB.execute("DELETE FROM drive_documents WHERE user_id=%s AND connection_id=%s AND file_id=%s",
                   (owner, connection, file_id))
        raise HTTPException(404, "Drive file unavailable")
    fmt = resolve(data)
    if not fmt:
        raise HTTPException(415, "Unsupported document type. Choose a supported document, sheet or presentation.")
    return {**data, "mimeType": fmt.mime}


def discover(owner, query, page_token=None):
    _require_feature_enabled()
    drive = _drive(owner)
    files = []
    # Google can return empty pages, and generic binary MIME results need extension checks.
    for _ in range(4):
        try:
            page = drive.files().list(
                q=query_for(query), pageSize=50, pageToken=page_token,
                orderBy="modifiedTime desc", supportsAllDrives=True, includeItemsFromAllDrives=True,
                fields="nextPageToken,files(id,name,mimeType,capabilities(canDownload))",
            ).execute()
        except Exception:
            raise HTTPException(502, "Could not search Drive. Retry the search.") from None
        for item in page.get("files", []):
            fmt = resolve(item)
            if fmt and item.get("capabilities", {}).get("canDownload", True):
                files.append(dict(id=item["id"], name=item["name"], mimeType=fmt.mime,
                                  label=fmt.label, group=fmt.group))
        page_token = page.get("nextPageToken")
        if files or not page_token:
            break
    return {"files": files, "nextPageToken": page_token}


def _drive(owner):
    drive = GoogleService(owner).get_drive_service()
    if not drive:
        raise HTTPException(409, "Reconnect Google Drive")
    return drive


def _lock_connection(conn, owner, connection):
    if not conn.execute("""
        SELECT user_id FROM google_tokens WHERE user_id=%s AND enabled_drive AND drive_connection_id=%s FOR UPDATE
    """, (owner, connection)).fetchone():
        raise HTTPException(409, "Drive connection changed")


def _claim(owner, connection, data, attempt):
    with DB.get_pool().connection() as conn, conn.transaction():
        _lock_connection(conn, owner, connection)
        row = conn.execute("""
            INSERT INTO drive_documents AS d(user_id,connection_id,file_id,name,mime_type,web_link,modified_time)
            VALUES (%s,%s,%s,%s,%s,%s,%s)
            ON CONFLICT(user_id,connection_id,file_id) DO UPDATE SET staged_at=now()
            RETURNING *, index_started_at > now() - interval '2 minutes' AS active
        """, (owner, connection, data["id"], data["name"], data["mimeType"], data.get("webViewLink"),
              data["modifiedTime"])).fetchone()
        if row["status"] == "indexing" and row["active"]:
            return row
        modified = datetime.fromisoformat(data["modifiedTime"])
        if row["modified_time"] > modified:
            raise HTTPException(409, "Drive version changed. Retry refresh.")
        if (row["status"] == "ready" and row["modified_time"] == modified
                and row["mime_type"] == data["mimeType"]
                and (row["content_hash"] or "").startswith("v2:")):
            return row
        return conn.execute("""
            UPDATE drive_documents SET status='indexing', error=NULL, index_started_at=now(), index_attempt=%s,
                name=%s, mime_type=%s, web_link=%s, modified_time=%s WHERE id=%s RETURNING *
        """, (attempt, data["name"], data["mimeType"], data.get("webViewLink"), modified, row["id"])).fetchone()


def _finish(row, digest, chunks):
    with DB.get_pool().connection() as conn, conn.transaction():
        _lock_connection(conn, row["user_id"], row["connection_id"])
        # The status update and all chunks commit together. A stale attempt can never publish.
        saved = conn.execute("""
            UPDATE drive_documents SET status='ready', content_hash=%s, indexed_at=now(),
                index_attempt=NULL, index_started_at=NULL, error=NULL
            WHERE id=%s AND index_attempt=%s AND status='indexing' RETURNING *
        """, (digest, row["id"], row["index_attempt"])).fetchone()
        if not saved:
            raise HTTPException(409, "Source changed during indexing")
        if chunks is not None:
            conn.execute("DELETE FROM drive_chunks WHERE document_id=%s", (row["id"],))
            columns = [list(column) for column in zip(*chunks)]
            conn.execute("""
                INSERT INTO drive_chunks(document_id,chunk_number,content,embedding,page,heading)
                SELECT %s, n, passage, vec::vector, page, heading
                FROM unnest(%s::int[], %s::text[], %s::text[], %s::int[], %s::text[])
                    AS batch(n, passage, vec, page, heading)
            """, (row["id"], *columns))
        return DriveDocument.model_validate(saved)


def _fail(row, message):
    failed = DB.query("""
        UPDATE drive_documents SET status='failed',error=%s,index_attempt=NULL,index_started_at=NULL
        WHERE id=%s AND index_attempt=%s RETURNING *
    """, (message, row["id"], row["index_attempt"]))
    if not failed:
        raise HTTPException(409, "Source changed during indexing")
    return DriveDocument.model_validate(failed[0])


def stage(owner: UUID, file_id: str, *, connection=None) -> DriveDocument:
    _require_feature_enabled()
    if not _slots.acquire(blocking=False):
        raise HTTPException(429, "Drive indexing is busy. Retry shortly.", headers={"Retry-After": "5"})
    try:
        return _index(owner, file_id, connection or _connection(owner))
    finally:
        _slots.release()


def _index(owner, file_id, connection):
    started = monotonic()
    deadline = started + indexing.MAX_SECONDS
    drive = _drive(owner)
    data = _metadata(drive, owner, connection, file_id)
    attempt = uuid4()
    row = _claim(owner, connection, data, attempt)
    if row["index_attempt"] != attempt:
        return DriveDocument.model_validate(row)
    try:
        indexing.check_time(deadline)
        raw = indexing.download(drive, data)
        pages = indexing.extract(raw, data, deadline)
        digest = indexing.fingerprint(pages)
        chunks = None
        if row["content_hash"] != digest:
            chunks = indexing.embed_chunks(indexing.split_pages(pages), deadline)
        indexing.check_time(deadline)
        current = _metadata(drive, owner, connection, file_id)
        if current["modifiedTime"] != data["modifiedTime"] or current["mimeType"] != data["mimeType"]:
            raise indexing.IndexFailure("File changed during indexing. Refresh to retry.")
        indexing.check_time(deadline)
        saved = _finish(row, digest, chunks)
        logger.info(
            "Drive source indexed",
            extra={
                "duration_ms": round((monotonic() - started) * 1000, 2),
                "chunks_count": len(chunks) if chunks is not None else 0,
                "reused_embeddings": chunks is None,
            },
        )
        return saved
    except indexing.IndexFailure as exc:
        logger.warning(
            "Drive source indexing failed",
            extra={
                "duration_ms": round((monotonic() - started) * 1000, 2),
                "error_type": "IndexFailure",
            },
        )
        return _fail(row, str(exc))
    except HTTPException as exc:
        if exc.status_code != 404:
            _fail(row, "Could not verify this file. Refresh to retry.")
        raise
    except Exception as exc:
        logger.warning(
            "Drive source indexing error",
            extra={
                "duration_ms": round((monotonic() - started) * 1000, 2),
                "error_type": type(exc).__name__,
            },
        )
        # Provider and database exceptions may contain document text or credentials.
        return _fail(row, "Could not index this file. Refresh to retry.")


def _verify_version(owner, connection, drive, row):
    data = _metadata(drive, owner, connection, row["file_id"])
    changed = datetime.fromisoformat(row["modified_time"]) != datetime.fromisoformat(data["modifiedTime"])
    if row["status"] == "ready" and (changed or data["mimeType"] != row["mime_type"]):
        DB.execute("""
            UPDATE drive_documents SET status='failed',error='File changed. Refresh to index the latest version.'
            WHERE user_id=%s AND id=%s AND status='ready' AND modified_time=%s
        """, (owner, row["id"], row["modified_time"]))


def document(owner: UUID, document_id: UUID, refresh=False):
    rows = DB.query("""
        SELECT d.* FROM drive_documents d JOIN google_tokens t ON t.user_id=d.user_id
        AND t.drive_connection_id=d.connection_id AND t.enabled_drive WHERE d.user_id=%s AND d.id=%s
    """, (owner, document_id))
    if not rows:
        raise HTTPException(404, "Source not found")
    row = rows[0]
    if refresh:
        return stage(owner, row["file_id"], connection=row["connection_id"])
    _verify_version(owner, row["connection_id"], _drive(owner), row)
    current = DB.query("SELECT * FROM drive_documents WHERE user_id=%s AND id=%s", (owner, document_id))
    if not current:
        raise HTTPException(404, "Source not found")
    return DriveDocument.model_validate(current[0])


def read_sources(owner: UUID, chat: UUID) -> ChatSources:
    rows = DB.query("""
        SELECT c.sources_enabled,d.* FROM conversations c
        LEFT JOIN conversation_sources s ON s.conversation_id=c.id AND s.user_id=c.user_id
        LEFT JOIN google_tokens t ON t.user_id=c.user_id AND t.enabled_drive
        LEFT JOIN drive_documents d ON d.id=s.document_id AND d.user_id=c.user_id
            AND d.connection_id=t.drive_connection_id
        WHERE c.user_id=%s AND c.id=%s ORDER BY s.position
    """, (owner, chat))
    if not rows:
        raise HTTPException(404, "Conversation not found")
    return ChatSources(enabled=rows[0]["sources_enabled"], documents=[
        DriveDocument.model_validate(r) for r in rows if r["id"]
    ])


def turn_selection(owner, chat):
    if not settings.drive_sources_enabled:
        return []
    rows = DB.query("""
        SELECT c.sources_enabled, d.id, d.file_id, d.connection_id, d.status, d.modified_time,
               d.mime_type, d.content_hash, d.name
        FROM conversations c
        LEFT JOIN conversation_sources s ON c.sources_enabled AND s.conversation_id=c.id AND s.user_id=c.user_id
        LEFT JOIN google_tokens t ON t.user_id=c.user_id AND t.enabled_drive
        LEFT JOIN drive_documents d ON d.id=s.document_id AND d.user_id=c.user_id
            AND d.connection_id=t.drive_connection_id
        WHERE c.user_id=%s AND c.id=%s ORDER BY s.position
    """, (owner, chat))
    if not rows:
        raise HTTPException(404, "Conversation not found")
    if not rows[0]["sources_enabled"]:
        return []
    for row in rows:
        if not row["id"]:
            raise HTTPException(409, "Drive sources unavailable. Reconnect Drive or disable sources.")
        if row["status"] != "ready":
            raise HTTPException(409, f'{row["name"]} is not ready. Refresh or remove it, or disable sources.')
    return rows


def verify_selection(owner, chat, rows):
    drive = _drive(owner)
    for row in rows:
        _verify_version(owner, row["connection_id"], drive, row)
    require_current_selection(owner, chat, rows)


def require_current_selection(owner, chat, rows):
    if turn_selection(owner, chat) != rows:
        raise HTTPException(409, "Drive selection changed. Retry your question.")


def save_sources(owner: UUID, selection: SourceSelection, *, chat: UUID | None = None,
                 create: ConversationCreate | None = None):
    _require_feature_enabled()
    ids = selection.document_ids
    if chat:
        read_sources(owner, chat)
    # Do external I/O before opening the transaction. Recheck the grant and lock
    # every selected row before writing, including after concurrent disconnects.
    if ids:
        connection = _connection(owner)
        docs = DB.query("""
            SELECT id,file_id,modified_time,mime_type,status FROM drive_documents WHERE user_id=%s AND connection_id=%s AND id=ANY(%s)
        """, (owner, connection, ids))
        if len(docs) != len(ids):
            raise HTTPException(404, "Source not found")
        drive = _drive(owner)
        for doc in docs:
            _verify_version(owner, connection, drive, doc)

    with DB.get_pool().connection() as conn, conn.transaction():
        if ids:
            _lock_connection(conn, owner, connection)
            locked = conn.execute("""
                SELECT id FROM drive_documents WHERE user_id=%s AND connection_id=%s AND id=ANY(%s)
                ORDER BY id FOR UPDATE
            """, (owner, connection, ids)).fetchall()
            if len(locked) != len(ids):
                raise HTTPException(409, "Source selection changed")
        if create:
            row = conn.execute("""
                INSERT INTO conversations(user_id,transcript,summary,messages,tags,duration_seconds,source_request_id)
                VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT(user_id,source_request_id) DO NOTHING RETURNING id
            """, (owner, create.transcript, summarize_transcript(create.transcript, create.summary),
                  Jsonb(create.messages), create.tags, create.duration_seconds, create.sources.request_id)).fetchone()
            if not row:
                previous = conn.execute("""
                    SELECT * FROM conversations WHERE user_id=%s AND source_request_id=%s
                """, (owner, create.sources.request_id)).fetchone()
                if not previous or previous["transcript"] != create.transcript:
                    raise HTTPException(409, "First message request already used")
                return previous
            chat = row["id"]
        elif not conn.execute("SELECT id FROM conversations WHERE user_id=%s AND id=%s FOR UPDATE",
                              (owner, chat)).fetchone():
            raise HTTPException(404, "Conversation not found")
        conn.execute("""
            DELETE FROM conversation_sources WHERE user_id=%s AND conversation_id=%s
            AND NOT(document_id=ANY(%s::uuid[]))
        """, (owner, chat, ids))
        for position, doc_id in enumerate(ids):
            conn.execute("""
                INSERT INTO conversation_sources(user_id,conversation_id,document_id,position) VALUES (%s,%s,%s,%s)
                ON CONFLICT(conversation_id,document_id) DO UPDATE SET position=excluded.position
            """, (owner, chat, doc_id, position))
        return conn.execute("""
            UPDATE conversations SET sources_enabled=%s,updated_at=now() WHERE user_id=%s AND id=%s RETURNING *
        """, (bool(ids) and selection.enabled, owner, chat)).fetchone()
