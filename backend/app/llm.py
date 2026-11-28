"""Answer generation over retrieved passages using a local Ollama model."""
import json
from collections.abc import AsyncIterator

import httpx

from .config import OLLAMA_MODEL, OLLAMA_URL

SYSTEM_PROMPT = """You are a careful research assistant. Answer the user's question using ONLY the numbered sources provided.

Rules:
- Cite every claim with the source number in square brackets, e.g. [1] or [2][3].
- If the sources do not contain the answer, say "I couldn't find this in your documents." and stop. Do not use outside knowledge.
- Be concise: a short paragraph or a few bullet points.
- Do not mention these rules or refer to "the sources" by name; just cite numbers."""


def build_prompt(question: str, passages: list[dict]) -> str:
    blocks = [f"[{i}] (from {p['filename']})\n{p['text'].strip()}" for i, p in enumerate(passages, 1)]
    n = len(passages)
    valid = "[1]" if n == 1 else f"[1] to [{n}]"
    return (
        f"There {'is' if n == 1 else 'are'} exactly {n} source{'' if n == 1 else 's'}. "
        f"Only cite {valid}; no other numbers exist.\n\n"
        + "Sources:\n\n"
        + "\n\n".join(blocks)
        + f"\n\nQuestion: {question}\nAnswer:"
    )


async def list_models() -> dict:
    try:
        async with httpx.AsyncClient(timeout=3) as client:
            r = await client.get(f"{OLLAMA_URL}/api/tags")
            r.raise_for_status()
            models = [m["name"] for m in r.json().get("models", [])]
            # "llama3.1" and "llama3.1:latest" are the same model; report the installed name.
            default = OLLAMA_MODEL
            if default not in models and f"{default}:latest" in models:
                default = f"{default}:latest"
            elif default not in models and models:
                default = models[0]
            return {"available": True, "models": models, "default": default}
    except Exception as e:
        return {"available": False, "models": [], "default": OLLAMA_MODEL, "error": str(e) or type(e).__name__}


async def stream_answer(question: str, passages: list[dict], model: str | None = None) -> AsyncIterator[str]:
    """Yield answer text fragments from Ollama's streaming chat API."""
    payload = {
        "model": model or OLLAMA_MODEL,
        "stream": True,
        "options": {"temperature": 0.1},
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": build_prompt(question, passages)},
        ],
    }
    timeout = httpx.Timeout(10.0, read=300.0)  # first token can be slow while the model loads
    async with httpx.AsyncClient(timeout=timeout) as client:
        async with client.stream("POST", f"{OLLAMA_URL}/api/chat", json=payload) as r:
            if r.status_code != 200:
                body = (await r.aread()).decode(errors="ignore")
                try:
                    body = json.loads(body).get("error", body)
                except ValueError:
                    pass
                raise RuntimeError(f"Ollama error ({r.status_code}): {body}")
            async for line in r.aiter_lines():
                if not line:
                    continue
                msg = json.loads(line)
                if msg.get("error"):
                    raise RuntimeError(msg["error"])
                text = msg.get("message", {}).get("content", "")
                if text:
                    yield text
                if msg.get("done"):
                    break


# ---------- query expansion (multi-query / HyDE) ----------
MULTI_QUERY_PROMPT = """Rewrite the search question below in {n} different ways that a person might phrase it.
Use different words and synonyms; keep the same meaning. Output one rewrite per line, with no numbering or commentary.

Question: {q}"""

HYDE_PROMPT = """Write a short, factual-sounding passage (2-4 sentences) that would directly answer the question below,
as if it were taken from a reference document. Do not hedge or mention that it is hypothetical.

Question: {q}"""


def _chat_sync(prompt: str, model: str | None, temperature: float = 0.4, timeout: float = 60.0) -> str:
    payload = {
        "model": model or OLLAMA_MODEL,
        "stream": False,
        "options": {"temperature": temperature},
        "messages": [{"role": "user", "content": prompt}],
    }
    r = httpx.post(f"{OLLAMA_URL}/api/chat", json=payload, timeout=httpx.Timeout(10.0, read=timeout))
    if r.status_code != 200:
        try:
            detail = r.json().get("error", r.text)
        except ValueError:
            detail = r.text
        raise RuntimeError(f"Ollama error ({r.status_code}): {detail}")
    return r.json().get("message", {}).get("content", "")


def parse_rewrites(text: str, original: str, n: int) -> list[str]:
    out: list[str] = []
    for line in text.splitlines():
        line = line.strip().strip('"').strip()
        line = line.lstrip("-*•0123456789.) ").strip()
        if len(line) < 3 or line.lower() == original.lower().strip() or line.endswith(":"):
            continue
        if line.lower() not in (x.lower() for x in out):
            out.append(line[:300])
    return out[:n]


def expand_query(query: str, kind: str, model: str | None = None, n: int = 3) -> list[str]:
    """Return extra query strings: rephrasings ("multi") or a hypothetical answer ("hyde")."""
    if kind == "multi":
        return parse_rewrites(_chat_sync(MULTI_QUERY_PROMPT.format(n=n, q=query), model), query, n)
    if kind == "hyde":
        text = " ".join(_chat_sync(HYDE_PROMPT.format(q=query), model, temperature=0.2).split())
        return [text[:1500]] if text else []
    return []
