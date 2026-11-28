import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { formatBytes, timeAgo } from "./exporters";
import HighlightedText from "./HighlightedText";
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ChevronUpIcon, PageIcon, TextIcon, XIcon } from "./Icons";
import { FileBadge } from "./ui";

/**
 * Side panel showing a whole document. With a search hit it steps through every
 * retrieved passage in the document (n / p); PDFs can show the rendered page with
 * the passage highlighted. Without a hit (opened from the library) it's a plain preview.
 */
export default function DocumentPreview({ doc, hit, matches, onClose }) {
  const ordered = useMemo(() => {
    if (!hit) return [];
    const list = matches?.length ? [...matches] : [hit];
    if (!list.some((m) => m.chunk_id === hit.chunk_id)) list.push(hit);
    return list.sort((a, b) => a.start - b.start);
  }, [matches, hit]);
  const [idx, setIdx] = useState(() => (hit ? Math.max(0, ordered.findIndex((m) => m.chunk_id === hit.chunk_id)) : 0));
  const current = ordered[idx] || null;

  const isPdf = doc.file_type === "pdf" && doc.num_pages;
  const [view, setView] = useState(isPdf ? "page" : "text");
  const [page, setPage] = useState(current?.page || 1);
  const [imgState, setImgState] = useState("loading");
  const body = useRef(null);
  const panel = useRef(null);

  useEffect(() => {
    if (current?.page) setPage(current.page);
  }, [current]);
  useEffect(() => setImgState("loading"), [page, current, view]);
  useEffect(() => panel.current?.focus(), [doc.id]);

  const highlights = useMemo(() => {
    if (!current) return [];
    const out = ordered.filter((m) => m !== current).map((m) => ({ start: m.start, end: m.end, kind: "other" }));
    out.push({ start: current.start, end: current.end, kind: "chunk" });
    for (const h of current.highlights) out.push({ ...h, start: h.start + current.start, end: h.end + current.start });
    return out;
  }, [ordered, current]);

  useEffect(() => {
    if (view !== "text") return;
    const target = body.current?.querySelector("mark.hl-passage, mark.hl-chunk");
    if (target) target.scrollIntoView({ block: "center", behavior: "smooth" });
    else body.current?.scrollTo({ top: 0 });
  }, [current, view, doc.id]);

  const go = (d) => setIdx((i) => (i + d + ordered.length) % ordered.length);

  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest?.("input, textarea, select")) return;
      if (e.key === "Escape") onClose();
      else if (ordered.length > 1 && ["n", "j", "ArrowDown"].includes(e.key) && !e.metaKey) {
        e.preventDefault();
        go(1);
      } else if (ordered.length > 1 && ["p", "k", "ArrowUp"].includes(e.key) && !e.metaKey) {
        e.preventDefault();
        go(-1);
      } else if (view === "page" && e.key === "ArrowRight") setPage((p) => Math.min(doc.num_pages, p + 1));
      else if (view === "page" && e.key === "ArrowLeft") setPage((p) => Math.max(1, p - 1));
      else if (isPdf && e.key === "t") setView((v) => (v === "text" ? "page" : "text"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose, ordered.length, view, isPdf, doc.num_pages]);

  const pageHit = current && current.page === page ? current : null;

  return (
    <aside className="preview" ref={panel} tabIndex={-1} role="complementary" aria-label={`Preview of ${doc.filename}`}>
      <header className="preview-head">
        <div className="preview-title">
          <FileBadge name={doc.filename} type={doc.file_type} />
          <div>
            <h2 title={doc.filename}>{doc.filename}</h2>
            <p>
              {doc.num_chunks} passage{doc.num_chunks === 1 ? "" : "s"} · {formatBytes(doc.size_bytes)}
              {doc.num_pages ? ` · ${doc.num_pages} page${doc.num_pages === 1 ? "" : "s"}` : ""} · added {timeAgo(doc.created_at * 1000)}
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close preview (Esc)">
            <XIcon size={17} />
          </button>
        </div>
        {(isPdf || ordered.length > 1 || current?.section?.length > 0) && (
          <div className="preview-tools">
            {isPdf && (
              <div className="seg small" role="tablist" aria-label="Preview mode">
                <button role="tab" aria-selected={view === "page"} className={view === "page" ? "on" : ""} onClick={() => setView("page")} title="Rendered page (t)">
                  <PageIcon size={13} /> Page
                </button>
                <button role="tab" aria-selected={view === "text"} className={view === "text" ? "on" : ""} onClick={() => setView("text")} title="Extracted text (t)">
                  <TextIcon size={13} /> Text
                </button>
              </div>
            )}
            {current?.section?.length > 0 && <span className="crumbs">{current.section.join(" › ")}</span>}
            {ordered.length > 1 && (
              <div className="match-nav" aria-label="Matches in this document">
                <button className="icon-btn" onClick={() => go(-1)} aria-label="Previous match (p)">
                  <ChevronUpIcon size={15} />
                </button>
                <span>
                  Match <b>{idx + 1}</b> of {ordered.length}
                </span>
                <button className="icon-btn" onClick={() => go(1)} aria-label="Next match (n)">
                  <ChevronDownIcon size={15} />
                </button>
              </div>
            )}
          </div>
        )}
        {doc.tags?.length > 0 && (
          <div className="preview-tags">
            {doc.tags.map((t) => (
              <span key={t} className="tag-pill">
                {t}
              </span>
            ))}
          </div>
        )}
      </header>

      {view === "text" ? (
        <div className="preview-body prose" ref={body}>
          <HighlightedText text={doc.text} highlights={highlights} />
        </div>
      ) : (
        <div className="page-view">
          <div className="page-nav">
            <button className="icon-btn" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
              <ChevronLeftIcon size={16} />
            </button>
            <span>
              Page <b>{page}</b> of {doc.num_pages}
            </span>
            <button className="icon-btn" disabled={page >= doc.num_pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
              <ChevronRightIcon size={16} />
            </button>
            {current?.page && current.page !== page && (
              <button className="text-btn" onClick={() => setPage(current.page)}>
                Back to match (p. {current.page})
              </button>
            )}
          </div>
          <div className="page-canvas">
            {imgState === "loading" && <div className="page-skeleton sk" />}
            {imgState === "error" ? (
              <div className="empty-state small">
                <strong>This page couldn’t be rendered</strong>
                <span>The original PDF may have moved. Switch to Text to read it.</span>
              </div>
            ) : (
              <img
                key={`${page}-${pageHit?.chunk_id ?? "none"}`}
                src={api.pageImageUrl(doc.id, page, pageHit)}
                alt={`Page ${page} of ${doc.filename}`}
                className={imgState === "ready" ? "ready" : ""}
                onLoad={() => setImgState("ready")}
                onError={() => setImgState("error")}
              />
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
