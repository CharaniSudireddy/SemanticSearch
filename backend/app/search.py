"""Hybrid retrieval, semantic re-ranking and passage highlighting."""
import re
import threading
from dataclasses import dataclass, field
from typing import Literal

import numpy as np

from .config import DEVICE, RERANK_MODEL
from .embedder import realign_parameters
from .store import DocumentStore
from .text import split_sentences, stem, tokenize, STOPWORDS

Mode = Literal["hybrid", "semantic", "keyword"]

_reranker = None
_reranker_lock = threading.Lock()


def get_reranker():
    global _reranker
    if _reranker is None:
        with _reranker_lock:
            if _reranker is None:
                from sentence_transformers import CrossEncoder

                model = CrossEncoder(RERANK_MODEL, device=DEVICE)
                realign_parameters(model.model)
                _reranker = model
    return _reranker


@dataclass
class Highlight:
    start: int
    end: int
    kind: Literal["passage", "term"]
    score: float = 0.0


@dataclass
class SearchHit:
    chunk_id: int
    doc_id: str
    filename: str
    text: str
    start: int
    end: int
    score: float
    semantic_score: float | None
    keyword_score: float | None
    rerank_score: float | None
    highlights: list[Highlight]
    section: list[str] = field(default_factory=list)
    page: int | None = None  # PDF page the passage starts on


def _normalize(scores: dict[int, float]) -> dict[int, float]:
    """Scale scores into [0, 1] by dividing by the max (keeps relative gaps)."""
    if not scores:
        return {}
    top = max(scores.values())
    if top <= 0:
        return {k: 0.0 for k in scores}
    return {k: v / top for k, v in scores.items()}


def _retrieve(
    store: DocumentStore,
    query: str,
    mode: Mode,
    candidates: int,
    alpha: float,
    doc_ids: set[str] | None,
) -> dict[int, tuple[float, float | None, float | None]]:
    """Return {chunk_id: (fused_score, semantic, keyword)} for one query string."""
    embedder = store.embedder
    q_vec = embedder.encode([query])[0]
    q_tokens = tokenize(query)

    sem: dict[int, float] = {}
    kw_raw: dict[int, float] = {}
    if mode in ("hybrid", "semantic"):
        sem = store.vector_search(q_vec, candidates, doc_ids)
    if mode in ("hybrid", "keyword"):
        kw_raw = store.keyword_search(q_tokens, candidates, doc_ids)
    kw = _normalize(kw_raw)

    if mode == "semantic":
        fused = {cid: max(s, 0.0) for cid, s in sem.items()}
    elif mode == "keyword":
        fused = dict(kw)
    else:
        # Chunks found by only one retriever get the other score computed directly
        # so fusion compares like with like.
        missing_sem = [cid for cid in kw if cid not in sem]
        if missing_sem:
            for cid, v in zip(missing_sem, store.chunk_vectors(missing_sem) @ q_vec):
                sem[cid] = float(v)
        fused = {
            cid: alpha * max(sem.get(cid, 0.0), 0.0) + (1 - alpha) * kw.get(cid, 0.0)
            for cid in set(sem) | set(kw)
        }
    return {cid: (score, sem.get(cid), kw.get(cid)) for cid, score in fused.items()}


