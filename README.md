# Intelligent Semantic Search Engine

Search your documents by **meaning**, not just keywords. Upload PDFs, Word docs, Markdown, text and more; ask questions in plain language; get ranked passages with the most relevant sentence highlighted.

**Stack:** Python · FastAPI · Sentence Transformers · FAISS · BM25 · Ollama · PyMuPDF · watchdog · React (Vite)

## Features

| Feature | How it works |
|---|---|
| Upload & index | `POST /api/documents` takes PDF, DOCX, TXT, MD, HTML, CSV, JSON. Text is extracted, split into sentence-aligned chunks of ~120 words with 1-sentence overlap, and persisted to `backend/data/`. |
| Vector embeddings | `all-MiniLM-L6-v2` (384-dim), L2-normalised so inner product = cosine similarity. Stored in a FAISS `IndexIDMap2(IndexFlatIP)`, which supports deletes. |
| Natural-language search | The query is embedded with the same model and matched against passage vectors. |
| Keyword search | BM25 (Okapi) over stop-word-filtered, lightly stemmed tokens. |
| Hybrid search | `score = α·cosine + (1−α)·BM25/max(BM25)`. Candidates found by only one retriever get the other score computed directly, so the two are compared fairly. α is a slider in the UI. |
| Semantic re-ranking | Optional: a cross-encoder (`ms-marco-MiniLM-L-6-v2`) re-scores the top candidates by reading query and passage together. |
| Passage highlighting | Each result's sentences are embedded; the sentence(s) closest to the query are highlighted in yellow, query terms in blue. "View in document" opens the full text scrolled to the passage. |
| Filter by document | Tick documents in the sidebar to search only those. |
| **AI answers (Ollama)** | The top 5 passages go to a local Ollama model (default `llama3.1`), which streams an answer with `[n]` citations. Click a citation to jump to that passage. The model is told to answer only from the passages and to say so when they don't contain the answer. Pick the model in the UI. |
| **Grouped results** | The "Group by document" toggle shows one card per document, ordered by its best passage. Each card shows the top 2 passages plus any the answer cites, with "Show more" for the rest. |
| **Relevance cut-off** | The "Min relevance" slider (default 0.20) drops passages whose final score, after any reranking, falls below the threshold. |
| **History & saved searches** | Recent queries and starred (☆) searches appear in the sidebar. Saved searches remember their mode and settings. Both are stored in the browser's localStorage. They also appear as suggestions under the search box as you type. |
| **Collections (tags)** | Tag documents from the sidebar (one at a time, or the whole selection at once). Click a collection to search only documents with that tag. Uploads accept a `tags` form field. |
| **Metadata filters** | Filter by file type, upload date and size. Filters combine (AND) with collections and ticked documents. They are resolved server-side into a document-id set (`filters` in the search request). |
| **More like this** | Every passage has a "More like this" button. It uses the passage's own stored embedding as the query and skips the passage itself and its overlapping neighbours. |
| **Section-aware chunking** | Markdown, DOCX (Heading styles) and HTML (`<h1>`–`<h6>`) are split at headings. Chunks never cross a section, and each carries its heading path (`Guide › Packaging`). That path is shown on result cards and prepended to the text used for embedding and BM25. |
| **PDF page preview** | PDF passages never cross a page break, and each hit records its page. The viewer's *Page* tab renders the real page with PyMuPDF, with the passage highlighted and its best sentence highlighted more strongly. |
| **Query expansion** | *Rephrase* (multi-query): the LLM writes 3 rephrasings. *HyDE*: the LLM drafts a hypothetical answer. Each variant is retrieved separately, and each passage keeps its best score. Reranking and highlighting still use your original query. If Ollama is down, search falls back to the plain query. |
| **Answer confidence** | Each search returns `confidence: {level, reasons}`. The level drops when even the best passage or sentence is weakly related to the question (cosine < 0.30 → low, < 0.45 → medium), when the reranker rejects every passage, or when the strong top passages come from unrelated documents. The UI then warns "Your documents may not answer this". |
| **Watched folders** | Add a local folder in the sidebar. Supported files are indexed, and a `watchdog` observer keeps them in sync: new and edited files are re-indexed (keeping their tags), and deleted files are removed. Events are debounced 1.5 s. Folders persist across restarts and are re-scanned on startup. |
| **Export & copy** | Export the answer plus all passages as Markdown, or as PDF via the print dialog. Copy buttons on the answer and each passage include `[n]` source footnotes. |
| **Keyboard & theme** | `/` or `⌘K` focuses search, `j`/`k` move between results, `Enter` opens one, `m` runs more like this, `c` copies, `?` lists all shortcuts. In the viewer, `n`/`p` step through matches. Light/dark/system theme toggle (`⇧D`). |
| **Upload progress** | Files upload one at a time with byte progress, then an "embedding" phase. Unsupported, empty or oversized files are rejected immediately, with the reason. |

