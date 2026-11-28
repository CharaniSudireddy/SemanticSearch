import json
import time
from contextlib import asynccontextmanager
from dataclasses import asdict
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from .config import ALLOWED_EXTENSIONS, CORS_ORIGINS, MAX_UPLOAD_BYTES, UPLOAD_DIR
from .embedder import get_embedder
from .llm import expand_query, list_models, stream_answer
from .extract import UnsupportedFileError, extract
from .search import confidence as answer_confidence
from .search import search as run_search
from .search import similar as run_similar
from .store import DocumentStore
from .watcher import FolderWatcher


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Load model + index up front so the first request isn't slow.
    await run_in_threadpool(lambda: get_store().embedder.encode(["warmup"]))
    await run_in_threadpool(get_watcher().start)
    yield
    get_watcher().stop()


app = FastAPI(title="Semantic Search Engine", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)

_store: DocumentStore | None = None


_watcher: FolderWatcher | None = None


def get_store() -> DocumentStore:
    global _store
    if _store is None:
        _store = DocumentStore(get_embedder())
    return _store


def get_watcher() -> FolderWatcher:
    global _watcher
    if _watcher is None:
        _watcher = FolderWatcher(get_store())
    return _watcher


class DocumentOut(BaseModel):
    id: str
    filename: str
    file_type: str
    size_bytes: int
    num_chars: int
    num_chunks: int
    created_at: float
    tags: list[str] = []
    source_path: str | None = None
    num_pages: int | None = None


def _doc_out(d) -> DocumentOut:
    return DocumentOut(
        id=d.id,
        filename=d.filename,
        file_type=d.file_type,
        size_bytes=d.size_bytes,
        num_chars=d.num_chars,
        num_chunks=len(d.chunk_ids),
        created_at=d.created_at,
        tags=d.tags,
        source_path=d.source_path,
        num_pages=max(n for _, n in d.pages) if d.pages else None,
    )


class Filters(BaseModel):
    """Metadata filters; all are optional and combine with AND."""

    tags: list[str] | None = None
    file_types: list[str] | None = None
    created_after: float | None = None
    created_before: float | None = None
    min_size: int | None = Field(None, ge=0)
    max_size: int | None = Field(None, ge=0)


def _resolve_doc_ids(doc_ids: list[str] | None, filters: Filters | None) -> set[str] | None:
    base = set(doc_ids) if doc_ids else None
    if filters is None:
        return base
    return get_store().filter_doc_ids(base, **filters.model_dump())


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=1000)
    mode: Literal["hybrid", "semantic", "keyword"] = "hybrid"
    top_k: int = Field(10, ge=1, le=100)
    alpha: float = Field(0.6, ge=0.0, le=1.0, description="Semantic weight in hybrid mode")
    rerank: bool = False
    doc_ids: list[str] | None = None
    filters: Filters | None = None
    min_score: float = Field(0.0, ge=0.0, le=1.0, description="Drop results whose final score is below this")
    expand: Literal["off", "multi", "hyde"] = Field(
        "off", description="LLM query expansion: rephrasings (multi) or a hypothetical answer (hyde)"
    )
    model: str | None = None


class SimilarRequest(BaseModel):
    chunk_id: int
    top_k: int = Field(10, ge=1, le=100)
    doc_ids: list[str] | None = None
    filters: Filters | None = None
    min_score: float = Field(0.0, ge=0.0, le=1.0)


class TagsRequest(BaseModel):
    tags: list[str] = Field(default_factory=list, max_length=20)


class WatchRequest(BaseModel):
    path: str = Field(min_length=1, max_length=4096)


class AnswerRequest(BaseModel):
    query: str = Field(min_length=1, max_length=1000)
    chunk_ids: list[int] = Field(min_length=1, max_length=12, description="Passages to answer from, in citation order")
    model: str | None = None


@app.get("/api/health")
def health():
    return {"status": "ok", **get_store().stats()}


@app.get("/api/documents", response_model=list[DocumentOut])
def list_documents():
    docs = sorted(get_store().documents.values(), key=lambda d: d.created_at, reverse=True)
    return [_doc_out(d) for d in docs]