def search(
    store: DocumentStore,
    query: str,
    mode: Mode = "hybrid",
    top_k: int = 10,
    alpha: float = 0.6,
    rerank: bool = False,
    doc_ids: set[str] | None = None,
    min_score: float = 0.0,
    extra_queries: list[str] | None = None,
) -> list[SearchHit]:
    """
    alpha weights semantic vs keyword in hybrid mode: score = alpha*sem + (1-alpha)*kw.
    Semantic scores are cosine similarities (already in [-1, 1]); BM25 scores are
    max-normalised so a weak keyword set can't dominate just because of scale.

    `extra_queries` (rephrasings or a hypothetical answer from the LLM) are
    retrieved too; each passage keeps its best score across all query variants.
    Reranking and highlighting always use the original query.
    """
    query = query.strip()
    if not query:
        return []
    if doc_ids is not None and not doc_ids:
        return []  # a filter that matches no documents
    candidates = max(top_k * 4, 40)

    merged: dict[int, tuple[float, float | None, float | None]] = {}
    for q in [query, *(x.strip() for x in extra_queries or [] if x and x.strip())]:
        for cid, triple in _retrieve(store, q, mode, candidates, alpha, doc_ids).items():
            prev = merged.get(cid)
            if prev is None:
                merged[cid] = triple
            else:
                # Best fused score wins; keep the best component scores seen.
                merged[cid] = (
                    max(prev[0], triple[0]),
                    _max_opt(prev[1], triple[1]),
                    _max_opt(prev[2], triple[2]),
                )

    ranked = sorted(((cid, t[0]) for cid, t in merged.items()), key=lambda kv: kv[1], reverse=True)

    rerank_scores: dict[int, float] = {}
    if rerank and ranked:
        pool = ranked[: max(top_k * 3, 20)]
        logits = get_reranker().predict([(query, store.chunks[cid].text) for cid, _ in pool])
        probs = 1.0 / (1.0 + np.exp(-np.asarray(logits, dtype="float64")))
        rerank_scores = {cid: float(p) for (cid, _), p in zip(pool, probs)}
        # Blend so the reranker dominates but retrieval signal breaks ties.
        ranked = sorted(
            ((cid, 0.8 * rerank_scores[cid] + 0.2 * s) for cid, s in pool),
            key=lambda kv: kv[1],
            reverse=True,
        )

    # Relevance cut-off is applied to the final score (after any reranking).
    ranked = [(cid, s) for cid, s in ranked if s >= min_score][:top_k]
    if not ranked:
        return []

    q_vec = store.embedder.encode([query])[0]
    highlights = _highlight_batch(store, [cid for cid, _ in ranked], query, q_vec)
    return [
        _make_hit(
            store,
            cid,
            score,
            sem=merged[cid][1],
            kw=merged[cid][2],
            rr=rerank_scores.get(cid),
            highlights=hl,
        )
        for (cid, score), hl in zip(ranked, highlights)
    ]


def similar(
    store: DocumentStore,
    chunk_id: int,
    top_k: int = 10,
    doc_ids: set[str] | None = None,
    min_score: float = 0.0,
) -> list[SearchHit]:
    """'More like this': nearest passages to a stored passage's own embedding."""
    src = store.chunks.get(chunk_id)
    if src is None:
        raise KeyError(chunk_id)
    if doc_ids is not None and not doc_ids:
        return []
    vec = store.chunk_vectors([chunk_id])[0]
    found = store.vector_search(vec, top_k + 6, doc_ids)

    def overlaps(cid: int) -> bool:
        # Skip the passage itself and its overlapping neighbours in the same document.
        ch = store.chunks[cid]
        return cid == chunk_id or (ch.doc_id == src.doc_id and abs(ch.ordinal - src.ordinal) <= 1 and ch.start < src.end and src.start < ch.end)

    ranked = [(cid, max(s, 0.0)) for cid, s in found.items() if not overlaps(cid) and s >= min_score][:top_k]
    if not ranked:
        return []
    highlights = _highlight_batch(store, [cid for cid, _ in ranked], src.text, vec, terms=False)
    return [
        _make_hit(store, cid, score, sem=score, kw=None, rr=None, highlights=hl)
        for (cid, score), hl in zip(ranked, highlights)
    ]


