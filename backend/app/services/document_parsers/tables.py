"""Create bounded spreadsheet groups with absolute row coordinates and header context."""
import csv
from io import BytesIO, StringIO


def column(n):
    name = ""
    while n:
        n, d = divmod(n - 1, 26)
        name = chr(65 + d) + name
    return name


def table(sheet, rows, budget):
    headers = None
    group = []
    width = 0
    first = last = size = 0

    def emit():
        heading = f"{sheet} · A{first}:{column(width)}{last}"
        return None, heading, heading + "\n" + "\n".join(group)

    for number, values in enumerate(rows, 1):
        budget[0] += 1
        if budget[0] > 50_000 or len(values) > 512:
            raise ValueError("Spreadsheet exceeds 50,000 rows or 512 columns.")
        cells = [str(v).strip() if v is not None else "" for v in values]
        while cells and not cells[-1]:
            cells.pop()
        if not cells:
            continue
        if headers is None:
            headers = cells
            header_row = number
            continue
        line = " | ".join(
            f"{headers[i] if i < len(headers) and headers[i] else column(i+1)}: {v}"
            for i, v in enumerate(cells) if v
        )
        line = f"Row {number} | {line}"
        if group and size + len(line) > 1500:
            yield emit()
            group, size, width = [], 0, 0
        if not group:
            first = number
        last = number
        group.append(line)
        size += len(line)
        width = max(width, len(cells))
    if group:
        yield emit()
    elif headers:
        yield None, f"{sheet} · A{header_row}:{column(len(headers))}{header_row}", " | ".join(headers)


def delimited(raw, ext):
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        text = raw.decode("utf-16")
    else:
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("cp1252")
    if "\0" in text:
        raise ValueError("Invalid spreadsheet text.")
    try:
        delimiter = csv.Sniffer().sniff(text[:8192], delimiters=",;\t|").delimiter
    except csv.Error:
        delimiter = "\t" if ext == "tsv" else ","
    yield from table(ext.upper(), csv.reader(StringIO(text, newline=""), delimiter=delimiter, strict=True), [0])


def excel(raw, ext):
    budget = [0]
    if ext == "xls":
        import xlrd
        book = xlrd.open_workbook(file_contents=raw, on_demand=True)
        try:
            for name in book.sheet_names():
                sheet = book.sheet_by_name(name)
                yield from table(name, (sheet.row_values(i) for i in range(sheet.nrows)), budget)
                book.unload_sheet(name)
        finally:
            book.release_resources()
    else:
        from openpyxl import load_workbook
        book = load_workbook(BytesIO(raw), read_only=True, data_only=True, keep_links=False)
        try:
            for sheet in book.worksheets:
                if (sheet.max_row or 0) > 50000 or (sheet.max_column or 0) > 512:
                    raise ValueError("Spreadsheet exceeds 50,000 rows or 512 columns.")
                yield from table(sheet.title, sheet.iter_rows(values_only=True), budget)
        finally:
            book.close()
