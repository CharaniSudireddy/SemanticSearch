"""Render PDF pages to PNG with a retrieved passage highlighted (PyMuPDF)."""
import re
from difflib import SequenceMatcher

_WORD = re.compile(r"[a-z0-9]+")


def _norm(word: str) -> str:
    return "".join(_WORD.findall(word.lower()))


def page_count(data: bytes) -> int:
    import pymupdf as fitz

    with fitz.open(stream=data, filetype="pdf") as doc:
        return doc.page_count


def render_page(data: bytes, page_no: int, highlight_text: str = "", focus_text: str = "", zoom: float = 1.6) -> bytes:
    """
    Return PNG bytes for 1-based `page_no`. Words of `highlight_text` (the passage)
    found on the page in sequence are highlighted yellow; `focus_text` (the best
    sentence) gets a stronger overlay.
    """
    import pymupdf as fitz

    with fitz.open(stream=data, filetype="pdf") as doc:
        if not 1 <= page_no <= doc.page_count:
            raise IndexError(page_no)
        page = doc[page_no - 1]
        words = page.get_text("words")  # (x0, y0, x1, y1, word, block, line, word_no)
        page_tokens = [_norm(w[4]) for w in words]

        def boxes_for(text: str) -> list:
            target = [t for t in (_norm(w) for w in text.split()) if t]
            if not target or not page_tokens:
                return []
            sm = SequenceMatcher(None, page_tokens, target, autojunk=False)
            rects = []
            for block in sm.get_matching_blocks():
                if block.size >= 3 or (block.size and len(target) <= 3):
                    for i in range(block.a, block.a + block.size):
                        rects.append(fitz.Rect(words[i][:4]))
            return rects

        for rects, color, opacity in (
            (boxes_for(highlight_text), (1.0, 0.86, 0.3), 0.35),
            (boxes_for(focus_text), (1.0, 0.72, 0.0), 0.45),
        ):
            for r in _merge_lines(rects):
                annot = page.add_rect_annot(r)
                annot.set_colors(stroke=None, fill=color)
                annot.set_border(width=0)
                annot.set_opacity(opacity)
                annot.update()

        pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
        return pix.tobytes("png")


def _merge_lines(rects: list) -> list:
    """Join word boxes on the same line into one box so highlights look continuous."""
    import pymupdf as fitz

    merged: list = []
    for r in sorted(rects, key=lambda r: (round(r.y0), r.x0)):
        last = merged[-1] if merged else None
        if last is not None and abs(last.y0 - r.y0) < 2 and r.x0 - last.x1 < 12:
            merged[-1] = fitz.Rect(last.x0, min(last.y0, r.y0), max(last.x1, r.x1), max(last.y1, r.y1))
        else:
            merged.append(fitz.Rect(r))
    return merged
