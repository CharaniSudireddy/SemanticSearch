"""
Download every source listed in knowledge_base/sources.json.

Raw responses go to knowledge_base/raw/<doc id>/part<N>.<ext> (treated as untrusted
data, never executed). A fetch log with status, size and sha256 for every URL is
written to knowledge_base/raw/fetch_log.json, so failures are recorded, not hidden.

Usage:  backend/.venv/bin/python -I scripts/knowledge_base/fetch.py <knowledge_base dir> [doc_id ...]
"""
import hashlib
import json
import sys
import time
from pathlib import Path

import httpx

EXT = {"html": "html", "md": "md", "wiki": "json"}
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; doc-fetcher/1.0)"}
DELAY_S = 1.0  # be polite: one request per second


def main(kb: Path) -> int:
    manifest = json.loads((kb / "sources.json").read_text())
    raw = kb / "raw"
    raw.mkdir(exist_ok=True)
    log_path = raw / "fetch_log.json"
    history = json.loads(log_path.read_text()) if log_path.exists() else []  # keep earlier attempts, incl. failures
    only = set(sys.argv[2:])  # optional: fetch just these doc ids
    log = []
    failures = 0
    with httpx.Client(headers=HEADERS, follow_redirects=True, timeout=30) as client:
        for doc in [d for d in manifest["documents"] if not only or d["id"] in only]:
            out_dir = raw / doc["id"]
            out_dir.mkdir(exist_ok=True)
            for i, part in enumerate(doc["parts"], 1):
                entry = {"doc": doc["id"], "part": i, "url": part["url"], "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%S")}
                try:
                    r = client.get(part["url"])
                    entry.update(status=r.status_code, bytes=len(r.content), final_url=str(r.url),
                                 content_type=r.headers.get("content-type", ""))
                    if r.status_code == 200 and r.content:
                        path = out_dir / f"part{i}.{EXT[part['kind']]}"
                        path.write_bytes(r.content)
                        entry.update(saved=str(path.relative_to(kb)), sha256=hashlib.sha256(r.content).hexdigest())
                    else:
                        failures += 1
                except httpx.HTTPError as e:
                    entry.update(status=None, error=f"{type(e).__name__}: {e}")
                    failures += 1
                log.append(entry)
                print(f"{entry.get('status')!s:>4} {entry.get('bytes', 0):>8} B  {doc['id']} part{i}  {part['url']}")
                time.sleep(DELAY_S)
    log_path.write_text(json.dumps(history + log, indent=2))
    print(f"\n{len(log) - failures}/{len(log)} downloads succeeded")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]).resolve()))
