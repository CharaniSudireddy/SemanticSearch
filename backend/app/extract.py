"""Text extraction for supported document types."""
import html
import io
import re
from dataclasses import dataclass
from pathlib import Path


@dataclass
class Extracted:
    text: str
    structured: bool = False  # text uses '#' headings that chunking should respect
    # For PDFs: [[char_offset, page_number(1-based)], ...] in ascending offset order.
    pages: list[list[int]] | None = None


class UnsupportedFileError(ValueError):
    pass


def _decode(data: bytes) -> str:
    for enc in ("utf-8", "utf-16", "latin-1"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="ignore")


def _from_pdf(data: bytes) -> Extracted:
    """Normalise each page separately so we know where every page starts in the final text."""
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    parts, pages, offset = [], [], 0
    for n, page in enumerate(reader.pages, 1):
        t = normalize_whitespace(page.extract_text() or "")
        if not t:
            continue
        if parts:
            offset += 2  # the "\n\n" separator
        pages.append([offset, n])
        parts.append(t)
        offset += len(t)
    return Extracted("\n\n".join(parts), pages=pages)


def _heading_level(style_name: str) -> int:
    m = re.match(r"(?i)^(heading|title)\s*(\d)?", style_name or "")
    if not m:
        return 0
    if m.group(1).lower() == "title":
        return 1
    return min(int(m.group(2) or 1), 6)


def _from_docx(data: bytes) -> str:
    import docx

    document = docx.Document(io.BytesIO(data))
    parts = []
    for p in document.paragraphs:
        level = _heading_level(p.style.name if p.style is not None else "")
        text = p.text.strip()
        parts.append(f"{'#' * level} {text}" if level and text else p.text)
    for table in document.tables:
        for row in table.rows:
            parts.append(" | ".join(cell.text for cell in row.cells))
    return "\n".join(parts)


def _from_html(data: bytes) -> str:
    text = _decode(data)
    text = re.sub(r"(?is)<(script|style).*?</\1>", " ", text)
    # Keep headings as Markdown so chunking can follow the document's sections.
    text = re.sub(
        r"(?is)<h([1-6])[^>]*>(.*?)</h\1>",
        lambda m: "\n" + "#" * int(m.group(1)) + " " + re.sub(r"<[^>]+>|\s+", " ", m.group(2)).strip() + "\n",
        text,
    )
    text = re.sub(r"(?i)<br\s*/?>|</p>|</div>|</h\d>|</li>", "\n", text)
    text = re.sub(r"<[^>]+>", " ", text)
    return html.unescape(text)


def extract(filename: str, data: bytes) -> Extracted:
    ext = Path(filename).suffix.lower()
    if ext == ".pdf":
        return _from_pdf(data)
    if ext == ".docx":
        return Extracted(normalize_whitespace(_from_docx(data)), structured=True)
    if ext in (".html", ".htm"):
        return Extracted(normalize_whitespace(_from_html(data)), structured=True)
    if ext == ".md":
        return Extracted(normalize_whitespace(_decode(data)), structured=True)
    if ext in (".txt", ".csv", ".json"):
        return Extracted(normalize_whitespace(_decode(data)))
    raise UnsupportedFileError(f"Unsupported file type: {ext or 'unknown'}")


def extract_text(filename: str, data: bytes) -> str:
    return extract(filename, data).text


def normalize_whitespace(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t\f\v]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()