def confidence(store: DocumentStore, query: str, hits: list[SearchHit], n: int = 5) -> dict:
    """
    Heuristic answerability check on the passages an answer would be built from.
    Returns {"level": "high"|"medium"|"low", "reasons": [...], "best_semantic", "coherence"}.
    """
    if not hits:
        return {"level": "low", "reasons": ["No passages matched the question."], "best_semantic": None, "coherence": None}
    top = hits[:n]
    reasons: list[str] = []
    level = "high"

    def lower(to: str):
        nonlocal level
        order = ["high", "medium", "low"]
        if order.index(to) > order.index(level):
            level = to

    q_vec = store.embedder.encode([query])[0]
    vecs = store.chunk_vectors([h.chunk_id for h in top])
    # Measured directly (not from hit scores) so every mode is judged the same way.
    # Long passages dilute whole-chunk similarity, so the best single sentence counts too.
    sentence_best = max(
        (hl.score for h in top for hl in h.highlights if hl.kind == "passage"), default=0.0
    )
    best_sem = max(float((vecs @ q_vec).max()), sentence_best)
    if best_sem < 0.3:
        lower("low")
        reasons.append("Even the best passage is only weakly related to the question.")
    elif best_sem < 0.45:
        lower("medium")
        reasons.append("The best passage is only a partial match for the question.")
    rr = [h.rerank_score for h in top if h.rerank_score is not None]
    if rr and max(rr) < 0.15:
        lower("low")
        reasons.append("The re-ranker judged none of the passages to answer the question.")

    # Disagreement: only among passages that scored close to the best one.
    coherence = None
    strong = [i for i, h in enumerate(top) if top[0].score > 0 and h.score >= 0.6 * top[0].score]
    if len(strong) >= 3:
        sv = vecs[strong]
        sim = sv @ sv.T
        k = len(strong)
        coherence = float((sim.sum() - np.trace(sim)) / (k * (k - 1)))
        if coherence < 0.2 and len({top[i].doc_id for i in strong}) >= 3:
            lower("medium")
            reasons.append("The top passages come from unrelated documents and may disagree.")

    return {
        "level": level,
        "reasons": reasons,
        "best_semantic": round(best_sem, 4),
        "coherence": round(coherence, 4) if coherence is not None else None,
    }


def _max_opt(a: float | None, b: float | None) -> float | None:
    if a is None:
        return b
    if b is None:
        return a
    return max(a, b)


def _make_hit(store, cid, score, *, sem, kw, rr, highlights) -> SearchHit:
    ch = store.chunks[cid]
    doc = store.documents.get(ch.doc_id)
    return SearchHit(
        chunk_id=cid,
        doc_id=ch.doc_id,
        filename=doc.filename if doc else "?",
        text=ch.text,
        start=ch.start,
        end=ch.end,
        score=round(score, 4),
        semantic_score=round(sem, 4) if sem is not None else None,
        keyword_score=round(kw, 4) if kw is not None else None,
        rerank_score=round(rr, 4) if rr is not None else None,
        highlights=highlights,
        section=list(ch.section),
        page=store.page_for_offset(ch.doc_id, ch.start),
    )


def _term_patterns(query: str) -> list[re.Pattern]:
    words = {w for w in re.findall(r"[A-Za-z0-9]+", query.lower()) if w not in STOPWORDS}
    stems = sorted({stem(w) for w in words}, key=len, reverse=True)
    # Match the stem plus any word continuation ("search" -> "searching", "searches").
    return [re.compile(rf"\b{re.escape(s)}\w*", re.IGNORECASE) for s in stems if len(s) >= 2]


def _highlight_batch(
    store: DocumentStore, chunk_ids: list[int], query: str, q_vec: np.ndarray, terms: bool = True
) -> list[list[Highlight]]:
    """
    For each chunk, mark:
      * the sentence(s) most semantically similar to the query ("passage"), and
      * literal occurrences of query terms ("term").
    All sentences across results are embedded in one batch.
    """
    per_chunk_spans = []
    all_sentences = []
    for cid in chunk_ids:
        text = store.chunks[cid].text
        spans = split_sentences(text)
        per_chunk_spans.append(spans)
        all_sentences.extend(text[s.start : s.end] for s in spans)

    sims = store.embedder.encode(all_sentences) @ q_vec if all_sentences else np.zeros(0)
    patterns = _term_patterns(query) if terms else []

    out: list[list[Highlight]] = []
    offset = 0
    for cid, spans in zip(chunk_ids, per_chunk_spans):
        text = store.chunks[cid].text
        chunk_sims = sims[offset : offset + len(spans)]
        offset += len(spans)
        hls: list[Highlight] = []
        if len(spans):
            best = float(chunk_sims.max())
            # Best sentence always; others if they're nearly as relevant.
            threshold = max(best * 0.85, 0.25)
            for sp, sim in zip(spans, chunk_sims.tolist()):
                if sim >= threshold or sim == best:
                    hls.append(Highlight(sp.start, sp.end, "passage", round(sim, 4)))
        for pat in patterns:
            for m in pat.finditer(text):
                hls.append(Highlight(m.start(), m.end(), "term"))
        hls.sort(key=lambda h: (h.start, h.kind != "passage"))
        out.append(hls)
    return out