@app.post("/api/documents", response_model=list[DocumentOut])
async def upload_documents(files: list[UploadFile] = File(...), tags: str = Form("")):
    store = get_store()
    tag_list = [t for t in tags.split(",") if t.strip()]
    results, errors = [], []
    for f in files:
        name = Path(f.filename or "untitled").name
        if Path(name).suffix.lower() not in ALLOWED_EXTENSIONS:
            errors.append(f"{name}: unsupported type (allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))})")
            continue
        data = await f.read()
        if len(data) > MAX_UPLOAD_BYTES:
            errors.append(f"{name}: exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MB limit")
            continue
        try:
            extracted = await run_in_threadpool(extract, name, data)
            doc = await run_in_threadpool(lambda: store.add_document(name, extracted, len(data), tags=tag_list))
        except (UnsupportedFileError, ValueError) as e:
            errors.append(f"{name}: {e}")
            continue
        except Exception as e:  # corrupt PDFs etc.
            errors.append(f"{name}: could not be processed ({type(e).__name__})")
            continue
        (UPLOAD_DIR / f"{doc.id}_{name}").write_bytes(data)
        results.append(_doc_out(doc))
    if errors and not results:
        raise HTTPException(status_code=400, detail="; ".join(errors))
    return results


@app.get("/api/documents/{doc_id}")
def get_document(doc_id: str):
    store = get_store()
    doc = store.documents.get(doc_id)
    if doc is None:
        raise HTTPException(404, "Document not found")
    return {**_doc_out(doc).model_dump(), "text": store.get_text(doc_id) or ""}


@app.patch("/api/documents/{doc_id}", response_model=DocumentOut)
def update_document(doc_id: str, req: TagsRequest):
    doc = get_store().set_tags(doc_id, req.tags)
    if doc is None:
        raise HTTPException(404, "Document not found")
    return _doc_out(doc)


@app.get("/api/tags")
def list_tags():
    counts: dict[str, int] = {}
    for d in get_store().documents.values():
        for t in d.tags:
            counts[t] = counts.get(t, 0) + 1
    return [{"tag": t, "count": n} for t, n in sorted(counts.items(), key=lambda kv: kv[0].lower())]


def _source_bytes(doc) -> bytes | None:
    if doc.source_path and Path(doc.source_path).is_file():
        return Path(doc.source_path).read_bytes()
    f = UPLOAD_DIR / f"{doc.id}_{doc.filename}"
    return f.read_bytes() if f.is_file() else None


@app.get("/api/documents/{doc_id}/page/{page_no}")
async def pdf_page(
    doc_id: str,
    page_no: int,
    chunk_id: int | None = Query(None, description="Passage to highlight"),
    focus_start: int | None = Query(None, description="Chunk-relative start of the best sentence"),
    focus_end: int | None = None,
):
    """PNG render of one PDF page, with the passage (and its best sentence) highlighted."""
    from .pdfview import render_page

    store = get_store()
    doc = store.documents.get(doc_id)
    if doc is None:
        raise HTTPException(404, "Document not found")
    if doc.file_type != "pdf":
        raise HTTPException(400, "Page previews are only available for PDFs")
    data = await run_in_threadpool(_source_bytes, doc)
    if data is None:
        raise HTTPException(404, "Original PDF file is no longer available")
    highlight, focus = "", ""
    ch = store.chunks.get(chunk_id) if chunk_id is not None else None
    if ch is not None and ch.doc_id == doc_id:
        highlight = ch.text
        if focus_start is not None and focus_end is not None:
            focus = ch.text[max(0, focus_start) : max(0, focus_end)]
    try:
        png = await run_in_threadpool(render_page, data, page_no, highlight, focus)
    except IndexError:
        raise HTTPException(404, "Page out of range")
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=300"})


@app.delete("/api/documents/{doc_id}")
def delete_document(doc_id: str):
    store = get_store()
    doc = store.documents.get(doc_id)
    if doc is None or not store.delete_document(doc_id):
        raise HTTPException(404, "Document not found")
    for p in UPLOAD_DIR.glob(f"{doc_id}_*"):
        p.unlink(missing_ok=True)
    return {"deleted": doc_id}


