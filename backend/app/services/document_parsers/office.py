from io import BytesIO
import re
from zipfile import ZipFile
from defusedxml.ElementTree import fromstring

from .tables import table


def validate_archive(raw, ext):
    required = {"docx": "word/document.xml", "pptx": "ppt/presentation.xml",
                "xlsx": "xl/workbook.xml"}.get(ext, "content.xml")
    with ZipFile(BytesIO(raw)) as archive:
        if required not in archive.namelist():
            raise ValueError("Document contents do not match the file type.")
        if len(archive.filelist) > 2500 or sum(p.file_size for p in archive.filelist) > 48 * 1024**2:
            raise ValueError("Expanded file exceeds the safe document limit.")
        for part in archive.filelist:
            name = part.filename.lower()
            if part.flag_bits & 1:
                raise ValueError("Password-protected files are unsupported.")
            if any(k in name for k in ("vbaproject", "macros/", "basic/", "activex/", "embeddings/")):
                raise ValueError("Remove macros or embedded objects and retry.")
            if name.endswith((".xml", ".rels")):
                if part.file_size > 16 * 1024**2:
                    raise ValueError("Document XML exceeds the safe size limit.")
                xml = archive.read(part)
                declarations = xml.replace(b"\0", b"")
                if b"<!DOCTYPE" in declarations or b"<!ENTITY" in declarations:
                    raise ValueError("Unsupported XML declarations in document.")
                if b'macroEnabled' in xml:
                    raise ValueError("Macro-enabled files are unsupported.")


def sections(lines):
    title, body = None, []
    for heading, text in lines:
        if heading:
            if body:
                yield None, title, "\n".join(body)
            title, body = text[:180], []
        if text:
            body.append(text)
    if body:
        yield None, title, "\n".join(body)


def markdown(raw):
    def lines():
        fence = None
        for line in raw.decode("utf-8-sig").splitlines():
            if line.strip().startswith(("\x60\x60\x60", "~~~")):
                fence = None if fence == line.strip()[:3] else line.strip()[:3]
            heading = not fence and re.match(r"^#{1,6}\s+", line)
            yield heading, line.lstrip("# ") if heading else line or " "
    yield from sections(lines())


def word(raw):
    from docx import Document
    from docx.table import Table
    doc = Document(BytesIO(raw))

    def lines(container):
        for item in container.iter_inner_content():
            if isinstance(item, Table):
                for row in item.rows:
                    yield False, " | ".join(c.text for c in row.cells)
            else:
                style = getattr(item.style, "name", "") or ""
                numbered = item._p.pPr is not None and item._p.pPr.numPr is not None
                prefix = "• " if numbered or style.startswith("List") else ""
                yield style.startswith(("Heading", "Title")), prefix + item.text.strip()

    def all_lines():
        for section in doc.sections:
            for header in (section.header, section.first_page_header, section.even_page_header):
                if not header.is_linked_to_previous:
                    yield from lines(header)
        yield from lines(doc)
        for section in doc.sections:
            for footer in (section.footer, section.first_page_footer, section.even_page_footer):
                if not footer.is_linked_to_previous:
                    yield from lines(footer)
    yield from sections(all_lines())


def slides(raw):
    from pptx import Presentation
    from pptx.enum.shapes import MSO_SHAPE_TYPE

    def lines(shapes):
        for shape in shapes:
            if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
                yield from lines(shape.shapes)
            elif shape.has_table:
                for row in shape.table.rows:
                    yield " | ".join(c.text for c in row.cells)
            elif shape.has_text_frame:
                for paragraph in shape.text_frame.paragraphs:
                    yield "  " * paragraph.level + paragraph.text

    for i, slide in enumerate(Presentation(BytesIO(raw)).slides, 1):
        content = list(lines(slide.shapes))
        if slide.has_notes_slide:
            notes = slide.notes_slide.notes_text_frame
            if notes and notes.text.strip():
                content.append("Speaker notes: " + notes.text)
        title = slide.shapes.title
        label = f"Slide {i}" + (" · " + title.text[:120] if title is not None and title.text else "")
        yield None, label, "\n".join(content)


def opendocument(raw, ext):
    with ZipFile(BytesIO(raw)) as archive:
        root = fromstring(archive.read("content.xml"))
    text = lambda node: "".join(node.itertext()).strip()
    if ext == "odt":
        yield from sections((n.tag.endswith("}h"), text(n)) for n in root.iter()
                            if n.tag.endswith(("}h", "}p")))
    elif ext == "odp":
        for i, slide in enumerate(root.findall(".//{*}page"), 1):
            yield None, f"Slide {i}", "\n".join(text(n) for n in slide.findall(".//{*}p"))
    else:
        ns = "{urn:oasis:names:tc:opendocument:xmlns:table:1.0}"
        def rows(sheet):
            for row in sheet.iter(ns+"table-row"):
                values = []
                for cell in row:
                    count = int(cell.get(ns+"number-columns-repeated", 1))
                    if count < 1 or len(values) + count > 512:
                        raise ValueError("Spreadsheet exceeds 512 columns.")
                    values.extend([text(cell)] * count)
                for _ in range(int(row.get(ns+"number-rows-repeated", 1))):
                    yield values
        budget = [0]
        for sheet in root.iter(ns+"table"):
            yield from table(sheet.get(ns+"name", "Sheet"), rows(sheet), budget)
