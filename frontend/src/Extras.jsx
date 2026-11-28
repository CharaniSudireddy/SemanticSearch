import { useEffect, useRef, useState } from "react";
import { buildMarkdown, download, printReport, slug } from "./exporters";
import { ChevronDownIcon, DownloadIcon, PrinterIcon, XIcon } from "./Icons";

/** "Export ▾" → Markdown download or print-to-PDF of the answer + passages. */
export function ExportMenu({ getReport }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const close = (e) => !ref.current?.contains(e.target) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  function run(kind) {
    setOpen(false);
    const r = getReport();
    const md = buildMarkdown(r);
    const name = slug(r.results.mode === "similar" ? `similar-${r.results.source?.filename}` : r.query);
    if (kind === "md") download(`${name}.md`, md);
    else printReport(md, r.query || "Search results");
  }

  return (
    <div className="popover-wrap" ref={ref}>
      <button className="ghost-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <DownloadIcon size={13} /> Export <ChevronDownIcon size={12} />
      </button>
      {open && (
        <div className="popover right" role="menu">
          <button className="pop-option" role="menuitem" onClick={() => run("md")}>
            <DownloadIcon size={14} /> Markdown (.md)
          </button>
          <button className="pop-option" role="menuitem" onClick={() => run("pdf")}>
            <PrinterIcon size={14} /> PDF (print dialog)
          </button>
        </div>
      )}
    </div>
  );
}

const SHORTCUTS = [
  ["Search", [["/", "or ⌘K"], "Focus the search box"]],
  ["Search", [["Esc"], "Close suggestions · clear query · leave box"]],
  ["Search", [["↑", "↓"], "Move through suggestions"]],
  ["Search", [["Tab"], "Fill the highlighted suggestion"]],
  ["Results", [["j", "↓"], "Next result"]],
  ["Results", [["k", "↑"], "Previous result"]],
  ["Results", [["Enter", "o"], "Open result in document"]],
  ["Results", [["m"], "More like this"]],
  ["Results", [["c"], "Copy passage"]],
  ["Viewer", [["n", "p"], "Next / previous match"]],
  ["Viewer", [["←", "→"], "Previous / next PDF page"]],
  ["Viewer", [["t"], "Toggle page / text view (PDF)"]],
  ["General", [["?"], "Show this help"]],
  ["General", [["⇧D"], "Cycle theme"]],
];

export function ShortcutsHelp({ onClose }) {
  useEffect(() => {
    const onKey = (e) => (e.key === "Escape" || e.key === "?") && (e.preventDefault(), onClose());
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const groups = SHORTCUTS.reduce((m, [g, row]) => ((m[g] ||= []).push(row), m), {});
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal shortcuts" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
        <header>
          <div className="modal-title">
            <h3>Keyboard shortcuts</h3>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <XIcon size={18} />
          </button>
        </header>
        <div className="shortcut-grid">
          {Object.entries(groups).map(([g, rows]) => (
            <section key={g}>
              <h4>{g}</h4>
              {rows.map(([keys, desc]) => (
                <div key={desc} className="shortcut-row">
                  <span>{desc}</span>
                  <span className="keys">
                    {keys.map((k) => (k.startsWith("or ") ? <em key={k}>{k}</em> : <kbd key={k}>{k}</kbd>))}
                  </span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Toast({ toast }) {
  if (!toast) return null;
  return (
    <div className="toast" role="status" key={toast.id}>
      {toast.text}
    </div>
  );
}
