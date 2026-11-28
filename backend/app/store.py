"""Persistent document store: FAISS vector index + BM25 keyword index + metadata."""
import json
import threading
import time
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path

import faiss
import numpy as np
from rank_bm25 import BM25Okapi

from .config import CHUNK_OVERLAP_SENTENCES, CHUNK_WORDS, INDEX_DIR
from .embedder import Embedder
from .extract import Extracted
from .text import chunk_document, tokenize


@dataclass
class ChunkRecord:
    id: int  # FAISS id
    doc_id: str
    ordinal: int
    text: str
    start: int
    end: int
    section: list[str] = field(default_factory=list)


@dataclass
class DocumentRecord:
    id: str
    filename: str
    size_bytes: int
    num_chars: int
    created_at: float
    chunk_ids: list[int] = field(default_factory=list)
    tags: list[str] = field(default_factory=list)
    source_path: str | None = None  # set for files indexed from a watched folder
    source_mtime: float | None = None
    pages: list[list[int]] | None = None  # PDFs: [[char_offset, page_no], ...]

    @property
    def file_type(self) -> str:
        return Path(self.filename).suffix.lower().lstrip(".") or "file"


def normalize_tags(tags: list[str]) -> list[str]:
    out: list[str] = []
    for t in tags:
        t = " ".join(str(t).split())[:40]
        if t and t.lower() not in (x.lower() for x in out):
            out.append(t)
    return out[:20]


def embed_text(chunk: ChunkRecord) -> str:
    """Text used for embedding / BM25: the section path gives a passage its context."""
    if chunk.section:
        return " › ".join(chunk.section) + "\n" + chunk.text
    return chunk.text


