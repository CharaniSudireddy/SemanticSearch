import { useState } from "react";
import FilterBar from "./FilterBar";
import { ChevronDownIcon, SlidersIcon, WandIcon } from "./Icons";
import SearchBox from "./SearchBox";

export const MODES = [
  { id: "hybrid", label: "Hybrid", hint: "Meaning and keywords, blended. The best default for most questions." },
  { id: "semantic", label: "Semantic", hint: "Matches meaning, even when your documents use different words." },
  { id: "keyword", label: "Keyword", hint: "Matches the exact terms you type (BM25). Best for names, codes and IDs." },
];

export const EXPAND = [
  { id: "off", label: "Off", hint: "Search with your query as typed" },
  { id: "multi", label: "Rephrase", hint: "The model writes 3 rephrasings; results are merged" },
  { id: "hyde", label: "HyDE", hint: "The model drafts a likely answer, which is searched alongside your query" },
];

/** Search mode as a radio group with a plain-language description of the selection. */
export function ModeSelector({ mode, setMode, alpha, setAlpha }) {
  const current = MODES.find((m) => m.id === mode);
  return (
    <div className="mode-selector">
      <div className="seg" role="radiogroup" aria-label="Search mode">
        {MODES.map((m) => (
          <button key={m.id} role="radio" aria-checked={mode === m.id} className={mode === m.id ? "on" : ""} onClick={() => setMode(m.id)}>
            {m.label}
          </button>
        ))}
      </div>
      <p className="mode-hint">{current.hint}</p>
      {mode === "hybrid" && (
        <label className="balance" title="How much weight meaning gets versus exact keywords">
          <span>Keywords</span>
          <input type="range" min="0" max="1" step="0.05" value={alpha} onChange={(e) => setAlpha(Number(e.target.value))} aria-label="Balance between keywords and meaning" />
          <span>Meaning</span>
          <code>{Math.round(alpha * 100)}%</code>
        </label>
      )}
    </div>
  );
}

/** Retrieval / answer options, collapsed behind a summary line. */
function SearchOptions({ s, setSetting, groupByDoc, setGroupByDoc, aiEnabled, onToggleAi, llm, model, setModel }) {
  const [open, setOpen] = useState(false);
  const summary = [
    `${s.topK} results`,
    s.minScore > 0 ? `min relevance ${s.minScore.toFixed(2)}` : "no relevance cut-off",
    s.rerank && "reranked",
    llm.available && aiEnabled ? "AI answer on" : "AI answer off",
    llm.available && s.expand !== "off" && `expansion: ${EXPAND.find((x) => x.id === s.expand).label}`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={`options ${open ? "open" : ""}`}>
      <button className="options-toggle" aria-expanded={open} aria-controls="search-options" onClick={() => setOpen((o) => !o)}>
        <SlidersIcon size={14} />
        <span className="options-title">Options</span>
        <span className="options-summary">{summary}</span>
        <ChevronDownIcon size={14} className="chev" />
      </button>
      {open && (
        <div className="options-grid" id="search-options">
          <label className="field">
            <span className="field-label">Minimum relevance</span>
            <span className="field-row">
              <input type="range" min="0" max="0.8" step="0.05" value={s.minScore} onChange={(e) => setSetting("minScore", Number(e.target.value))} />
              <code>{s.minScore.toFixed(2)}</code>
            </span>
            <span className="field-hint">Hide passages scoring below this.</span>
          </label>
          <label className="field">
            <span className="field-label">Results</span>
            <select value={s.topK} onChange={(e) => setSetting("topK", Number(e.target.value))}>
              {[5, 10, 20, 50].map((n) => (
                <option key={n} value={n}>
                  {n} passages
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" className="switch" checked={s.rerank} onChange={(e) => setSetting("rerank", e.target.checked)} />
            <span>
              Cross-encoder rerank
              <small>Slower, more precise ordering</small>
            </span>
          </label>
          <label className="check">
            <input type="checkbox" className="switch" checked={groupByDoc} onChange={(e) => setGroupByDoc(e.target.checked)} />
            <span>
              Group by document
              <small>One card per file</small>
            </span>
          </label>
          <label className={`check ${llm.available ? "" : "disabled"}`}>
            <input type="checkbox" className="switch" checked={aiEnabled && llm.available} disabled={!llm.available} onChange={(e) => onToggleAi(e.target.checked)} />
            <span>
              AI answer
              <small>{llm.available ? "Summarise the top passages with citations" : "Needs Ollama running (ollama serve)"}</small>
            </span>
          </label>
          <div className={`field ${llm.available ? "" : "disabled"}`}>
            <span className="field-label">
              <WandIcon size={13} /> Query expansion
            </span>
            <div className="seg small" role="radiogroup" aria-label="Query expansion">
              {EXPAND.map((x) => (
                <button key={x.id} role="radio" aria-checked={s.expand === x.id} disabled={!llm.available} className={s.expand === x.id ? "on" : ""} title={x.hint} onClick={() => setSetting("expand", x.id)}>
                  {x.label}
                </button>
              ))}
            </div>
            <span className="field-hint">{EXPAND.find((x) => x.id === s.expand).hint}. Adds a few seconds.</span>
          </div>
          {llm.available && (
            <label className="field">
              <span className="field-label">Model</span>
              <select value={model} onChange={(e) => setModel(e.target.value)}>
                {llm.models.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
    </div>
  );
}

export default function SearchPanel({ ctx, hero }) {
  const { settings: s, setSetting } = ctx;
  return (
    <div className={`search-panel ${hero ? "hero" : ""}`}>
      <SearchBox
        query={ctx.query}
        setQuery={ctx.setQuery}
        onSubmit={() => ctx.runSearch()}
        onPick={ctx.restore}
        recent={ctx.recent}
        saved={ctx.saved}
        savedEntry={ctx.savedEntry}
        toggleSaved={ctx.toggleSaved}
        searching={ctx.searching}
        inputRef={ctx.searchInput}
        placeholder={ctx.docs.length ? "Ask about your documents…" : "Add documents, then ask a question…"}
      />
      <div className="search-controls">
        <ModeSelector mode={s.mode} setMode={(v) => setSetting("mode", v)} alpha={s.alpha} setAlpha={(v) => setSetting("alpha", v)} />
        <SearchOptions
          s={s}
          setSetting={setSetting}
          groupByDoc={ctx.groupByDoc}
          setGroupByDoc={ctx.setGroupByDoc}
          aiEnabled={ctx.aiEnabled}
          onToggleAi={ctx.toggleAi}
          llm={ctx.llm}
          model={ctx.model}
          setModel={ctx.setModel}
        />
      </div>
      <FilterBar filters={ctx.filters} setFilters={ctx.setFilters} types={ctx.fileTypes} activeTags={ctx.activeTags} setActiveTags={ctx.setActiveTags} />
    </div>
  );
}
