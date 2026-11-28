import { useState } from "react";
import { answerToText, copyText } from "./exporters";
import { AlertIcon, CheckIcon, CopyIcon, RefreshIcon } from "./Icons";
import { FileBadge } from "./ui";

const CONF = {
  high: { label: "Well supported", cls: "high" },
  medium: { label: "Partly supported", cls: "medium" },
  low: { label: "Weakly supported", cls: "low" },
};

/** Warning shown when the retrieved passages probably don't answer the question. */
export function ConfidenceNote({ confidence }) {
  if (!confidence || confidence.level === "high") return null;
  const low = confidence.level === "low";
  return (
    <div className={`confidence-note ${confidence.level}`} role="note">
      <AlertIcon size={15} />
      <div>
        <strong>{low ? "Your documents may not answer this." : "Your documents may only partly answer this."}</strong>
        {confidence.reasons.length > 0 && (
          <ul>
            {confidence.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function ConfidencePill({ confidence }) {
  if (!confidence) return null;
  const c = CONF[confidence.level];
  const tip = [
    confidence.best_semantic != null && `Best match similarity ${confidence.best_semantic.toFixed(2)}`,
    confidence.coherence != null && `Agreement between top passages ${confidence.coherence.toFixed(2)}`,
    ...confidence.reasons,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <span className={`conf-pill ${c.cls}`} title={tip}>
      <span className="conf-dot" aria-hidden="true" />
      {c.label}
    </span>
  );
}

/**
 * The streamed LLM answer, set like an editorial pull-out. Citations like [2] are
 * buttons that scroll to the passage (citation n = result rank n); the numbered
 * source list underneath does the same.
 */
export default function AnswerPanel({ query, answer, sources, model, confidence, onRegenerate, onCite }) {
  const { status, text, error, tookMs } = answer;
  const [copied, setCopied] = useState(false);
  if (status === "idle") return null;
  const used = new Set([...(text || "").matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));

  return (
    <section className={`answer ${status}`} aria-labelledby="answer-title" aria-busy={status === "streaming"}>
      <header className="answer-head">
        <div>
          <span className="eyebrow" id="answer-title">
            Answer
          </span>
          <ConfidencePill confidence={confidence} />
        </div>
        <div className="answer-actions">
          {status === "done" && text && (
            <button
              className="ghost-btn"
              onClick={async () => {
                if (await copyText(answerToText(text, sources))) {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1400);
                }
              }}
            >
              {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
              {copied ? "Copied" : "Copy"}
            </button>
          )}
          {(status === "done" || status === "error") && (
            <button className="ghost-btn regen" onClick={onRegenerate}>
              <RefreshIcon size={14} /> Regenerate
            </button>
          )}
        </div>
      </header>

      {query && <h2 className="answer-question">{query}</h2>}
      <ConfidenceNote confidence={confidence} />

      {status === "error" ? (
        <div className="answer-error" role="alert">
          {error}
        </div>
      ) : (
        <div className="answer-body">
          {text ? <FormattedAnswer text={text} sources={sources} onCite={onCite} /> : <Thinking />}
          {status === "streaming" && text && <span className="cursor" aria-hidden="true" />}
        </div>
      )}

      {sources.length > 0 && status !== "error" && (
        <footer className="answer-sources">
          <span className="eyebrow">Sources</span>
          <ol>
            {sources.map((s, i) => (
              <li key={s.chunk_id} className={used.has(i + 1) ? "cited" : ""}>
                <button onClick={() => onCite(s.chunk_id)} title="Jump to this passage">
                  <span className="src-num">{i + 1}</span>
                  <FileBadge name={s.filename} />
                  <span className="src-name">{s.filename}</span>
                  {s.section?.length > 0 && <span className="src-sec">{s.section.join(" › ")}</span>}
                  {s.page && <span className="src-sec">p. {s.page}</span>}
                </button>
              </li>
            ))}
          </ol>
          <p className="answer-meta">
            Written by {model} from the top {sources.length} passage{sources.length === 1 ? "" : "s"}
            {status === "done" && tookMs != null && ` in ${(tookMs / 1000).toFixed(1)}s`}. It can be wrong, so check the sources.
          </p>
        </footer>
      )}
    </section>
  );
}

function Thinking() {
  return (
    <div className="thinking" aria-label="Writing answer">
      <span>Reading the top passages…</span>
      <div className="sk sk-line w90" />
      <div className="sk sk-line w70" />
      <div className="sk sk-line w50" />
    </div>
  );
}

/** Minimal formatting: paragraphs, "- " / "* " / "1. " bullets, **bold**, `code`, and [n] citations. */
function FormattedAnswer({ text, sources, onCite }) {
  const blocks = [];
  let list = null;
  text.split("\n").forEach((line, i) => {
    const bullet = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
    if (bullet) {
      if (!list) {
        list = [];
        blocks.push(<ul key={`ul${i}`}>{list}</ul>);
      }
      list.push(<li key={i}>{inline(bullet[1], sources, onCite, i)}</li>);
    } else {
      list = null;
      if (line.trim()) blocks.push(<p key={i}>{inline(line, sources, onCite, i)}</p>);
    }
  });
  return <>{blocks}</>;
}

function inline(line, sources, onCite, lineKey) {
  const tokens = line.split(/(\[\d+\]|\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((t, j) => {
    const key = `${lineKey}-${j}`;
    const cite = t.match(/^\[(\d+)\]$/);
    if (cite) {
      const n = Number(cite[1]);
      const src = sources[n - 1];
      if (!src) return null; // model cited a source it wasn't given — drop it rather than mislead
      return (
        <button key={key} className="cite" title={`Source ${n}: ${src.filename}`} aria-label={`Source ${n}: ${src.filename}`} onClick={() => onCite(src.chunk_id)}>
          {n}
        </button>
      );
    }
    if (t.startsWith("**") && t.endsWith("**")) return <strong key={key}>{t.slice(2, -2)}</strong>;
    if (t.startsWith("`") && t.endsWith("`") && t.length > 1) return <code key={key}>{t.slice(1, -1)}</code>;
    return t;
  });
}
