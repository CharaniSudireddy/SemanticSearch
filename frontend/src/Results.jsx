import { useState } from "react";
import HighlightedText from "./HighlightedText";
import { ArrowRightIcon, CheckIcon, CopyIcon, SimilarIcon } from "./Icons";
import { FileBadge } from "./ui";

const GROUP_PREVIEW = 2; // passages shown per document before "show more"

/** Scores are 0–1 after fusion / reranking; map them to a 5-step meter and a word. */
function relevance(score) {
  const s = Math.max(0, Math.min(1, score));
  const steps = Math.max(1, Math.round(s * 5));
  const label = s >= 0.7 ? "Strong" : s >= 0.45 ? "Good" : s >= 0.25 ? "Fair" : "Weak";
  return { steps, label };
}

export function RelevanceMeter({ score }) {
  const { steps, label } = relevance(score);
  return (
    <span className={`relevance r${steps}`} title={`Relevance score ${score.toFixed(3)}`}>
      <span className="meter" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((i) => (
          <i key={i} className={i <= steps ? "on" : ""} />
        ))}
      </span>
      <span className="rel-label">{label}</span>
      <span className="rel-score">{score.toFixed(2)}</span>
    </span>
  );
}

export function ResultsSkeleton({ count = 3 }) {
  return (
    <ol className="results" aria-busy="true" aria-label="Loading results">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="result skeleton">
          <div className="sk sk-line w30" />
          <div className="sk sk-line w100" />
          <div className="sk sk-line w90" />
          <div className="sk sk-line w60" />
        </li>
      ))}
    </ol>
  );
}

function Signal({ label, value }) {
  if (value == null) return null;
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <span className="signal" title={`${label} score ${value.toFixed(3)}`}>
      <span>{label}</span>
      <span className="signal-bar" aria-hidden="true">
        <span style={{ width: `${pct}%` }} />
      </span>
      <code>{value.toFixed(2)}</code>
    </span>
  );
}

function CopyButton({ onCopy }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="ghost-btn"
      onClick={async () => {
        if (await onCopy()) {
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        }
      }}
    >
      {done ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
      {done ? "Copied" : "Copy"}
    </button>
  );
}

function Footer({ hit, onOpen, onSimilar, onCopy }) {
  return (
    <div className="result-foot">
      <div className="signals">
        <Signal label="Meaning" value={hit.semantic_score} />
        <Signal label="Keywords" value={hit.keyword_score} />
        <Signal label="Rerank" value={hit.rerank_score} />
      </div>
      <div className="result-actions">
        <CopyButton onCopy={() => onCopy(hit)} />
        <button className="ghost-btn" onClick={() => onSimilar(hit)} title="Find passages with similar meaning (m)">
          <SimilarIcon size={13} /> More like this
        </button>
        <button className="ghost-btn strong" onClick={() => onOpen(hit)} title="Open in preview (Enter)">
          Preview <ArrowRightIcon size={13} />
        </button>
      </div>
    </div>
  );
}

function Location({ hit }) {
  if (!hit.section?.length && !hit.page) return null;
  return (
    <span className="location">
      {hit.section?.length > 0 && <span className="crumbs">{hit.section.join(" › ")}</span>}
      {hit.page && <span className="page-badge">p. {hit.page}</span>}
    </span>
  );
}

export function RankBadge({ rank, cited }) {
  return (
    <span className={`rank ${cited ? "cited" : ""}`} title={cited ? `Cited as source ${rank} in the answer` : `Rank ${rank}`}>
      {rank}
    </span>
  );
}

export function ResultCard({ hit, cited, active, previewing, onOpen, onSimilar, onCopy, onFocus }) {
  return (
    <li
      className={`result ${active ? "active" : ""} ${previewing ? "previewing" : ""}`}
      id={`hit-${hit.chunk_id}`}
      data-hit={hit.chunk_id}
      onMouseDown={onFocus}
    >
      <div className="result-head">
        <RankBadge rank={hit.rank} cited={cited} />
        <FileBadge name={hit.filename} />
        <button className="result-file" onClick={() => onOpen(hit)} title="Open in preview">
          {hit.filename}
        </button>
        <Location hit={hit} />
        <RelevanceMeter score={hit.score} />
      </div>
      <p className="passage">
        <HighlightedText text={hit.text} highlights={hit.highlights} />
      </p>
      <Footer hit={hit} onOpen={onOpen} onSimilar={onSimilar} onCopy={onCopy} />
    </li>
  );
}

export function DocumentGroup({ group, citedRanks, activeId, previewId, onOpen, onSimilar, onCopy, onFocus }) {
  const [expanded, setExpanded] = useState(false);
  // Always show passages the answer cites (and the keyboard-focused one), so links have a target.
  const visible = expanded ? group.hits : group.hits.filter((h, i) => i < GROUP_PREVIEW || h.rank <= citedRanks || h.chunk_id === activeId);
  const hidden = group.hits.length - visible.length;
  const best = group.hits[0];

  return (
    <li className="result group">
      <div className="result-head">
        <FileBadge name={group.filename} />
        <button className="result-file" onClick={() => onOpen(best)} title="Open in preview">
          {group.filename}
        </button>
        <span className="muted small">
          {group.hits.length} passage{group.hits.length === 1 ? "" : "s"}
        </span>
        <RelevanceMeter score={best.score} />
      </div>
      <ol className="group-hits">
        {visible.map((h) => (
          <li
            key={h.chunk_id}
            id={`hit-${h.chunk_id}`}
            data-hit={h.chunk_id}
            className={`group-hit ${h.chunk_id === activeId ? "active" : ""} ${h.chunk_id === previewId ? "previewing" : ""}`}
            onMouseDown={() => onFocus(h)}
          >
            <div className="result-head">
              <RankBadge rank={h.rank} cited={h.rank <= citedRanks} />
              <Location hit={h} />
              <RelevanceMeter score={h.score} />
            </div>
            <p className="passage">
              <HighlightedText text={h.text} highlights={h.highlights} />
            </p>
            <Footer hit={h} onOpen={onOpen} onSimilar={onSimilar} onCopy={onCopy} />
          </li>
        ))}
      </ol>
      {hidden > 0 && (
        <button className="text-btn more" onClick={() => setExpanded(true)}>
          Show {hidden} more passage{hidden === 1 ? "" : "s"}
        </button>
      )}
      {expanded && group.hits.length > GROUP_PREVIEW && (
        <button className="text-btn more" onClick={() => setExpanded(false)}>
          Show fewer
        </button>
      )}
    </li>
  );
}
