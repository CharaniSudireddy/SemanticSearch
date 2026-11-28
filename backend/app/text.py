"""Sentence splitting, tokenization and chunking helpers."""
import re
from dataclasses import dataclass, field

STOPWORDS = frozenset(
    """a an and are as at be but by for from has have he her his i if in into is it its
    me my no not of on or our she so that the their them then there these they this to
    was we were what when where which who why will with you your do does did can could
    would should how about than""".split()
)

_TOKEN_RE = re.compile(r"[a-z0-9]+(?:'[a-z]+)?")
# Sentence boundary: end punctuation, or a line break. A line break followed by a
# lowercase letter is a soft wrap (common in PDF text), so the sentence continues.
_SENT_RE = re.compile(r"(?:[^.!?\n]|\n(?=[ \t]*[a-z]))+(?:[.!?]+[\"')\]]*|\n|$)")


def tokenize(text: str, drop_stopwords: bool = True) -> list[str]:
    tokens = _TOKEN_RE.findall(text.lower())
    if drop_stopwords:
        tokens = [t for t in tokens if t not in STOPWORDS]
    return [stem(t) for t in tokens]


def stem(token: str) -> str:
    """Very light suffix stripping so 'searching'/'searches'/'search' match."""
    for suffix in ("ing", "edly", "ed", "ies", "es", "s", "ly"):
        if len(token) > len(suffix) + 2 and token.endswith(suffix):
            if suffix == "ies":
                return token[: -3] + "y"
            return token[: -len(suffix)]
    return token


@dataclass
class Span:
    start: int
    end: int


def split_sentences(text: str) -> list[Span]:
    """Return character spans of sentences in `text` (whitespace-trimmed)."""
    spans = []
    for m in _SENT_RE.finditer(text):
        s, e = m.start(), m.end()
        while s < e and text[s].isspace():
            s += 1
        while e > s and text[e - 1].isspace():
            e -= 1
        if e > s:
            spans.append(Span(s, e))
    return spans


@dataclass
class Chunk:
    text: str
    start: int  # char offset in the source document
    end: int
    section: list[str] = field(default_factory=list)  # heading path, e.g. ["Guide", "Packaging"]


_HEADING_RE = re.compile(r"^[ \t]{0,3}(#{1,6})[ \t]+(.+?)[ \t#]*$")
_FENCE_RE = re.compile(r"^\s*(```|~~~)")


@dataclass
class Section:
    path: list[str]
    start: int  # body start (after the heading line)
    end: int


def parse_sections(text: str) -> list[Section]:
    """
    Split Markdown-style text into sections at '#' headings (ignoring fenced code).
    Each section carries its full heading path. Text before the first heading is
    a section with an empty path.
    """
    sections: list[Section] = []
    stack: list[tuple[int, str]] = []  # (level, title)
    body_start = 0
    in_fence = False
    pos = 0
    for line in text.splitlines(keepends=True):
        line_start, pos = pos, pos + len(line)
        stripped = line.rstrip("\n")
        if _FENCE_RE.match(stripped):
            in_fence = not in_fence
            continue
        m = None if in_fence else _HEADING_RE.match(stripped)
        if not m:
            continue
        sections.append(Section([t for _, t in stack], body_start, line_start))
        level, title = len(m.group(1)), m.group(2).strip()
        while stack and stack[-1][0] >= level:
            stack.pop()
        stack.append((level, title))
        body_start = pos
    sections.append(Section([t for _, t in stack], body_start, len(text)))
    return [s for s in sections if text[s.start : s.end].strip()]


def chunk_document(
    text: str,
    max_words: int,
    overlap_sentences: int = 1,
    structured: bool = False,
    boundaries: list[int] | None = None,
) -> list[Chunk]:
    """
    Chunk a whole document. When `structured` (Markdown / DOCX / HTML converted to
    Markdown headings), chunks never cross a heading and carry their section path.
    `boundaries` (e.g. PDF page starts) are hard breaks no chunk may span.
    """
    if boundaries:
        cuts = sorted({0, *(b for b in boundaries if 0 < b < len(text)), len(text)})
        out: list[Chunk] = []
        for a, b in zip(cuts, cuts[1:]):
            for c in chunk_document(text[a:b], max_words, overlap_sentences, structured):
                out.append(Chunk(c.text, c.start + a, c.end + a, c.section))
        return out
    if not structured:
        return chunk_text(text, max_words, overlap_sentences)
    chunks: list[Chunk] = []
    for sec in parse_sections(text):
        for c in chunk_text(text[sec.start : sec.end], max_words, overlap_sentences):
            chunks.append(Chunk(c.text, c.start + sec.start, c.end + sec.start, list(sec.path)))
    return chunks


def chunk_text(text: str, max_words: int, overlap_sentences: int = 1) -> list[Chunk]:
    sentences = split_sentences(text)
    if not sentences:
        return []

    # Break over-long sentences (e.g. text without punctuation) into word windows.
    units: list[Span] = []
    for sp in sentences:
        words = list(re.finditer(r"\S+", text[sp.start : sp.end]))
        if len(words) <= max_words:
            units.append(sp)
            continue
        for i in range(0, len(words), max_words):
            group = words[i : i + max_words]
            units.append(Span(sp.start + group[0].start(), sp.start + group[-1].end()))

    chunks: list[Chunk] = []
    i = 0
    while i < len(units):
        j, words = i, 0
        while j < len(units):
            w = len(text[units[j].start : units[j].end].split())
            if words and words + w > max_words:
                break
            words += w
            j += 1
        start, end = units[i].start, units[j - 1].end
        chunks.append(Chunk(text[start:end], start, end))
        if j >= len(units):
            break
        i = max(i + 1, j - overlap_sentences)
    return chunks