## Running it

**Backend** (Python 3.10+):

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --reload --port 8000
```

The first start downloads the embedding model (~90 MB). The first reranked search downloads the cross-encoder (~90 MB). API docs are at http://127.0.0.1:8000/docs.

**Ollama** (for AI answers; optional, since search works without it):

```bash
ollama pull llama3.1   # once
ollama serve           # if it isn't already running
```

**Frontend** (Node 18+):

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. Vite proxies `/api` to the backend. To try it out, upload the files in `sample_docs/`.

**Tests:**

```bash
cd backend && .venv/bin/python -m pytest -q
```

## API

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Index stats |
| GET | `/api/documents` | List documents |
| POST | `/api/documents` | Upload one or more files (multipart `files`) |
| GET | `/api/documents/{id}` | Document metadata and full text |
| PATCH | `/api/documents/{id}` | `{tags: [...]}`: set a document's collections |
| DELETE | `/api/documents/{id}` | Remove a document from every index |
| GET | `/api/documents/{id}/page/{n}` | PNG of PDF page `n`. `?chunk_id=&focus_start=&focus_end=` highlights a passage |
| GET | `/api/tags` | `[{tag, count}]` |
| POST | `/api/search` | `{query, mode: hybrid\|semantic\|keyword, top_k, alpha, rerank, doc_ids, min_score, filters?, expand: off\|multi\|hyde, model?}`. Returns `results`, `confidence`, `expansions` |
| POST | `/api/similar` | `{chunk_id, top_k, doc_ids?, filters?}`: more like this |
| GET / POST / DELETE | `/api/watch` | Watched-folder status (incl. index `version`) / add `{path}` / remove `?path=` (also un-indexes its files) |
| GET | `/api/llm/status` | Whether Ollama is reachable, and the installed models |
| POST | `/api/answer` | `{query, chunk_ids, model?}`. Streams NDJSON: `{"type":"token","text"}`…, then `{"type":"done"}` or `{"type":"error","message"}`. Citation `[n]` refers to `chunk_ids[n-1]`. |

`filters` = `{tags?, file_types?, created_after?, created_before?, min_size?, max_size?}` (timestamps in epoch seconds, sizes in bytes).

Each search hit includes `text`, `score`, `semantic_score`, `keyword_score`, `rerank_score`, `section` (heading path), `page` (PDFs), and `highlights: [{start, end, kind: "passage"|"term"}]`. Offsets are relative to the chunk text. Add `start` to convert them to document offsets.

## Configuration (env vars)

| Var | Default |
|---|---|
| `EMBEDDING_MODEL` | `sentence-transformers/all-MiniLM-L6-v2` (changing it re-creates the index) |
| `RERANK_MODEL` | `cross-encoder/ms-marco-MiniLM-L-6-v2` |
| `EMBEDDING_DEVICE` | `cpu` (set `cuda` or `mps` to opt in) |
| `CHUNK_WORDS` / `CHUNK_OVERLAP_SENTENCES` | `120` / `1` |
| `OLLAMA_URL` / `OLLAMA_MODEL` | `http://127.0.0.1:11434` / `llama3.1` |
| `SEARCH_DATA_DIR` | `backend/data` |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` |

## Notes for macOS / Apple Silicon

- `app/__init__.py` imports torch before FAISS and sets `KMP_DUPLICATE_LIB_OK`. Both packages bundle their own OpenMP runtime, and loading both can otherwise abort the process.
- Model weights are copied into freshly allocated memory after loading (`realign_parameters`). Some checkpoints mmap'd from safetensors land at non-float-aligned addresses, and Accelerate BLAS then silently returns NaN.
- The device defaults to CPU because the MPS backend crashed in testing. For these small models, CPU is fast (about 25 ms per search).

## Swapping FAISS for Qdrant

All vector operations go through `DocumentStore` (`add_with_ids`, `remove_ids`, `vector_search`). To scale beyond a single process, replace those three calls with `qdrant_client` `upsert`, `delete`, and `query_points` on a collection with `Distance.COSINE`. The rest of the code stays the same.
