import { useState } from "react";
import { timeAgo } from "./exporters";
import { ClockIcon, SearchIcon, StarIcon, TagIcon, XIcon } from "./Icons";
import { EXPAND, MODES } from "./SearchPanel";
import { ConfirmButton, FileBadge, Toggle } from "./ui";

/* ---------------- Collections ---------------- */

function passageCount(members) {
  const n = members.reduce((s, d) => s + d.num_chunks, 0);
  return `${n} passage${n === 1 ? "" : "s"}`;
}

function RenameForm({ name, onSave, onCancel }) {
  const [value, setValue] = useState(name);
  return (
    <form
      className="rename-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim() && value.trim() !== name) onSave(value.trim());
        else onCancel();
      }}
    >
      <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} aria-label="Collection name" onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onCancel())} />
      <button type="submit" className="primary-btn small">
        Save
      </button>
      <button type="button" className="ghost-btn small" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

export function CollectionsView({ ctx }) {
  const { docs, tagCounts } = ctx;
  const [renaming, setRenaming] = useState(null);

  // Collections are tags, so renaming / deleting rewrites the tags on each document.
  async function rewrite(tag, replacement) {
    for (const d of docs.filter((x) => x.tags?.includes(tag))) {
      const next = d.tags.filter((t) => t !== tag);
      if (replacement) next.push(replacement);
      await ctx.setTags(d.id, next);
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Collections</h1>
          <p>Group related documents with tags, then search inside a group. A document can belong to several collections.</p>
        </div>
      </header>

      {tagCounts.length === 0 ? (
        <div className="empty-state large">
          <TagIcon size={22} />
          <strong>No collections yet</strong>
          <span>On the Documents page, use the tag button on a document (or select several and choose “Add to collection”).</span>
          <button className="primary-btn" onClick={() => ctx.go("documents")}>
            Go to Documents
          </button>
        </div>
      ) : (
        <div className="collection-grid">
          {tagCounts.map(([tag, n]) => {
            const members = docs.filter((d) => d.tags?.includes(tag));
            const active = ctx.activeTags.includes(tag);
            return (
              <section key={tag} className={`panel collection-card ${active ? "active" : ""}`} aria-label={`Collection ${tag}`}>
                <div className="panel-head">
                  {renaming === tag ? (
                    <RenameForm
                      name={tag}
                      onCancel={() => setRenaming(null)}
                      onSave={async (v) => {
                        setRenaming(null);
                        await rewrite(tag, v);
                        if (active) ctx.setActiveTags(ctx.activeTags.map((t) => (t === tag ? v : t)));
                      }}
                    />
                  ) : (
                    <div>
                      <h3>{tag}</h3>
                      <p className="panel-sub">
                        {n} document{n === 1 ? "" : "s"} · {passageCount(members)}
                      </p>
                    </div>
                  )}
                  {active && <span className="meta-pill accent">Search filter on</span>}
                </div>
                <ul className="row-list tight">
                  {members.map((d) => (
                    <li key={d.id} className="row static">
                      <FileBadge name={d.filename} type={d.file_type} />
                      <button className="row-main link-like" onClick={() => ctx.previewDoc(d)}>
                        <span className="row-title">{d.filename}</span>
                      </button>
                      <button
                        className="icon-btn"
                        title={`Remove from “${tag}”`}
                        aria-label={`Remove ${d.filename} from ${tag}`}
                        onClick={() =>
                          ctx.setTags(
                            d.id,
                            d.tags.filter((t) => t !== tag)
                          )
                        }
                      >
                        <XIcon size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="card-actions">
                  <button className="primary-btn small" onClick={() => ctx.searchInCollection(tag)}>
                    <SearchIcon size={13} /> Search this collection
                  </button>
                  <button className="ghost-btn small" onClick={() => setRenaming(tag)}>
                    Rename
                  </button>
                  <ConfirmButton className="ghost-btn small danger" label={`Delete collection ${tag}`} title="Removes the tag; documents stay in your library" confirmLabel="Remove tag from all?" onConfirm={() => rewrite(tag, null)}>
                    Delete
                  </ConfirmButton>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ---------------- Recent & saved searches ---------------- */

function settingsSummary(s) {
  if (!s) return null;
  const mode = MODES.find((m) => m.id === s.mode)?.label;
  return [mode, s.rerank && "reranked", s.expand && s.expand !== "off" && EXPAND.find((x) => x.id === s.expand)?.label].filter(Boolean).join(" · ");
}

export function SearchesView({ ctx, kind }) {
  const saved = kind === "saved";
  const list = saved ? ctx.saved : ctx.recent;
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{saved ? "Saved searches" : "Recent searches"}</h1>
          <p>
            {saved
              ? "Searches you starred, with the mode and options they were saved with. Running one restores those settings."
              : `Your last ${ctx.maxRecent} searches, stored in this browser only.`}
          </p>
        </div>
        {!saved && list.length > 0 && (
          <ConfirmButton className="ghost-btn" label="Clear history" confirmLabel="Clear all history?" onConfirm={() => ctx.setRecent([])}>
            Clear history
          </ConfirmButton>
        )}
      </header>

      {list.length === 0 ? (
        <div className="empty-state large">
          {saved ? <StarIcon size={22} /> : <ClockIcon size={22} />}
          <strong>{saved ? "Nothing saved yet" : "No searches yet"}</strong>
          <span>{saved ? "Use the star in the search box to keep a search you’ll run again." : "Searches you run from Overview will appear here."}</span>
          <button className="primary-btn" onClick={() => ctx.focusSearch()}>
            Start a search
          </button>
        </div>
      ) : (
        <section className="panel">
          <ul className="row-list searches">
            {list.map((e) => {
              const isSaved = ctx.saved.some((s) => s.query === e.query);
              return (
                <li key={e.query} className="row static">
                  {saved ? <StarIcon size={15} className="row-icon star" /> : <ClockIcon size={15} className="row-icon" />}
                  <button className="row-main link-like" onClick={() => ctx.restore(e)} title="Run this search">
                    <span className="row-title">{e.query}</span>
                    {saved && <span className="row-sub">{settingsSummary(e.settings)}</span>}
                  </button>
                  <span className="row-meta">{timeAgo(e.ts)}</span>
                  {saved ? (
                    <button className="icon-btn" title="Remove from saved" aria-label={`Remove ${e.query} from saved`} onClick={() => ctx.setSaved((l) => l.filter((x) => x.query !== e.query))}>
                      <XIcon size={14} />
                    </button>
                  ) : (
                    <button
                      className={`icon-btn ${isSaved ? "starred" : ""}`}
                      title={isSaved ? "Saved" : "Save this search"}
                      aria-label={isSaved ? `${e.query} is saved` : `Save ${e.query}`}
                      aria-pressed={isSaved}
                      onClick={() => !isSaved && ctx.saveEntry(e.query)}
                    >
                      <StarIcon size={14} fill={isSaved ? "currentColor" : "none"} />
                    </button>
                  )}
                  <button className="ghost-btn small" onClick={() => ctx.restore(e)}>
                    Run
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

/* ---------------- Settings ---------------- */

export function SettingsView({ ctx }) {
  const { settings: s, setSetting, llm, health } = ctx;
  return (
    <div className="page narrow">
      <header className="page-head">
        <div>
          <h1>Settings</h1>
          <p>Defaults for every search. They’re saved in this browser and also adjustable from Options under the search box.</p>
        </div>
      </header>

      <section className="panel settings-section" aria-labelledby="set-search">
        <h3 id="set-search">Search</h3>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label">Default mode</span>
            <span className="setting-hint">{MODES.find((m) => m.id === s.mode).hint}</span>
          </div>
          <div className="seg small" role="radiogroup" aria-label="Default search mode">
            {MODES.map((m) => (
              <button key={m.id} role="radio" aria-checked={s.mode === m.id} className={s.mode === m.id ? "on" : ""} onClick={() => setSetting("mode", m.id)}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label">Hybrid balance</span>
            <span className="setting-hint">Weight given to meaning versus exact keywords in Hybrid mode.</span>
          </div>
          <label className="balance">
            <span>Keywords</span>
            <input type="range" min="0" max="1" step="0.05" value={s.alpha} onChange={(e) => setSetting("alpha", Number(e.target.value))} aria-label="Hybrid balance" />
            <span>Meaning</span>
            <code>{Math.round(s.alpha * 100)}%</code>
          </label>
        </div>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label">Minimum relevance</span>
            <span className="setting-hint">Passages scoring below this are hidden.</span>
          </div>
          <label className="balance">
            <input type="range" min="0" max="0.8" step="0.05" value={s.minScore} onChange={(e) => setSetting("minScore", Number(e.target.value))} aria-label="Minimum relevance" />
            <code>{s.minScore.toFixed(2)}</code>
          </label>
        </div>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label">Results per search</span>
          </div>
          <select value={s.topK} onChange={(e) => setSetting("topK", Number(e.target.value))} aria-label="Results per search">
            {[5, 10, 20, 50].map((n) => (
              <option key={n} value={n}>
                {n} passages
              </option>
            ))}
          </select>
        </div>
        <Toggle label="Cross-encoder rerank" hint="Re-scores the top candidates with a second model. Slower, more precise." checked={s.rerank} onChange={(v) => setSetting("rerank", v)} />
        <Toggle label="Group results by document" hint="Show one card per file with its matching passages." checked={ctx.groupByDoc} onChange={ctx.setGroupByDoc} />
      </section>

      <section className="panel settings-section" aria-labelledby="set-ai">
        <h3 id="set-ai">AI answers</h3>
        <p className={`status-line ${llm.available ? "ok" : "off"}`}>
          <span className="status-dot" aria-hidden="true" />
          {llm.checked ? (llm.available ? `Ollama connected · ${llm.models.length} model${llm.models.length === 1 ? "" : "s"} installed` : "Ollama isn’t reachable. Run “ollama serve” to enable answers and query expansion.") : "Checking Ollama…"}
        </p>
        <Toggle label="Write an answer for each search" hint="A local model summarises the top 5 passages, citing each claim." checked={ctx.aiEnabled && llm.available} disabled={!llm.available} onChange={ctx.toggleAi} />
        {llm.available && (
          <div className="setting">
            <div className="setting-text">
              <span className="setting-label">Model</span>
              <span className="setting-hint">Used for answers and query expansion.</span>
            </div>
            <select value={ctx.model} onChange={(e) => ctx.setModel(e.target.value)} aria-label="Model">
              {llm.models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>
        )}
        <div className={`setting ${llm.available ? "" : "disabled"}`}>
          <div className="setting-text">
            <span className="setting-label">Query expansion</span>
            <span className="setting-hint">{EXPAND.find((x) => x.id === s.expand).hint}.</span>
          </div>
          <div className="seg small" role="radiogroup" aria-label="Query expansion">
            {EXPAND.map((x) => (
              <button key={x.id} role="radio" aria-checked={s.expand === x.id} disabled={!llm.available} className={s.expand === x.id ? "on" : ""} onClick={() => setSetting("expand", x.id)}>
                {x.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="panel settings-section" aria-labelledby="set-look">
        <h3 id="set-look">Appearance</h3>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label">Theme</span>
            <span className="setting-hint">System follows your operating system.</span>
          </div>
          <div className="seg small" role="radiogroup" aria-label="Theme">
            {["system", "light", "dark"].map((t) => (
              <button key={t} role="radio" aria-checked={ctx.themePref === t} className={ctx.themePref === t ? "on" : ""} onClick={() => ctx.setThemePref(t)}>
                {t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label">Keyboard shortcuts</span>
            <span className="setting-hint">Press ? anywhere to see them.</span>
          </div>
          <button className="ghost-btn" onClick={ctx.showShortcuts}>
            View shortcuts
          </button>
        </div>
      </section>

      <section className="panel settings-section" aria-labelledby="set-index">
        <h3 id="set-index">Index</h3>
        <dl className="facts">
          <div>
            <dt>Embedding model</dt>
            <dd className="mono">{health?.model ?? "—"}</dd>
          </div>
          <div>
            <dt>Vectors stored</dt>
            <dd>{health ? health.vectors.toLocaleString() : "—"}</dd>
          </div>
          <div>
            <dt>Documents</dt>
            <dd>{health ? health.documents : "—"}</dd>
          </div>
        </dl>
      </section>

      <section className="panel settings-section" aria-labelledby="set-data">
        <h3 id="set-data">Browser data</h3>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label">Search history</span>
            <span className="setting-hint">{ctx.recent.length} recent search{ctx.recent.length === 1 ? "" : "es"} stored.</span>
          </div>
          <ConfirmButton className="ghost-btn danger" label="Clear search history" disabled={!ctx.recent.length} confirmLabel="Clear history?" onConfirm={() => ctx.setRecent([])}>
            Clear
          </ConfirmButton>
        </div>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label">Saved searches</span>
            <span className="setting-hint">{ctx.saved.length} saved.</span>
          </div>
          <ConfirmButton className="ghost-btn danger" label="Remove all saved searches" disabled={!ctx.saved.length} confirmLabel="Remove all?" onConfirm={() => ctx.setSaved([])}>
            Remove all
          </ConfirmButton>
        </div>
      </section>
    </div>
  );
}
