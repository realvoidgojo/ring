"""Bounded extraction and splitting for Drive files. Never use truncated chat previews."""
from functools import lru_cache
import hashlib
from io import BytesIO
import json
import math
from time import monotonic

from langchain_core.documents import Document
from langchain_text_splitters import RecursiveCharacterTextSplitter
from pypdf import PdfReader
import tiktoken

from app.services.embeddings import embed_text

DOC = "application/vnd.google-apps.document"
PDF = "application/pdf"
TEXT = "text/plain"
FORMATS = {DOC, PDF, TEXT}
MAX_BYTES = 5 * 1024 * 1024
MAX_PAGES = 50
MAX_TOKENS = 24_000
MAX_CHUNKS = 64
MAX_SECONDS = 90
CHUNK_SIZE = 800
OVERLAP = 100


class IndexFailure(Exception):
    """Only these messages are safe to persist and display."""


def check_time(deadline):
    if monotonic() >= deadline:
        raise IndexFailure("Indexing timed out. Retry or select a smaller file.")


@lru_cache(maxsize=1)
def _encoding():
    return tiktoken.get_encoding("cl100k_base")


def token_count(text):
    return len(_encoding().encode_ordinary(text))


def download(drive, metadata):
    kind = metadata["mimeType"]
    if kind != DOC and int(metadata.get("size") or 0) > MAX_BYTES:
        raise IndexFailure("File exceeds the 5 MiB download limit.")
    files = drive.files()
    if kind == DOC:
        request = files.export_media(fileId=metadata["id"], mimeType=TEXT)
    else:
        request = files.get_media(fileId=metadata["id"], supportsAllDrives=True)
        # Request one byte past the limit so an oversized response cannot look complete.
        request.headers["Range"] = f"bytes=0-{MAX_BYTES}"
    raw = request.execute()
    if len(raw) > MAX_BYTES:
        raise IndexFailure("File exceeds the 5 MiB download limit.")
    if kind != DOC and metadata.get("size") and len(raw) != int(metadata["size"]):
        raise IndexFailure("Incomplete Drive download. Refresh and retry.")
    return raw


def _pages(raw, kind):
    if kind != PDF:
        try:
            yield None, raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise IndexFailure("Save the text file as UTF-8 and retry.") from None
        return
    try:
        reader = PdfReader(BytesIO(raw))
        if reader.is_encrypted:
            raise IndexFailure("Password-protected PDFs are unsupported.")
        if len(reader.pages) > MAX_PAGES:
            raise IndexFailure("PDF exceeds the 50-page limit.")
        for number, page in enumerate(reader.pages, 1):
            yield number, page.extract_text() or ""
    except IndexFailure:
        raise
    except Exception:
        raise IndexFailure("Could not read this PDF. Try a text-based PDF.") from None


def extract(raw, metadata, deadline):
    pages = []
    total = 0
    for number, text in _pages(raw, metadata["mimeType"]):
        check_time(deadline)
        text = text.strip()
        if not text:
            continue
        if "\x00" in text:
            raise IndexFailure("This file contains unreadable text.")
        # Bound work before tokenizing pathological long runs of characters.
        if len(text) > 250_000:
            raise IndexFailure("Extracted text exceeds the per-page character limit.")
        total += token_count(text)
        if total > MAX_TOKENS:
            raise IndexFailure("File exceeds the 24,000-token limit.")
        pages.append(Document(page_content=text, metadata={
            "file_id": metadata["id"], "name": metadata["name"], "mime_type": metadata["mimeType"],
            "link": metadata.get("webViewLink"), "page": number,
        }))
    if not pages:
        raise IndexFailure("No readable text found. Scanned PDFs need OCR before indexing.")
    return pages


def fingerprint(pages):
    # Include page boundaries for citations, exclude the mutable title and link.
    content = [(page.metadata["page"], page.page_content) for page in pages]
    return hashlib.sha256(json.dumps(content, ensure_ascii=False).encode()).hexdigest()


def split_pages(pages):
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=CHUNK_SIZE, chunk_overlap=OVERLAP, length_function=token_count,
    )
    from app.services.chunking import topic_break
    chunks = []
    for i, passage in enumerate(splitter.split_documents(pages)):
        text = passage.page_content
        boundary = topic_break(text) if i % 5 == 4 and token_count(text) >= 400 else None
        if boundary:
            start = max(0, boundary-400)
            while token_count(text[start:boundary]) > OVERLAP:
                start += 1
            chunks.extend(passage.model_copy(update={"page_content": part})
                          for part in (text[:boundary], text[start:]))
        else:
            chunks.append(passage)
    if not chunks or len(chunks) > MAX_CHUNKS:
        raise IndexFailure("Could not split this file into 1–64 passages. Try a smaller file.")
    return chunks


def embed_chunks(chunks, deadline):
    rows = []
    for number, chunk in enumerate(chunks):
        check_time(deadline)
        vector = embed_text(chunk.page_content)
        if len(vector) != 768 or not all(math.isfinite(v) for v in vector) or not any(vector):
            raise IndexFailure("Invalid embedding response. Retry indexing.")
        literal = "[" + ",".join(str(float(v)) for v in vector) + "]"
        rows.append((number, chunk.page_content, literal, chunk.metadata["page"], chunk.metadata.get("heading")))
    return rows
