from io import BytesIO
from time import monotonic
from unittest.mock import MagicMock
from uuid import uuid4
from zipfile import ZipFile

import pytest
from docx import Document
from openpyxl import Workbook
from pptx import Presentation

from app.services import drive_indexing as index, drive_sources
from app.services.document_parsers.registry import EXT, GOOGLE, resolve


def buffer(obj):
    out = BytesIO()
    obj.save(out)
    return out.getvalue()


def extract(ext, raw):
    return index.extract(raw, {"id": "id", "name": "File."+ext, "mimeType": EXT[ext].mime}, monotonic()+30)


def test_word():
    doc = Document()
    doc.sections[0].header.paragraphs[0].text = "Header"
    doc.add_heading("Leave policy", level=1)
    doc.add_paragraph("Paid vacation", "List Bullet")
    doc.add_table(1, 1).cell(0, 0).text = "21 days"
    doc.sections[0].footer.paragraphs[0].text = "Footer"
    sections = extract("docx", buffer(doc))
    assert sections[-1].metadata["heading"] == "Leave policy"
    assert "Header" in sections[0].page_content
    assert all(s in sections[-1].page_content for s in ("Paid vacation", "21 days", "Footer"))


def test_slides():
    deck = Presentation()
    deck.slides.add_slide(deck.slide_layouts[6])
    slide = deck.slides.add_slide(deck.slide_layouts[1])
    slide.shapes.title.text = "Strategy"
    slide.placeholders[1].text = "Northwind"
    slide.notes_slide.notes_text_frame.text = "Budget review"
    slide.shapes.add_table(1, 1, 0, 0, 100000, 100000).table.cell(0, 0).text = "2028"
    page = extract("pptx", buffer(deck))[0]
    assert "Slide 2" in page.metadata["heading"]
    assert all(v in page.page_content for v in ("Budget review", "Northwind", "2028"))


@pytest.mark.parametrize("ext", ["xlsx", "xls"])
def test_workbook(ext):
    if ext == "xlsx":
        book = Workbook()
        book.remove(book.active)
        for name in ("People", "Revenue"):
            sheet = book.create_sheet(name)
            sheet.append(["Team", "Total"])
            sheet.append(["Legal", 402])
    else:
        import xlwt
        book = xlwt.Workbook()
        for name in ("People", "Revenue"):
            sheet = book.add_sheet(name)
            for i, row in enumerate([["Team", "Total"], ["Legal", 402]]):
                for j, cell in enumerate(row):
                    sheet.write(i, j, cell)
    pages = extract(ext, buffer(book))
    assert [p.metadata["heading"] for p in pages] == ["People · A2:B2", "Revenue · A2:B2"]
    assert "Team: Legal | Total: 402" in pages[1].page_content


@pytest.mark.parametrize("ext,separator", [("csv", ","), ("tsv", "\t"), ("csv", ";")])
def test_quotes(ext, separator):
    data = f'Name{separator}Dept\n"Smith,\nJane"{separator}Sales\n'
    page = extract(ext, data.encode("utf-16"))[0]
    assert "Name: Smith,\nJane" in page.page_content and "Dept: Sales" in page.page_content


def test_markdown():
    pages = extract("md", b"# Plan\nHeading\n~~~\n# not a heading\n~~~\n## Budget\nCosts")
    assert [p.metadata["heading"] for p in pages] == ["Plan", "Budget"]


def test_discovery(monkeypatch):
    drive = MagicMock()
    monkeypatch.setattr(drive_sources, "_drive", lambda owner: drive)
    pages = drive.files().list().execute
    bad = [dict(id="bad", name="file."+ext, mimeType=mime) for ext, mime in
           [("mp4", "video/mp4"), ("rar", "application/octet-stream"), ("zip","application/zip"),
            ("exe", "text/plain"), ("csv", "application/vnd.google-apps.shortcut")]]
    assert all(not resolve(item) for item in bad)
    pages.side_effect = [dict(files=bad, nextPageToken="next"),
                         dict(files=[dict(id="ok", name="data.csv", mimeType="application/octet-stream")],
                              nextPageToken="other")]
    data = drive_sources.discover(uuid4(), "Joe's")
    assert [f["label"] for f in data["files"]] == ["CSV"]
    opts = drive.files().list.call_args.kwargs
    assert opts["pageToken"] == "next" and data["nextPageToken"] == "other"
    assert "Joe\\'s" in opts["q"] and "video/mp4" not in opts["q"] and "mimeType =" in opts["q"]


@pytest.mark.parametrize("kind,ext", [("spreadsheet","xlsx"), ("presentation","pptx"), ("document","docx")])
def test_export(kind, ext):
    drive = MagicMock()
    drive.files().export_media().execute.return_value = b"demo"
    index.download(drive, {"id":"f","mimeType":GOOGLE+kind})
    drive.files().export_media.assert_called_with(fileId="f", mimeType=EXT[ext].mime)


def test_errors():
    with pytest.raises(index.IndexFailure, match="corrupted"):
        extract("xlsx", b"broken")
    with pytest.raises(index.IndexFailure, match="Password"):
        extract("docx", bytes.fromhex("D0CF11E0A1B11AE1"))
    out = BytesIO()
    with ZipFile(out, "w") as z:
        z.writestr("xl/workbook.xml", "")
        z.writestr("xl/vbaProject.bin", "test")
    with pytest.raises(index.IndexFailure, match="macros"):
        extract("xlsx", out.getvalue())


@pytest.mark.parametrize("ext", ["odt", "ods", "odp"])
def test_open_documents(ext):
    out = BytesIO()
    with ZipFile(out, "w") as z:
        z.writestr("content.xml", """
        <root xmlns:t="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:x="urn:sample">
          <x:page><t:table t:name="People">
            <t:table-row><t:table-cell><x:p>Name</x:p></t:table-cell></t:table-row>
            <t:table-row><t:table-cell><x:p>Alpine</x:p></t:table-cell></t:table-row>
          </t:table></x:page>
        </root>""")
    assert "Alpine" in extract(ext, out.getvalue())[0].page_content


def test_rich_text():
    assert "Alpine" in extract("rtf", br"{\rtf1\ansi Alpine}")[0].page_content


def test_export_limit(monkeypatch):
    drive = MagicMock()
    monkeypatch.setattr(index, "MAX_EXPORT", 2)
    drive.files().export_media().execute.return_value = b"long"
    with pytest.raises(index.IndexFailure, match="10 MB"):
        index.download(drive, {"id": "sheet", "mimeType": GOOGLE+"spreadsheet"})
