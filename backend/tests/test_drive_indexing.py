from time import monotonic
from unittest.mock import MagicMock

import pytest
from drive_pdf_fixture import pdf_bytes

from app.services import drive_indexing as index


def extract(raw, kind):
    return index.extract(raw, {"id": "test", "name": "Example", "mimeType": kind}, monotonic() + 30)


def test_pdf_retains_late_passages_and_physical_pages():
    pages = extract(pdf_bytes(["Contract information. " * 50] * 26 + ["", "Renewal date is May 8."]), index.PDF)
    assert sum(len(p.page_content) for p in pages[:-1]) > 20_000
    chunks = index.split_pages(pages)
    assert chunks[-1].page_content == "Renewal date is May 8."
    assert chunks[-1].metadata["page"] == 28
    assert chunks[-1].metadata["name"] == "Example"


def test_docs_export_overlap_and_utf8():
    drive = MagicMock()
    from io import BytesIO
    from docx import Document
    doc = Document()
    doc.add_paragraph("example " * 1920)
    out = BytesIO()
    doc.save(out)
    drive.files().export_media().execute.return_value = out.getvalue()
    raw = index.download(drive, {"id": "g", "mimeType": index.DOC})
    drive.files().export_media.assert_called_with(fileId="g", mimeType=index.FORMATS[index.DOC].export)
    pages = extract(raw, index.DOC)
    assert pages[0].page_content.startswith("example")
    chunks = index.split_pages(pages)
    assert len(chunks) == 3
    assert all(index.token_count(c.page_content) <= 800 for c in chunks)
    assert sum(len(c.page_content.split()) for c in chunks) > 1920
    assert chunks[0].metadata["page"] is None


@pytest.mark.parametrize("kind,raw,reason", [
    (index.PDF, pdf_bytes([""]), "OCR"),
    (index.PDF, pdf_bytes(["sample"] * 51), "50-page"),
    (index.PDF, b"broken", "read this PDF"),
    (index.TEXT, b"\xff\xff", "UTF-8"),
    (index.TEXT, b"word " * 25000, "token limit"),
])
def test_unreadable_and_large_files_fail_explicitly(kind, raw, reason):
    with pytest.raises(index.IndexFailure, match=reason):
        extract(raw, kind)


def test_download_limit_and_partial_body():
    drive = MagicMock()
    with pytest.raises(index.IndexFailure, match="5 MiB"):
        index.download(drive, {"id": "test", "size": index.MAX_BYTES + 1, "mimeType": index.PDF})
    drive.files.assert_not_called()
    drive.files().get_media().execute.return_value = b"short"
    with pytest.raises(index.IndexFailure, match="Incomplete"):
        index.download(drive, {"id": "test", "size": "300", "mimeType": index.TEXT})


def test_invalid_embedding_and_timeout(monkeypatch):
    pages = extract(b"hello", index.TEXT)
    monkeypatch.setattr(index, "embed_text", lambda text: [float("nan")] * 768)
    with pytest.raises(index.IndexFailure, match="Invalid embedding"):
        index.embed_chunks(pages, monotonic() + 5)
    with pytest.raises(index.IndexFailure, match="timed out"):
        index.embed_chunks(pages, monotonic() - 1)
