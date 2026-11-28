"""Tests for sections, tags/filters, more-like-this, confidence, expansion, PDFs and watched folders."""
import os
import tempfile
import time
from pathlib import Path

os.environ.setdefault("SEARCH_DATA_DIR", tempfile.mkdtemp())

import pytest
from fastapi.testclient import TestClient

from app.extract import extract
from app.main import app
from app.text import chunk_document, parse_sections

SAMPLES = Path(__file__).resolve().parents[2] / "sample_docs"


def test_parse_sections_builds_heading_paths_and_skips_code():
    text = "# Guide\nIntro.\n## Packaging\nUse venv.\n```\n# not a heading\n```\n### Pins\nPin it.\n## Testing\nRun pytest."
    paths = [s.path for s in parse_sections(text)]
    assert paths == [["Guide"], ["Guide", "Packaging"], ["Guide", "Packaging", "Pins"], ["Guide", "Testing"]]
    chunks = chunk_document(text, 50, structured=True)
    assert all("#" not in c.text.split("\n")[0] or "not a heading" in c.text for c in chunks)
    assert chunks[-1].section == ["Guide", "Testing"] and text[chunks[-1].start : chunks[-1].end] == chunks[-1].text


def test_html_and_pdf_extraction():
    ex = extract("p.html", b"<html><body><h1>Title</h1><p>Hello there.</p><h2>Sub <b>part</b></h2><p>More.</p></body></html>")
    assert ex.structured and "# Title" in ex.text and "## Sub part" in ex.text

    import pymupdf as fitz

    pdf = fitz.open()
    for body in ("First page about apples.", "Second page about oranges and citrus fruit."):
        pdf.new_page().insert_text((72, 72), body)
    ex = extract("f.pdf", pdf.tobytes())
    assert [n for _, n in ex.pages] == [1, 2]
    assert ex.text[ex.pages[1][0] :].startswith("Second page")


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        files = [("files", (p.name, p.read_bytes(), "text/plain")) for p in sorted(SAMPLES.iterdir())]
        r = c.post("/api/documents", files=files, data={"tags": "samples, Demo"})
        assert r.status_code == 200, r.text
        yield c
        # Leave the shared store empty for other test modules.
        for d in c.get("/api/documents").json():
            c.delete(f"/api/documents/{d['id']}")


def _doc(client, name):
    return next(d for d in client.get("/api/documents").json() if d["filename"] == name)


def test_tags_and_metadata_filters(client):
    doc = _doc(client, "travel.txt")
    assert doc["tags"] == ["samples", "Demo"] and doc["file_type"] == "txt"
    r = client.patch(f"/api/documents/{doc['id']}", json={"tags": ["Travel", "travel", " Japan "]})
    assert r.json()["tags"] == ["Travel", "Japan"]
    assert {"tag": "Travel", "count": 1} in client.get("/api/tags").json()

    q = {"query": "cherry blossoms", "mode": "semantic"}
    only_travel = client.post("/api/search", json={**q, "filters": {"tags": ["travel"]}}).json()["results"]
    assert only_travel and {h["filename"] for h in only_travel} == {"travel.txt"}
    md_only = client.post("/api/search", json={**q, "filters": {"file_types": ["md"]}}).json()["results"]
    assert {h["filename"] for h in md_only} == {"python_guide.md"}
    none = client.post("/api/search", json={**q, "filters": {"created_after": time.time() + 3600}}).json()
    assert none["results"] == []
    tiny = client.post("/api/search", json={**q, "filters": {"max_size": 1}}).json()
    assert tiny["results"] == []


def test_markdown_hits_carry_section(client):
    r = client.post("/api/search", json={"query": "dictionary lookups", "mode": "semantic"}).json()
    hit = next(h for h in r["results"] if h["filename"] == "python_guide.md")
    assert hit["section"] == ["Working with Python"]


def test_more_like_this(client):
    hit = client.post("/api/search", json={"query": "heart attack", "mode": "semantic"}).json()["results"][0]
    r = client.post("/api/similar", json={"chunk_id": hit["chunk_id"], "top_k": 5})
    assert r.status_code == 200
    body = r.json()
    assert body["source"]["chunk_id"] == hit["chunk_id"]
    assert all(h["chunk_id"] != hit["chunk_id"] for h in body["results"])
    assert client.post("/api/similar", json={"chunk_id": 10**9}).status_code == 404


