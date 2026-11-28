import { useMemo } from "react";
import AnswerPanel, { ConfidenceNote, ConfidencePill } from "./AnswerPanel";
import { formatBytes, timeAgo } from "./exporters";
import { ExportMenu } from "./Extras";
import { ArrowLeftIcon, ArrowRightIcon, ClockIcon, SearchIcon, SimilarIcon, TagIcon, WandIcon, XIcon } from "./Icons";
import { DocumentGroup, ResultCard, ResultsSkeleton } from "./Results";
import SearchPanel from "./SearchPanel";
import { Dropzone, UploadQueue } from "./Upload";
import { FileBadge } from "./ui";

const TYPE_ORDER = ["pdf", "docx", "md", "txt", "html", "htm", "csv", "json"];

function Stat({ label, value, detail }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {detail && <span className="stat-detail">{detail}</span>}
    </div>
  );
}

/** Dashboard built only from real index data: nothing here is estimated or invented. */
function Dashboard({ ctx }) {
  const { docs, tagCounts, health, watch, recent, go } = ctx;
  const stats = useMemo(() => {
    const passages = docs.reduce((n, d) => n + d.num_chunks, 0);
    const bytes = docs.reduce((n, d) => n + d.size_bytes, 0);
    const weekAgo = Date.now() / 1000 - 7 * 86400;
    const thisWeek = docs.filter((d) => d.created_at >= weekAgo).length;
    const types = new Map();
    for (const d of docs) types.set(d.file_type, (types.get(d.file_type) || 0) + 1);
    const typeList = [...types.entries()].sort((a, b) => b[1] - a[1] || TYPE_ORDER.indexOf(a[0]) - TYPE_ORDER.indexOf(b[0]));
    const tagged = docs.filter((d) => d.tags?.length).length;
    const watched = docs.filter((d) => d.source_path).length;
    return { passages, bytes, thisWeek, typeList, tagged, watched };
  }, [docs]);

  if (!docs.length) {
    return (
      <section className="onboarding" aria-labelledby="onb-title">
        <h2 id="onb-title">Start by adding a few documents</h2>
        <p>Drop in PDFs, Word files, Markdown or text. Each one is split into passages and indexed for meaning and keywords, so you can ask questions in plain language.</p>
        <Dropzone onFiles={ctx.uploads.addFiles} busy={ctx.uploads.busy} />
        <UploadQueue uploads={ctx.uploads} />
        <p className="muted small">
          Or keep a folder in sync from{" "}
          <button className="text-btn inline" onClick={() => go("documents")}>
            Documents → Watched folders
          </button>
          .
        </p>
      </section>
    );
  }

  return (
    <div className="dashboard">
      <section className="stats" aria-label="Library statistics">
        <Stat label="Documents" value={docs.length} detail={stats.thisWeek ? `${stats.thisWeek} added in the last 7 days` : "None added in the last 7 days"} />
        <Stat label="Indexed passages" value={(health?.chunks ?? stats.passages).toLocaleString()} detail={`${(stats.passages / docs.length).toFixed(1)} per document on average`} />
        <Stat label="Library size" value={formatBytes(stats.bytes)} detail={`${stats.typeList.length} file type${stats.typeList.length === 1 ? "" : "s"}`} />
        <Stat
          label="Collections"
          value={tagCounts.length}
          detail={stats.tagged ? `${stats.tagged} of ${docs.length} documents tagged` : "No documents tagged yet"}
        />
      </section>

      <section className="panel type-mix" aria-label="Documents by file type">
        <div className="panel-head">
          <h3>Library by file type</h3>
          {watch.folders.length > 0 && (
            <span className="muted small">
              {stats.watched} synced from {watch.folders.length} watched folder{watch.folders.length === 1 ? "" : "s"}
            </span>
          )}
        </div>
        <div className="mix-bar" role="img" aria-label={stats.typeList.map(([t, n]) => `${n} ${t}`).join(", ")}>
          {stats.typeList.map(([t, n]) => (
            <span key={t} className={`mix ext-${t}`} style={{ flexGrow: n }} title={`${n} ${t.toUpperCase()}`} />
          ))}
        </div>
        <ul className="mix-legend">
          {stats.typeList.map(([t, n]) => (
            <li key={t}>
              <span className={`swatch ext-${t}`} aria-hidden="true" />
              {t.toUpperCase()} <b>{n}</b>
            </li>
          ))}
        </ul>
      </section>

      <div className="dash-grid">
        <section className="panel" aria-labelledby="recent-uploads">
          <div className="panel-head">
            <h3 id="recent-uploads">Recently added</h3>
            <button className="text-btn" onClick={() => go("documents")}>
              All documents <ArrowRightIcon size={13} />
            </button>
          </div>
          <ul className="row-list">
            {docs.slice(0, 5).map((d) => (
              <li key={d.id}>
                <button className="row" onClick={() => ctx.previewDoc(d)}>
                  <FileBadge name={d.filename} type={d.file_type} />
                  <span className="row-main">
                    <span className="row-title">{d.filename}</span>
                    <span className="row-sub">
                      {d.num_chunks} passage{d.num_chunks === 1 ? "" : "s"} · {formatBytes(d.size_bytes)}
                    </span>
                  </span>
                  <span className="row-meta">{timeAgo(d.created_at * 1000)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel" aria-labelledby="dash-collections">
          <div className="panel-head">
            <h3 id="dash-collections">Collections</h3>
            <button className="text-btn" onClick={() => go("collections")}>
              Manage <ArrowRightIcon size={13} />
            </button>
          </div>
          {tagCounts.length === 0 ? (
            <div className="empty-inline">
              <TagIcon size={16} />
              <span>
                Group related documents with tags, then search inside one group.{" "}
                <button className="text-btn inline" onClick={() => go("documents")}>
                  Tag documents
                </button>
              </span>
            </div>
          ) : (
            <ul className="row-list">
              {tagCounts.slice(0, 6).map(([t, n]) => (
                <li key={t}>
                  <button className="row" onClick={() => ctx.searchInCollection(t)} title={`Search only “${t}”`}>
                    <span className="tag-dot" aria-hidden="true" />
                    <span className="row-main">
                      <span className="row-title">{t}</span>
                    </span>
                    <span className="row-meta">
                      {n} doc{n === 1 ? "" : "s"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" aria-labelledby="dash-recent">
          <div className="panel-head">
            <h3 id="dash-recent">Recent searches</h3>
            {recent.length > 0 && (
              <button className="text-btn" onClick={() => go("recent")}>
                History <ArrowRightIcon size={13} />
              </button>
            )}
          </div>
          {recent.length === 0 ? (
            <div className="empty-inline">
              <ClockIcon size={16} />
              <span>Your searches will be listed here so you can run them again.</span>
            </div>
          ) : (
            <ul className="row-list">
              {recent.slice(0, 5).map((r) => (
                <li key={r.query}>
                  <button className="row" onClick={() => ctx.restore(r)}>
                    <SearchIcon size={14} className="row-icon" />
                    <span className="row-main">
                      <span className="row-title">{r.query}</span>
                    </span>
                    <span className="row-meta">{timeAgo(r.ts)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function ResultsArea({ ctx }) {
  const { results, answer, answerSources, groups, groupByDoc, settings, isSimilar, citedRanks } = ctx;
  return (
    <div className={ctx.searching ? "results-area loading" : "results-area"}>
      {isSimilar ? (
        <div className="similar-banner">
          {ctx.prevResults && (
            <button className="ghost-btn" onClick={ctx.backFromSimilar}>
              <ArrowLeftIcon size={13} /> Back to results
            </button>
          )}
          <span className="eyebrow">
            <SimilarIcon size={12} /> More like this
          </span>
          <p>
            Passages closest in meaning to a passage from <b>{results.source.filename}</b>:
          </p>
          <blockquote>
            {results.source.text.slice(0, 220).trim()}
            {results.source.text.length > 220 ? "…" : ""}
          </blockquote>
        </div>
      ) : (
        <AnswerPanel
          query={ctx.lastQuery.current}
          answer={answer}
          sources={answerSources}
          model={ctx.model}
          confidence={results.confidence}
          onRegenerate={() => ctx.startAnswer(ctx.lastQuery.current, results.results)}
          onCite={ctx.scrollToHit}
        />
      )}

      {!isSimilar && answer.status === "idle" && results.results.length > 0 && <ConfidenceNote confidence={results.confidence} />}

      {(results.expansions?.length > 0 || results.expansion_error) && (
        <div className="expansions">
          <WandIcon size={13} />
          {results.expansion_error ? (
            <span className="muted">{results.expansion_error}</span>
          ) : results.expand === "hyde" ? (
            <details>
              <summary>Also searched with a drafted answer</summary>
              <p>{results.expansions[0]}</p>
            </details>
          ) : (
            <>
              <span className="muted">Also searched:</span>
              {results.expansions.map((x) => (
                <button key={x} className="chip" onClick={() => (ctx.setQuery(x), ctx.runSearch(x, { expand: "off" }))} title="Search for this instead">
                  {x}
                </button>
              ))}
            </>
          )}
        </div>
      )}

      <section aria-labelledby="passages-title">
        <div className="results-meta">
          <h2 id="passages-title">
            {results.results.length} passage{results.results.length === 1 ? "" : "s"}
            {groupByDoc && ` in ${groups.length} document${groups.length === 1 ? "" : "s"}`}
          </h2>
          <span className="meta-pill">{results.mode}</span>
          <span className="meta-pill">{results.took_ms} ms</span>
          {!isSimilar && settings.minScore > 0 && <span className="meta-pill">≥ {settings.minScore.toFixed(2)}</span>}
          {!isSimilar && answer.status === "idle" && <ConfidencePill confidence={results.confidence} />}
          <span className="meta-right">
            <span className="legend" aria-label="Highlight legend">
              <mark className="hl-passage">closest sentence</mark>
              {!isSimilar && <mark className="hl-term">your terms</mark>}
            </span>
            {results.results.length > 0 && (
              <ExportMenu
                getReport={() => ({
                  query: ctx.lastQuery.current,
                  results,
                  answer: isSimilar ? null : answer,
                  sources: answerSources,
                  settings: { alpha: settings.alpha, rerank: settings.rerank },
                })}
              />
            )}
          </span>
        </div>

        {results.results.length === 0 && (
          <div className="empty-state">
            <SearchIcon size={22} />
            <strong>No passages matched</strong>
            <span>
              {ctx.apiFilters && "Filters are narrowing the search; try clearing some. "}
              {settings.minScore > 0 && "Lowering the minimum relevance in Options may help. "}
              {settings.mode === "keyword" && "Keyword mode needs exact terms; try Semantic or Hybrid."}
            </span>
          </div>
        )}

        {groupByDoc ? (
          <ol className="results">
            {groups.map((g) => (
              <DocumentGroup
                key={g.doc_id}
                group={g}
                citedRanks={citedRanks}
                activeId={ctx.activeId}
                previewId={ctx.previewHitId}
                onOpen={ctx.openPreview}
                onSimilar={ctx.runSimilar}
                onCopy={ctx.copyPassage}
                onFocus={(h) => ctx.setActiveId(h.chunk_id)}
              />
            ))}
          </ol>
        ) : (
          <ol className="results">
            {results.results.map((r) => (
              <ResultCard
                key={r.chunk_id}
                hit={r}
                cited={r.rank <= citedRanks}
                active={r.chunk_id === ctx.activeId}
                previewing={r.chunk_id === ctx.previewHitId}
                onOpen={ctx.openPreview}
                onSimilar={ctx.runSimilar}
                onCopy={ctx.copyPassage}
                onFocus={() => ctx.setActiveId(r.chunk_id)}
              />
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

export default function Overview({ ctx }) {
  const { results, searching, docs } = ctx;
  const showResults = results || searching;
  return (
    <div className="overview">
      <header className={`search-hero ${showResults ? "compact" : ""}`}>
        {!showResults && (
          <div className="hero-copy">
            <h1>What are you looking for?</h1>
            <p>
              {docs.length
                ? `Ask in your own words. Answers come only from your ${docs.length} document${docs.length === 1 ? "" : "s"}, with the passages they’re based on.`
                : "Ask in your own words once you’ve added some documents."}
            </p>
          </div>
        )}
        <SearchPanel ctx={ctx} hero={!showResults} />
        {showResults && (
          <div className="results-nav">
            <button className="text-btn" onClick={ctx.clearResults}>
              <XIcon size={13} /> Clear search
            </button>
          </div>
        )}
      </header>

      {!results && searching && <ResultsSkeleton />}
      {results && <ResultsArea ctx={ctx} />}
      {!showResults && <Dashboard ctx={ctx} />}
    </div>
  );
}