class DocumentStore:
    def __init__(self, embedder: Embedder, index_dir: Path = INDEX_DIR):
        self.embedder = embedder
        self.index_dir = Path(index_dir)
        self.index_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self.documents: dict[str, DocumentRecord] = {}
        self.chunks: dict[int, ChunkRecord] = {}
        self._next_chunk_id = 0
        self.index: faiss.Index | None = None
        # BM25 is rebuilt lazily after mutations.
        self._bm25: BM25Okapi | None = None
        self._bm25_ids: list[int] = []
        self.version = 0  # bumped on every mutation so clients can poll cheaply
        self._load()

    # ---------- persistence ----------
    @property
    def _meta_path(self) -> Path:
        return self.index_dir / "meta.json"

    @property
    def _faiss_path(self) -> Path:
        return self.index_dir / "vectors.faiss"

    @property
    def _text_dir(self) -> Path:
        d = self.index_dir / "texts"
        d.mkdir(exist_ok=True)
        return d

    def _load(self) -> None:
        if not self._meta_path.exists():
            return
        meta = json.loads(self._meta_path.read_text())
        if meta.get("model") != self.embedder.model_name:
            # Embeddings from a different model are incompatible; start fresh.
            return
        self._next_chunk_id = meta["next_chunk_id"]
        self.documents = {d["id"]: DocumentRecord(**d) for d in meta["documents"]}
        self.chunks = {c["id"]: ChunkRecord(**c) for c in meta["chunks"]}
        if self._faiss_path.exists():
            self.index = faiss.read_index(str(self._faiss_path))

    def _save(self) -> None:
        self.version += 1
        meta = {
            "model": self.embedder.model_name,
            "next_chunk_id": self._next_chunk_id,
            "documents": [asdict(d) for d in self.documents.values()],
            "chunks": [asdict(c) for c in self.chunks.values()],
        }
        tmp = self._meta_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(meta))
        tmp.replace(self._meta_path)
        if self.index is not None:
            faiss.write_index(self.index, str(self._faiss_path))

    def _ensure_index(self) -> faiss.Index:
        if self.index is None:
            self.index = faiss.IndexIDMap2(faiss.IndexFlatIP(self.embedder.dim))
        return self.index

    # ---------- mutations ----------
    def add_document(
        self,
        filename: str,
        content: "str | Extracted",
        size_bytes: int,
        *,
        tags: list[str] | None = None,
        source_path: str | None = None,
        source_mtime: float | None = None,
    ) -> DocumentRecord:
        ex = content if isinstance(content, Extracted) else Extracted(content)
        text = ex.text
        pieces = chunk_document(
            text,
            CHUNK_WORDS,
            CHUNK_OVERLAP_SENTENCES,
            structured=ex.structured,
            boundaries=[start for start, _ in ex.pages] if ex.pages else None,
        )
        if not pieces:
            raise ValueError("Document contains no extractable text")
        records = [ChunkRecord(-1, "", i, p.text, p.start, p.end, list(p.section)) for i, p in enumerate(pieces)]
        vectors = self.embedder.encode([embed_text(r) for r in records])

        with self._lock:
            doc = DocumentRecord(
                id=uuid.uuid4().hex[:12],
                filename=filename,
                size_bytes=size_bytes,
                num_chars=len(text),
                created_at=time.time(),
                tags=normalize_tags(tags or []),
                source_path=source_path,
                source_mtime=source_mtime,
                pages=ex.pages,
            )
            ids = np.arange(self._next_chunk_id, self._next_chunk_id + len(pieces), dtype="int64")
            self._next_chunk_id += len(pieces)
            self._ensure_index().add_with_ids(vectors, ids)
            for cid, rec in zip(ids.tolist(), records):
                rec.id, rec.doc_id = cid, doc.id
                self.chunks[cid] = rec
                doc.chunk_ids.append(cid)
            self.documents[doc.id] = doc
            (self._text_dir / f"{doc.id}.txt").write_text(text)
            self._bm25 = None
            self._save()
            return doc

    def delete_document(self, doc_id: str) -> bool:
        with self._lock:
            doc = self.documents.pop(doc_id, None)
            if doc is None:
                return False
            if self.index is not None and doc.chunk_ids:
                self.index.remove_ids(np.array(doc.chunk_ids, dtype="int64"))
            for cid in doc.chunk_ids:
                self.chunks.pop(cid, None)
            (self._text_dir / f"{doc_id}.txt").unlink(missing_ok=True)
            self._bm25 = None
            self._save()
            return True

    def set_tags(self, doc_id: str, tags: list[str]) -> DocumentRecord | None:
        with self._lock:
            doc = self.documents.get(doc_id)
            if doc is None:
                return None
            doc.tags = normalize_tags(tags)
            self._save()
            return doc

    # ---------- reads ----------
    def find_by_source(self, source_path: str) -> DocumentRecord | None:
        with self._lock:
            return next((d for d in self.documents.values() if d.source_path == source_path), None)

    def chunk_vectors(self, chunk_ids: list[int]) -> np.ndarray:
        """Stored (normalised) embeddings for the given chunks."""
        with self._lock:
            if self.index is None or not chunk_ids:
                return np.zeros((0, self.embedder.dim), dtype="float32")
            return np.vstack([self.index.reconstruct(int(c)) for c in chunk_ids]).astype("float32")

    def page_for_offset(self, doc_id: str, offset: int) -> int | None:
        doc = self.documents.get(doc_id)
        if not doc or not doc.pages:
            return None
        page = doc.pages[0][1]
        for start, n in doc.pages:
            if start > offset:
                break
            page = n
        return page

    def filter_doc_ids(
        self,
        doc_ids: set[str] | None = None,
        tags: list[str] | None = None,
        file_types: list[str] | None = None,
        created_after: float | None = None,
        created_before: float | None = None,
        min_size: int | None = None,
        max_size: int | None = None,
    ) -> set[str] | None:
        """Resolve metadata filters into a doc-id set (None = no restriction)."""
        if not any(v for v in (tags, file_types)) and all(
            v is None for v in (created_after, created_before, min_size, max_size)
        ):
            return doc_ids
        want_tags = {t.lower() for t in tags or []}
        want_types = {t.lower().lstrip(".") for t in file_types or []}
        out = set()
        with self._lock:
            for d in self.documents.values():
                if doc_ids and d.id not in doc_ids:
                    continue
                if want_tags and not want_tags & {t.lower() for t in d.tags}:
                    continue
                if want_types and d.file_type not in want_types:
                    continue
                if created_after is not None and d.created_at < created_after:
                    continue
                if created_before is not None and d.created_at > created_before:
                    continue
                if min_size is not None and d.size_bytes < min_size:
                    continue
                if max_size is not None and d.size_bytes > max_size:
                    continue
                out.add(d.id)
        return out

    def get_text(self, doc_id: str) -> str | None:
        p = self._text_dir / f"{doc_id}.txt"
        return p.read_text() if p.exists() else None

    def vector_search(self, query_vec: np.ndarray, k: int, doc_ids: set[str] | None = None) -> dict[int, float]:
        with self._lock:
            if self.index is None or self.index.ntotal == 0:
                return {}
            # Over-fetch when filtering so the filter doesn't starve results.
            fetch = self.index.ntotal if doc_ids else min(k, self.index.ntotal)
            scores, ids = self.index.search(query_vec.reshape(1, -1).astype("float32"), fetch)
        out: dict[int, float] = {}
        for score, cid in zip(scores[0].tolist(), ids[0].tolist()):
            if cid < 0 or cid not in self.chunks:
                continue
            if doc_ids and self.chunks[cid].doc_id not in doc_ids:
                continue
            out[cid] = float(score)
            if len(out) >= k:
                break
        return out

    def _ensure_bm25(self) -> None:
        if self._bm25 is None and self.chunks:
            self._bm25_ids = list(self.chunks.keys())
            corpus = [tokenize(embed_text(self.chunks[cid])) or ["<empty>"] for cid in self._bm25_ids]
            self._bm25 = BM25Okapi(corpus)

    def keyword_search(self, query_tokens: list[str], k: int, doc_ids: set[str] | None = None) -> dict[int, float]:
        if not query_tokens:
            return {}
        with self._lock:
            self._ensure_bm25()
            if self._bm25 is None:
                return {}
            scores = self._bm25.get_scores(query_tokens)
            ids = self._bm25_ids
        order = np.argsort(-scores)
        out: dict[int, float] = {}
        for idx in order:
            s = float(scores[idx])
            if s <= 0:
                break
            cid = ids[idx]
            if doc_ids and self.chunks[cid].doc_id not in doc_ids:
                continue
            out[cid] = s
            if len(out) >= k:
                break
        return out

    def stats(self) -> dict:
        with self._lock:
            return {
                "documents": len(self.documents),
                "chunks": len(self.chunks),
                "vectors": int(self.index.ntotal) if self.index is not None else 0,
                "model": self.embedder.model_name,
            }