def test_confidence_levels(client):
    good = client.post("/api/search", json={"query": "fast way to look something up by id"}).json()
    assert good["confidence"]["level"] in ("high", "medium")
    bad = client.post("/api/search", json={"query": "quantum chromodynamics gluon lattice", "mode": "semantic"}).json()
    assert bad["confidence"]["level"] == "low" and bad["confidence"]["reasons"]


def test_query_expansion(client, monkeypatch):
    import app.main as main

    monkeypatch.setattr(main, "expand_query", lambda q, kind, model=None: ["myocardial infarction symptoms"])
    r = client.post("/api/search", json={"query": "ticker trouble", "mode": "semantic", "expand": "multi"}).json()
    assert r["expansions"] == ["myocardial infarction symptoms"]
    assert r["results"][0]["filename"] == "cardiology.txt"

    def down(*a, **k):
        raise RuntimeError("ConnectError: connection refused")

    monkeypatch.setattr(main, "expand_query", down)
    r = client.post("/api/search", json={"query": "python lists", "expand": "hyde"}).json()
    assert r["expansion_error"] and r["results"]


def test_parse_rewrites():
    from app.llm import parse_rewrites

    text = "Here are rewrites:\n1. How do heart attacks happen?\n- what triggers a heart attack\n2. How do heart attacks happen?"
    assert parse_rewrites(text, "what causes a heart attack", 3) == [
        "How do heart attacks happen?",
        "what triggers a heart attack",
    ]


def test_pdf_page_render(client):
    import pymupdf as fitz

    pdf = fitz.open()
    pdf.new_page().insert_text((72, 72), "Cover page with nothing relevant.")
    page = pdf.new_page()
    page.insert_text((72, 72), "Photosynthesis converts light energy into chemical energy in plants.")
    r = client.post("/api/documents", files=[("files", ("bio.pdf", pdf.tobytes(), "application/pdf"))])
    doc = r.json()[0]
    assert doc["num_pages"] == 2
    hit = client.post(
        "/api/search", json={"query": "how do plants turn light into energy", "doc_ids": [doc["id"]]}
    ).json()["results"][0]
    assert hit["page"] == 2
    img = client.get(f"/api/documents/{doc['id']}/page/2", params={"chunk_id": hit["chunk_id"]})
    assert img.status_code == 200 and img.content[:4] == b"\x89PNG"
    assert client.get(f"/api/documents/{doc['id']}/page/9").status_code == 404
    txt = _doc(client, "travel.txt")
    assert client.get(f"/api/documents/{txt['id']}/page/1").status_code == 400


def _wait_for(pred, timeout=20):
    end = time.time() + timeout
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.25)
    return False


def test_watched_folder_sync(client, tmp_path):
    folder = tmp_path / "notes"
    folder.mkdir()
    (folder / "garden.txt").write_text("Tomatoes need full sun and regular watering.")
    (folder / ".hidden.txt").write_text("ignored")
    (folder / "image.png").write_bytes(b"x")

    assert client.post("/api/watch", json={"path": str(folder / "missing")}).status_code == 400
    r = client.post("/api/watch", json={"path": str(folder)})
    assert r.status_code == 200
    key = r.json()["path"]

    def names():
        return {d["filename"] for d in client.get("/api/documents").json() if d["source_path"]}

    assert _wait_for(lambda: names() == {"garden.txt"})

    (folder / "bikes.md").write_text("# Bikes\nOil the chain every few hundred kilometres.")
    assert _wait_for(lambda: names() == {"garden.txt", "bikes.md"})

    (folder / "garden.txt").write_text("Basil grows best in warm weather.")
    assert _wait_for(
        lambda: any(
            "Basil" in h["text"]
            for h in client.post("/api/search", json={"query": "basil", "mode": "keyword"}).json()["results"]
        )
    )

    (folder / "bikes.md").unlink()
    assert _wait_for(lambda: names() == {"garden.txt"})

    status = client.get("/api/watch").json()
    assert status["folders"][0]["path"] == key and status["folders"][0]["documents"] == 1
    assert client.delete("/api/watch", params={"path": key}).json() == {"removed_documents": 1}
    assert names() == set()


def test_soft_wrapped_lines_stay_one_sentence():
    from app.text import split_sentences

    t = "Solar panels convert sunlight using\nphotovoltaic cells. Wind.\n- item\nNext line."
    assert [t[s.start : s.end] for s in split_sentences(t)] == [
        "Solar panels convert sunlight using\nphotovoltaic cells.",
        "Wind.",
        "- item",
        "Next line.",
    ]
