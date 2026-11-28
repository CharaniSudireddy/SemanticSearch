import os
import tempfile
from pathlib import Path

os.environ["SEARCH_DATA_DIR"] = tempfile.mkdtemp()

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.text import chunk_text, tokenize

SAMPLES = Path(__file__).resolve().parents[2] / "sample_docs"


def test_chunking_covers_text_with_offsets():
    text = " ".join(f"Sentence number {i} is here." for i in range(100))
    chunks = chunk_text(text, max_words=30, overlap_sentences=1)
    assert len(chunks) > 1
    for c in chunks:
        assert text[c.start : c.end] == c.text
        assert len(c.text.split()) <= 30
    assert chunks[0].start == 0 and chunks[-1].end == len(text)


def test_tokenize_stems_and_drops_stopwords():
    assert tokenize("The searching of searches") == ["search", "search"]


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        files = [("files", (p.name, p.read_bytes(), "text/plain")) for p in sorted(SAMPLES.iterdir())]
        r = c.post("/api/documents", files=files)
        assert r.status_code == 200, r.text
        assert len(r.json()) == 3
        yield c


def top_file(client, query, **kw):
    r = client.post("/api/search", json={"query": query, **kw})
    assert r.status_code == 200, r.text
    results = r.json()["results"]
    assert results
    return results[0]


def test_semantic_matches_meaning_not_words(client):
    # No word overlap with "myocardial infarction" passage.
    hit = top_file(client, "what happens during a cardiac arrest when arteries get clogged", mode="semantic")
    assert hit["filename"] == "cardiology.txt"


def test_semantic_paraphrase(client):
    hit = top_file(client, "fast way to look something up by id", mode="semantic")
    assert hit["filename"] == "python_guide.md"
    assert "Dictionaries" in hit["text"]


def test_keyword_mode_requires_terms(client):
    r = client.post("/api/search", json={"query": "zzzxqv", "mode": "keyword"})
    assert r.json()["results"] == []


def test_hybrid_and_highlights(client):
    hit = top_file(client, "train ticket for bullet trains", mode="hybrid")
    assert hit["filename"] == "travel.txt"
    kinds = {h["kind"] for h in hit["highlights"]}
    assert kinds == {"passage", "term"}
    passage = next(h for h in hit["highlights"] if h["kind"] == "passage")
    assert "Rail Pass" in hit["text"][passage["start"] : passage["end"]]


def test_rerank(client):
    hit = top_file(client, "is it rude to tip waiters", rerank=True)
    assert hit["filename"] == "travel.txt"
    assert hit["rerank_score"] is not None


def test_delete_and_reject_bad_type(client):
    docs = client.get("/api/documents").json()
    doc = next(d for d in docs if d["filename"] == "travel.txt")
    assert client.delete(f"/api/documents/{doc['id']}").status_code == 200
    r = client.post("/api/search", json={"query": "cherry blossoms Kyoto"})
    assert all(h["filename"] != "travel.txt" for h in r.json()["results"])
    bad = client.post("/api/documents", files=[("files", ("x.exe", b"MZ", "application/octet-stream"))])
    assert bad.status_code == 400


def test_min_score_cutoff(client):
    q = {"query": "fast way to look something up by id", "mode": "semantic", "top_k": 10}
    all_hits = client.post("/api/search", json=q).json()["results"]
    cut = client.post("/api/search", json={**q, "min_score": 0.2}).json()["results"]
    assert len(cut) < len(all_hits)
    assert cut and all(h["score"] >= 0.2 for h in cut)


def test_answer_streams_ndjson(client, monkeypatch):
    import json as _json
    import app.main as main

    seen = {}

    async def fake_stream(question, passages, model=None):
        seen["passages"] = passages
        for part in ["Use a ", "dictionary [1]."]:
            yield part

    monkeypatch.setattr(main, "stream_answer", fake_stream)
    hit = top_file(client, "fast way to look something up by id", mode="semantic")
    r = client.post("/api/answer", json={"query": "lookup?", "chunk_ids": [hit["chunk_id"]]})
    events = [_json.loads(line) for line in r.text.splitlines() if line]
    assert "".join(e["text"] for e in events if e["type"] == "token") == "Use a dictionary [1]."
    assert events[-1]["type"] == "done"
    assert seen["passages"][0]["filename"] == "python_guide.md"

    assert client.post("/api/answer", json={"query": "x", "chunk_ids": [999999]}).status_code == 404


def test_answer_reports_llm_errors(client, monkeypatch):
    import json as _json
    import app.main as main

    async def broken(question, passages, model=None):
        raise RuntimeError("model 'nope' not found")
        yield  # pragma: no cover

    monkeypatch.setattr(main, "stream_answer", broken)
    hit = top_file(client, "python lists")
    r = client.post("/api/answer", json={"query": "x", "chunk_ids": [hit["chunk_id"]]})
    last = _json.loads(r.text.strip().splitlines()[-1])
    assert last == {"type": "error", "message": "model 'nope' not found"}
