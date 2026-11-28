"""
Watched folders: keep the index in sync with local directories.

New or modified supported files are (re-)indexed, deleted files are removed.
Filesystem events are debounced so an editor's save burst triggers one re-index.
"""
import json
import logging
import threading
import time
from collections import deque
from pathlib import Path

from .config import ALLOWED_EXTENSIONS, INDEX_DIR, MAX_UPLOAD_BYTES
from .extract import extract
from .store import DocumentStore

log = logging.getLogger(__name__)

DEBOUNCE_SECONDS = 1.5


def _is_candidate(path: Path) -> bool:
    name = path.name
    if name.startswith((".", "~$")) or name.endswith(("~", ".swp", ".tmp", ".part", ".crdownload")):
        return False
    if any(part.startswith(".") for part in path.parts[:-1] if part not in (".", "..")):
        return False  # inside a hidden directory (.git, .venv, ...)
    return path.suffix.lower() in ALLOWED_EXTENSIONS


class FolderWatcher:
    def __init__(self, store: DocumentStore, config_path: Path = INDEX_DIR / "watch.json"):
        self.store = store
        self.config_path = Path(config_path)
        self.folders: dict[str, dict] = {}  # path -> {"last_sync": float|None, "scanning": bool}
        self.errors: deque[dict] = deque(maxlen=50)
        self._observer = None
        self._watches: dict[str, object] = {}
        self._pending: dict[str, float] = {}
        self._cv = threading.Condition()
        self._worker: threading.Thread | None = None
        self._stopped = False

    # ---------- lifecycle ----------
    def start(self) -> None:
        saved = []
        if self.config_path.exists():
            try:
                saved = json.loads(self.config_path.read_text()).get("folders", [])
            except (ValueError, OSError):
                saved = []
        for p in saved:
            try:
                self.add(p, persist=False)
            except ValueError as e:
                self._error(p, str(e))

    def stop(self) -> None:
        self._stopped = True
        with self._cv:
            self._cv.notify_all()
        if self._observer is not None:
            self._observer.stop()
            self._observer.join(timeout=3)
            self._observer = None

    def _ensure_running(self) -> None:
        if self._observer is None:
            from watchdog.observers import Observer

            self._observer = Observer()
            self._observer.daemon = True
            self._observer.start()
        if self._worker is None or not self._worker.is_alive():
            self._worker = threading.Thread(target=self._run, name="folder-watcher", daemon=True)
            self._worker.start()

    def _persist(self) -> None:
        tmp = self.config_path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"folders": list(self.folders)}))
        tmp.replace(self.config_path)

    # ---------- folders ----------
    def add(self, path: str, persist: bool = True) -> dict:
        from watchdog.events import FileSystemEventHandler

        folder = Path(path).expanduser().resolve()
        if not folder.is_dir():
            raise ValueError(f"Not a folder: {folder}")
        key = str(folder)
        if key in self.folders:
            return self.status_for(key)
        for existing in self.folders:
            if key.startswith(existing + "/") or existing.startswith(key + "/"):
                raise ValueError(f"Overlaps an already watched folder: {existing}")

        self._ensure_running()
        watcher = self

        class Handler(FileSystemEventHandler):
            def on_any_event(self, event):
                if event.is_directory:
                    return
                for attr in ("src_path", "dest_path"):
                    p = getattr(event, attr, None)
                    if p:
                        watcher._queue(str(p))

        self._watches[key] = self._observer.schedule(Handler(), key, recursive=True)
        self.folders[key] = {"last_sync": None, "scanning": True}
        if persist:
            self._persist()
        threading.Thread(target=self._scan, args=(key,), daemon=True).start()
        return self.status_for(key)

    def remove(self, path: str) -> int:
        key = str(Path(path).expanduser().resolve())
        if key not in self.folders:
            raise KeyError(path)
        watch = self._watches.pop(key, None)
        if watch is not None and self._observer is not None:
            self._observer.unschedule(watch)
        del self.folders[key]
        self._persist()
        removed = 0
        for doc in list(self.store.documents.values()):
            if doc.source_path and doc.source_path.startswith(key + "/"):
                removed += self.store.delete_document(doc.id)
        return removed

    def status_for(self, key: str) -> dict:
        info = self.folders[key]
        count = sum(1 for d in self.store.documents.values() if d.source_path and d.source_path.startswith(key + "/"))
        return {"path": key, "documents": count, **info}

    def status(self) -> dict:
        return {
            "folders": [self.status_for(k) for k in self.folders],
            "errors": list(self.errors)[-10:],
            "version": self.store.version,
        }

    # ---------- syncing ----------
    def _scan(self, key: str) -> None:
        """Initial / full reconciliation of one folder with the index."""
        try:
            seen = set()
            for p in sorted(Path(key).rglob("*")):
                if self._stopped or key not in self.folders:
                    return
                if p.is_file() and _is_candidate(p.relative_to(key)):
                    seen.add(str(p))
                    self.sync_file(p)
            # Files deleted while we weren't watching.
            for doc in list(self.store.documents.values()):
                if doc.source_path and doc.source_path.startswith(key + "/") and doc.source_path not in seen:
                    self.store.delete_document(doc.id)
        finally:
            if key in self.folders:
                self.folders[key].update(scanning=False, last_sync=time.time())

    def _queue(self, path: str) -> None:
        with self._cv:
            self._pending[path] = time.monotonic()
            self._cv.notify()

    def _run(self) -> None:
        while not self._stopped:
            with self._cv:
                if not self._pending:
                    self._cv.wait(timeout=5)
                    continue
                now = time.monotonic()
                ready = [p for p, t in self._pending.items() if now - t >= DEBOUNCE_SECONDS]
                if not ready:
                    self._cv.wait(timeout=DEBOUNCE_SECONDS / 3)
                    continue
                for p in ready:
                    del self._pending[p]
            for p in ready:
                try:
                    self.sync_file(Path(p))
                except Exception as e:  # never let one bad file kill the watcher
                    log.exception("watch sync failed for %s", p)
                    self._error(p, f"{type(e).__name__}: {e}")
                folder = self._folder_of(p)
                if folder:
                    self.folders[folder]["last_sync"] = time.time()

    def _folder_of(self, path: str) -> str | None:
        return next((k for k in self.folders if path.startswith(k + "/")), None)

    def sync_file(self, path: Path) -> str:
        """Bring one file's index entry up to date. Returns what happened."""
        key = str(path)
        folder = self._folder_of(key)
        existing = self.store.find_by_source(key)
        if folder is None or not path.is_file() or not _is_candidate(path.relative_to(folder)):
            if existing:
                self.store.delete_document(existing.id)
                return "removed"
            return "ignored"
        mtime = path.stat().st_mtime
        if existing and existing.source_mtime == mtime:
            return "unchanged"
        size = path.stat().st_size
        if size > MAX_UPLOAD_BYTES:
            self._error(key, f"exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MB limit")
            return "skipped"
        try:
            data = path.read_bytes()
            doc = self.store.add_document(
                path.name,
                extract(path.name, data),
                len(data),
                tags=existing.tags if existing else None,
                source_path=key,
                source_mtime=mtime,
            )
        except ValueError as e:
            self._error(key, str(e))
            if existing:
                self.store.delete_document(existing.id)
            return "skipped"
        if existing:
            self.store.delete_document(existing.id)
        return "updated" if existing else f"added {doc.id}"

    def _error(self, path: str, message: str) -> None:
        self.errors.append({"path": path, "message": message, "ts": time.time()})
