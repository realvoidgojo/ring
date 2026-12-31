"""One source of truth for picker results, file validation and export routing."""
from dataclasses import dataclass
from pathlib import PurePath
import shutil
import os
import subprocess


@dataclass(frozen=True)
class Format:
    ext: str
    mime: str
    label: str
    group: str = "document"
    export: str | None = None


OOXML = "application/vnd.openxmlformats-officedocument."
GOOGLE = "application/vnd.google-apps."
ODF = "application/vnd.oasis.opendocument."
WORD = OOXML + "wordprocessingml.document"
BOOK = OOXML + "spreadsheetml.sheet"
DECK = OOXML + "presentationml.presentation"
DOC = GOOGLE + "document"
PDF = "application/pdf"
TEXT = "text/plain"
TYPES = [
    Format("docx", WORD, "Word document"),
    Format("xlsx", BOOK, "Excel spreadsheet", "sheet"),
    Format("pptx", DECK, "PowerPoint", "slide"),
    Format("docx", DOC, "Google Docs", export=WORD),
    Format("xlsx", GOOGLE+"spreadsheet", "Google Sheets", "sheet", BOOK),
    Format("pptx", GOOGLE+"presentation", "Google Slides", "slide", DECK),
    Format("pdf", PDF, "PDF"),
    Format("txt", TEXT, "Plain text"),
    Format("md", "text/markdown", "Markdown"),
    Format("csv", "text/csv", "CSV", "sheet"),
    Format("tsv", "text/tab-separated-values", "TSV", "sheet"),
    Format("xls", "application/vnd.ms-excel", "Excel 97–2003", "sheet"),
    Format("rtf", "application/rtf", "Rich text"),
    Format("odt", ODF+"text", "OpenDocument text"),
    Format("ods", ODF+"spreadsheet", "OpenDocument spreadsheet", "sheet"),
    Format("odp", ODF+"presentation", "OpenDocument presentation", "slide"),
]


def legacy_available():
    if os.getenv("RING_OFFLINE_OFFICE") != "1" or not shutil.which("docker"):
        return False
    try:
        return subprocess.run(["docker", "image", "inspect", "ring-office-converter:1"],
                              timeout=4, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


if legacy_available():
    TYPES.extend([Format("doc", "application/msword", "Word 97–2003"),
                  Format("ppt", "application/vnd.ms-powerpoint", "PowerPoint 97–2003", "slide")])

FORMATS = {f.mime: f for f in TYPES}
EXT = {f.ext: f for f in TYPES if not f.export}
EXT["markdown"] = EXT["md"]
ALIASES = {"text/x-markdown": "md", "application/csv": "csv", "text/rtf": "rtf"}
GENERIC = {"application/octet-stream", "binary/octet-stream"}


def resolve(file):
    mime = file.get("mimeType", "").lower()
    ext = PurePath(file.get("name", "")).suffix.lower().lstrip(".")
    fmt = FORMATS.get(mime) or EXT.get(ALIASES.get(mime))
    if fmt and fmt.export:
        return fmt
    if mime in GENERIC:
        return EXT.get(ext)
    if not fmt or not ext:
        return fmt
    expected = EXT.get(ext)
    if mime == TEXT and expected and expected.ext in ("csv", "tsv", "md"):
        return expected
    if fmt.ext == "xls" and ext in ("csv", "tsv"):
        return expected
    return fmt if expected == fmt else None


def query_for(term):
    clauses = ["mimeType = '" + m + "'" for m in sorted(set(FORMATS) | set(ALIASES) | GENERIC)]
    result = "trashed = false and (" + " or ".join(clauses) + ")"
    if term.strip():
        result += " and name contains '" + term.strip().replace("\\", "\\\\").replace("'", "\\'") + "'"
    return result
