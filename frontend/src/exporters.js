// Copy / export helpers: answers keep their [n] citations and gain a footnote list.

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function timeAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function fileExt(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name || "");
  return m ? m[1].toLowerCase() : "file";
}

/** "python_guide.md › Working with Python › Lists · p. 3" */
export function sourceLabel(hit) {
  const parts = [hit.filename, ...(hit.section || [])];
  return parts.join(" › ") + (hit.page ? ` · p. ${hit.page}` : "");
}

/** Remove citations that point at sources the model wasn't given. */
function cleanCitations(text, n) {
  return text.replace(/\[(\d+)\]/g, (m, d) => (Number(d) >= 1 && Number(d) <= n ? m : ""));
}

export function answerToText(answerText, sources) {
  const body = cleanCitations(answerText.trim(), sources.length);
  const used = new Set([...body.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
  const notes = sources
    .map((s, i) => (used.has(i + 1) ? `[${i + 1}] ${sourceLabel(s)}` : null))
    .filter(Boolean);
  return notes.length ? `${body}\n\nSources:\n${notes.join("\n")}` : body;
}

export function passageToText(hit) {
  return `${hit.text.trim()}\n\n— ${sourceLabel(hit)}`;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for non-secure contexts.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

const CONF_LABEL = { high: "High", medium: "Medium", low: "Low" };

function settingsLine(meta) {
  const s = meta.settings || {};
  const bits = [`mode: ${meta.mode}`];
  if (meta.mode === "hybrid" && s.alpha != null) bits.push(`α ${Number(s.alpha).toFixed(2)}`);
  if (s.rerank) bits.push("reranked");
  if (meta.expand && meta.expand !== "off") bits.push(`expansion: ${meta.expand}`);
  return bits.join(" · ");
}

/** Build a Markdown report: question, AI answer with footnotes, confidence, all passages. */
export function buildMarkdown({ query, results, answer, sources, settings }) {
  const lines = [];
  const title = results.mode === "similar" ? `Passages similar to ${results.source?.filename}` : query;
  lines.push(`# ${title}`, "");
  lines.push(`_Exported ${new Date().toLocaleString()} · ${settingsLine({ ...results, settings })}_`, "");
  if (results.expansions?.length) {
    lines.push(`**Also searched:** ${results.expansions.map((e) => `“${e}”`).join("; ")}`, "");
  }
  if (answer?.text) {
    lines.push("## Answer", "", answerToText(answer.text, sources), "");
  }
  if (results.confidence) {
    lines.push(`**Answer confidence:** ${CONF_LABEL[results.confidence.level]}`);
    for (const r of results.confidence.reasons) lines.push(`- ${r}`);
    lines.push("");
  }
  lines.push(`## Passages (${results.results.length})`, "");
  results.results.forEach((h, i) => {
    lines.push(`### ${i + 1}. ${sourceLabel(h)}`, "");
    lines.push(`Score ${h.score.toFixed(3)}`, "");
    lines.push(
      h.text
        .trim()
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n"),
      ""
    );
  });
  return lines.join("\n");
}

export function download(filename, text, type = "text/markdown") {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function slug(s) {
  return (
    (s || "search")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 50) || "search"
  );
}

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Minimal Markdown → HTML for the print view (headings, quotes, lists, bold, italics). */
function mdToHtml(md) {
  const out = [];
  let list = false;
  let quote = [];
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote>${quote.join("<br>")}</blockquote>`);
    quote = [];
  };
  const inline = (t) =>
    esc(t)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|\s)_(.+?)_(?=\s|$)/g, "$1<em>$2</em>")
      .replace(/\[(\d+)\]/g, "<sup>[$1]</sup>");
  for (const line of md.split("\n")) {
    if (line.startsWith("> ")) {
      quote.push(inline(line.slice(2)));
      continue;
    }
    flushQuote();
    const isItem = /^- /.test(line);
    if (list && !isItem) {
      out.push("</ul>");
      list = false;
    }
    const h = /^(#{1,3}) (.*)$/.exec(line);
    if (h) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    else if (isItem) {
      if (!list) out.push("<ul>");
      list = true;
      out.push(`<li>${inline(line.slice(2))}</li>`);
    } else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  flushQuote();
  if (list) out.push("</ul>");
  return out.join("\n");
}

/** Open the browser's print dialog (→ "Save as PDF") for the report, via a hidden iframe. */
export function printReport(markdown, title) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
  body{font:11pt/1.6 -apple-system,"Segoe UI",Inter,Helvetica,Arial,sans-serif;color:#16161d;max-width:720px;margin:32px auto;padding:0 24px}
  h1{font-size:20pt;letter-spacing:-.02em;margin:0 0 4px} h2{font-size:13pt;margin:28px 0 8px;border-bottom:1px solid #e6e6ef;padding-bottom:4px}
  h3{font-size:10.5pt;margin:18px 0 4px;color:#4f46e5} p{margin:6px 0} em{color:#74748a}
  blockquote{margin:6px 0 0;padding:8px 14px;border-left:3px solid #c7c9f9;background:#f7f7fb;border-radius:4px;white-space:pre-wrap}
  sup{color:#4f46e5;font-weight:700} h3,blockquote{break-inside:avoid}
</style></head><body>${mdToHtml(markdown)}</body></html>`);
  doc.close();
  const go = () => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(() => frame.remove(), 1000);
  };
  // Give fonts/layout a moment.
  setTimeout(go, 150);
}
