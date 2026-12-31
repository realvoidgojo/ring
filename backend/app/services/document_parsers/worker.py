"""Run as an isolated interpreter. stdout is a single JSON response."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from document_parsers import office, tables

OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"


def extract(raw, ext):
    if raw.startswith(OLE) and ext not in ("doc", "ppt", "xls"):
        raise ValueError("Password-protected or mismatched Office file. Save an unencrypted copy.")
    if ext in ("doc", "ppt", "xls"):
        if not raw.startswith(OLE):
            raise ValueError("Invalid legacy Office signature.")
        if ext != "xls":
            from document_parsers.legacy import convert
            raw = convert(raw, ext)
            ext += "x"
    if ext in ("docx", "pptx", "xlsx", "odt", "ods", "odp"):
        office.validate_archive(raw, ext)
    if ext == "docx":
        return office.word(raw)
    if ext == "pptx":
        return office.slides(raw)
    if ext in ("xls", "xlsx"):
        return tables.excel(raw, ext)
    if ext in ("csv", "tsv"):
        return tables.delimited(raw, ext)
    if ext == "md":
        return office.markdown(raw)
    if ext in ("odt", "odp", "ods"):
        return office.opendocument(raw, ext)
    if ext == "rtf" and raw.startswith(b"{\\rtf"):
        from striprtf.striprtf import rtf_to_text
        return [(None, None, rtf_to_text(raw.decode("latin1")))]
    raise ValueError("Unsupported file signature.")


def main():
    if sys.platform == "linux" and sys.argv[1] not in ("doc", "ppt"):
        import resource
        resource.setrlimit(resource.RLIMIT_CPU, (45, 50))
        resource.setrlimit(resource.RLIMIT_FSIZE, (32 << 20, 32 << 20))
        resource.setrlimit(resource.RLIMIT_AS, (320 << 20, 320 << 20))
    raw = sys.stdin.buffer.read(25 * 1024**2 + 1)
    ext = sys.argv[1]
    if len(raw) > 25 * 1024**2:
        raise ValueError("File exceeds 25 MiB.")
    if ext in ("csv", "tsv", "md") and raw.startswith((b"PK\x03\x04", b"MZ", b"%PDF-", b"\x89PNG")):
        raise ValueError("Unsupported file signature.")
    sections = []
    chars = 0
    for page, heading, text in extract(raw, ext):
        if not text.strip():
            continue
        chars += len(text)
        if chars > 500_000 or len(sections) >= 1000:
            raise ValueError("Extracted document is too large. Choose a smaller file.")
        sections.append((page, heading, text))
    return {"sections": sections}


if __name__ == "__main__":
    try:
        response = main()
    except Exception as exc:
        # Parser exceptions can include confidential cell values. Only expose our fixed errors.
        import traceback
        origin = Path(traceback.extract_tb(exc.__traceback__)[-1].filename).parent
        if type(exc) is ValueError and origin == Path(__file__).resolve().parent:
            message = str(exc)
        elif any(s in str(exc).lower() for s in ("password", "encrypted")):
            message = "Password-protected document. Save an unencrypted copy."
        else:
            message = "Could not read this document. Check that it is not corrupted or mislabeled."
        response = {"error": message}
    print(json.dumps(response))
