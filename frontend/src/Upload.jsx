import { useEffect, useRef, useState } from "react";
import { formatBytes } from "./exporters";
import { AlertIcon, CheckIcon, UploadIcon, XIcon } from "./Icons";
import { ACCEPT } from "./useUploads";

/** Drag-and-drop / click-to-browse zone. `compact` renders a slimmer variant. */
export function Dropzone({ onFiles, busy, compact = false, title }) {
  const [drag, setDrag] = useState(false);
  const input = useRef(null);
  return (
    <div
      className={`dropzone ${compact ? "compact" : ""} ${drag ? "drag" : ""}`}
      role="button"
      tabIndex={0}
      aria-label="Upload documents: drop files here or press Enter to browse"
      onClick={() => input.current?.click()}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), input.current?.click())}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setDrag(false);
        onFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={ACCEPT.join(",")}
        onChange={(e) => {
          onFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <span className="dz-icon">{busy ? <span className="spinner" /> : <UploadIcon size={20} />}</span>
      <div className="dz-text">
        <strong>{drag ? "Release to upload" : title || "Drop files here, or browse"}</strong>
        <span>PDF, DOCX, Markdown, TXT, HTML, CSV, JSON · up to 25 MB each</span>
      </div>
    </div>
  );
}

const STATUS_TEXT = {
  queued: (it) => `Waiting · ${formatBytes(it.size)}`,
  uploading: (it) => `Uploading · ${Math.round(it.progress * 100)}%`,
  indexing: () => "Extracting text and embedding passages…",
  done: (it) => it.message,
  error: (it) => it.message,
};

/** Per-file processing states: waiting → uploading (bytes) → indexing → done / error. */
export function UploadQueue({ uploads }) {
  const { items, dismiss, clearFinished, busy } = uploads;
  if (!items.length) return null;
  const done = items.filter((i) => i.status === "done").length;
  const failed = items.filter((i) => i.status === "error").length;
  return (
    <section className="upload-queue" aria-live="polite">
      <header>
        <span>
          {busy ? "Processing uploads" : "Uploads"}
          {done > 0 && <span className="ok"> · {done} indexed</span>}
          {failed > 0 && <span className="err"> · {failed} not added</span>}
        </span>
        {(done > 0 || failed > 0) && (
          <button className="text-btn" onClick={clearFinished}>
            Clear finished
          </button>
        )}
      </header>
      <ul>
        {items.map((it) => (
          <li key={it.id} className={`uq-item ${it.status}`}>
            <span className="uq-status" aria-hidden="true">
              {it.status === "done" ? (
                <CheckIcon size={14} />
              ) : it.status === "error" ? (
                <AlertIcon size={14} />
              ) : it.status === "queued" ? (
                <span className="uq-dot" />
              ) : (
                <span className="spinner xs" />
              )}
            </span>
            <div className="uq-body">
              <div className="uq-name" title={it.name}>
                {it.name}
              </div>
              <div className="uq-msg">{STATUS_TEXT[it.status](it)}</div>
              {(it.status === "uploading" || it.status === "indexing") && (
                <div className={`progress ${it.status === "indexing" ? "indeterminate" : ""}`} role="progressbar" aria-valuenow={Math.round(it.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                  <div style={{ width: `${it.progress * 100}%` }} />
                </div>
              )}
            </div>
            {(it.status === "done" || it.status === "error") && (
              <button className="icon-btn" aria-label={`Dismiss ${it.name}`} onClick={() => dismiss(it.id)}>
                <XIcon size={13} />
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Full-window overlay so files can be dropped anywhere in the app. */
export function GlobalDrop({ onFiles }) {
  const [active, setActive] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
    const enter = (e) => {
      if (!hasFiles(e)) return;
      depth++;
      setActive(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setActive(false);
    };
    const over = (e) => hasFiles(e) && e.preventDefault();
    const drop = (e) => {
      depth = 0;
      setActive(false);
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      onFiles(e.dataTransfer.files);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [onFiles]);
  if (!active) return null;
  return (
    <div className="global-drop" aria-hidden="true">
      <div>
        <UploadIcon size={28} />
        <strong>Drop to add to your library</strong>
        <span>Files are indexed for search as soon as they upload</span>
      </div>
    </div>
  );
}