@app.post("/api/search")
async def search(req: SearchRequest):
    t0 = time.perf_counter()
    store = get_store()
    expansions: list[str] = []
    expansion_error = None
    if req.expand != "off":
        try:
            expansions = await run_in_threadpool(expand_query, req.query, req.expand, req.model)
        except Exception as e:  # search still works without the LLM
            msg = str(e) or type(e).__name__
            if "connect" in msg.lower():
                msg = "Could not reach Ollama, so the query was not expanded."
            expansion_error = msg
    hits = await run_in_threadpool(
        lambda: run_search(
            store,
            req.query,
            req.mode,
            req.top_k,
            req.alpha,
            req.rerank,
            _resolve_doc_ids(req.doc_ids, req.filters),
            req.min_score,
            expansions,
        )
    )
    conf = await run_in_threadpool(answer_confidence, store, req.query, hits)
    return {
        "query": req.query,
        "mode": req.mode,
        "took_ms": round((time.perf_counter() - t0) * 1000, 1),
        "results": [asdict(h) for h in hits],
        "confidence": conf,
        "expand": req.expand,
        "expansions": expansions,
        "expansion_error": expansion_error,
    }


@app.post("/api/similar")
async def similar(req: SimilarRequest):
    """'More like this': passages closest in meaning to an existing passage."""
    t0 = time.perf_counter()
    store = get_store()
    src = store.chunks.get(req.chunk_id)
    if src is None:
        raise HTTPException(404, "Passage not found (was its document deleted?)")
    hits = await run_in_threadpool(
        lambda: run_similar(store, req.chunk_id, req.top_k, _resolve_doc_ids(req.doc_ids, req.filters), req.min_score)
    )
    doc = store.documents.get(src.doc_id)
    return {
        "mode": "similar",
        "source": {"chunk_id": src.id, "doc_id": src.doc_id, "filename": doc.filename if doc else "?", "text": src.text},
        "took_ms": round((time.perf_counter() - t0) * 1000, 1),
        "results": [asdict(h) for h in hits],
    }


# ---------- watched folders ----------
@app.get("/api/watch")
def watch_status():
    return get_watcher().status()


@app.post("/api/watch")
async def watch_add(req: WatchRequest):
    try:
        return await run_in_threadpool(get_watcher().add, req.path)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.delete("/api/watch")
async def watch_remove(path: str = Query(..., min_length=1)):
    try:
        removed = await run_in_threadpool(get_watcher().remove, path)
    except KeyError:
        raise HTTPException(404, "Folder is not being watched")
    return {"removed_documents": removed}


@app.get("/api/llm/status")
async def llm_status():
    return await list_models()


@app.post("/api/answer")
async def answer(req: AnswerRequest):
    """
    Stream an LLM answer grounded in the given passages as NDJSON events:
      {"type": "token", "text": "..."}  (repeated)
      {"type": "done", "took_ms": ...}  or  {"type": "error", "message": "..."}
    Citation [n] refers to chunk_ids[n-1].
    """
    store = get_store()
    passages = []
    for cid in req.chunk_ids:
        ch = store.chunks.get(cid)
        if ch is None:
            raise HTTPException(404, f"Passage {cid} not found (was its document deleted?)")
        doc = store.documents.get(ch.doc_id)
        passages.append({"text": ch.text, "filename": doc.filename if doc else "?"})

    async def events():
        t0 = time.perf_counter()
        try:
            async for text in stream_answer(req.query, passages, req.model):
                yield json.dumps({"type": "token", "text": text}) + "\n"
            yield json.dumps({"type": "done", "took_ms": round((time.perf_counter() - t0) * 1000)}) + "\n"
        except Exception as e:
            msg = str(e) or type(e).__name__
            if "connect" in msg.lower() or "ConnectError" in type(e).__name__:
                msg = "Could not reach Ollama. Is it running? (ollama serve)"
            yield json.dumps({"type": "error", "message": msg}) + "\n"

    return StreamingResponse(events(), media_type="application/x-ndjson")
