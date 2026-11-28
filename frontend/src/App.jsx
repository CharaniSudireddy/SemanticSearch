import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import DocumentPreview from "./DocumentPreview";
import DocumentsView from "./DocumentsView";
import { copyText, passageToText } from "./exporters";
import { ShortcutsHelp, Toast } from "./Extras";
import { EMPTY_FILTERS, toApiFilters } from "./filters";
import { MenuIcon, XIcon } from "./Icons";
import Nav from "./Nav";
import Overview from "./Overview";
import { GlobalDrop } from "./Upload";
import { useHashRoute } from "./useHashRoute";
import { useLocalStorage } from "./useLocalStorage";
import { useTheme } from "./useTheme";
import { useUploads } from "./useUploads";
import { CollectionsView, SearchesView, SettingsView } from "./Views";

const DEFAULT_SETTINGS = { mode: "hybrid", alpha: 0.6, rerank: false, topK: 10, minScore: 0.2, expand: "off" };
const ANSWER_SOURCES = 5; // passages sent to the LLM
const MAX_RECENT = 15;
const WATCH_POLL_MS = 4000;

const isTyping = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export default function App() {
  const [view, go] = useHashRoute();
  const [navOpen, setNavOpen] = useState(false);

  const [docs, setDocs] = useState([]);
  const [health, setHealth] = useState(null);
  const [watch, setWatch] = useState({ folders: [], errors: [], version: null });
  const [selected, setSelected] = useState(new Set()); // empty = search all
  const [query, setQuery] = useState("");
  const [storedSettings, setSettings] = useLocalStorage("ss.settings", DEFAULT_SETTINGS);
  const settings = { ...DEFAULT_SETTINGS, ...storedSettings };
  const { mode, alpha, rerank, topK, minScore, expand } = settings;
  const setSetting = (k, v) => setSettings((s) => ({ ...DEFAULT_SETTINGS, ...s, [k]: v }));

  const [themePref, setThemePref, cycleTheme] = useTheme();
  const [groupByDoc, setGroupByDoc] = useLocalStorage("ss.groupByDoc", false);
  const [aiEnabled, setAiEnabled] = useLocalStorage("ss.aiEnabled", true);
  const [model, setModel] = useLocalStorage("ss.model", "");
  const [llm, setLlm] = useState({ available: false, models: [], checked: false });

  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [activeTags, setActiveTags] = useLocalStorage("ss.activeTags", []);

  const [recent, setRecent] = useLocalStorage("ss.recent", []);
  const [saved, setSaved] = useLocalStorage("ss.saved", []);

  const [results, setResults] = useState(null);
  const [prevResults, setPrevResults] = useState(null); // to go back from "more like this"
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null); // {doc, hit?, matches?}
  const [showHelp, setShowHelp] = useState(false);
  const [activeId, setActiveId] = useState(null); // keyboard-focused passage
  const [toast, setToast] = useState(null);

  const [answer, setAnswer] = useState({ status: "idle", text: "" });
  const [answerSources, setAnswerSources] = useState([]);
  const answerAbort = useRef(null);

  const searchInput = useRef(null);
  const lastRunKey = useRef("");
  const lastQuery = useRef("");
  const watchVersion = useRef(null);

  const notify = useCallback((text) => {
    const id = Date.now();
    setToast({ id, text });
    setTimeout(() => setToast((t) => (t?.id === id ? null : t)), 2000);
  }, []);

  // ---------- data ----------
  const refreshDocs = useCallback(async () => {
    try {
      const [list, h] = await Promise.all([api.listDocuments(), api.health()]);
      setDocs(list);
      setHealth(h);
    } catch (e) {
      setError(`Can’t reach the search service: ${e.message}`);
    }
  }, []);

  const refreshWatch = useCallback(async () => {
    try {
      const s = await api.watchStatus();
      setWatch(s);
      if (watchVersion.current !== null && s.version !== watchVersion.current) refreshDocs();
      watchVersion.current = s.version;
    } catch {
      /* backend down — the banner already says so */
    }
  }, [refreshDocs]);

  useEffect(() => {
    refreshDocs();
    api
      .llmStatus()
      .then((s) => {
        setLlm({ ...s, checked: true });
        setModel((m) => (m && s.models.includes(m) ? m : s.default));
      })
      .catch(() => setLlm({ available: false, models: [], checked: true }));
  }, [refreshDocs, setModel]);

  // Watched folders change the index in the background; poll its version.
  useEffect(() => {
    refreshWatch();
    const t = setInterval(() => document.visibilityState === "visible" && refreshWatch(), WATCH_POLL_MS);
    return () => clearInterval(t);
  }, [refreshWatch]);

  const uploads = useUploads(refreshDocs);
  const addFilesAnywhere = useCallback(
    (files) => {
      uploads.addFiles(files);
      if (window.location.hash !== "#/documents") notify(`Uploading ${files.length} file${files.length === 1 ? "" : "s"}, progress is on Documents`);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [uploads.addFiles, notify]
  );

  const tagCounts = useMemo(() => {
    const m = new Map();
    for (const d of docs) for (const t of d.tags || []) m.set(t, (m.get(t) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [docs]);
  const allTags = useMemo(() => tagCounts.map(([t]) => t).sort((a, b) => a.localeCompare(b)), [tagCounts]);

  // Drop collection filters whose tag no longer exists.
  useEffect(() => {
    const known = new Set(allTags);
    if (docs.length && activeTags.some((t) => !known.has(t))) setActiveTags(activeTags.filter((t) => known.has(t)));
  }, [docs.length, allTags, activeTags, setActiveTags]);

  const fileTypes = useMemo(() => [...new Set(docs.map((d) => d.file_type))].sort(), [docs]);
  const apiFilters = useMemo(() => toApiFilters(filters, activeTags), [filters, activeTags]);

  // ---------- answer generation ----------
  const startAnswer = useCallback(
    async (q, hits, opts = {}) => {
      answerAbort.current?.abort();
      const useAi = opts.aiEnabled ?? aiEnabled;
      if (!useAi || !llm.available || !hits.length) {
        setAnswer({ status: "idle", text: "" });
        setAnswerSources([]);
        return;
      }
      const sources = hits.slice(0, ANSWER_SOURCES);
      const controller = new AbortController();
      answerAbort.current = controller;
      setAnswerSources(sources);
      setAnswer({ status: "streaming", text: "" });
      try {
        await api.streamAnswer(
          { query: q, chunkIds: sources.map((h) => h.chunk_id), model },
          (ev) => {
            if (ev.type === "token") setAnswer((a) => ({ ...a, text: a.text + ev.text }));
            else if (ev.type === "done") setAnswer((a) => ({ ...a, status: "done", tookMs: ev.took_ms }));
            else if (ev.type === "error") setAnswer((a) => ({ ...a, status: "error", error: ev.message }));
          },
          controller.signal
        );
      } catch (e) {
        if (e.name !== "AbortError") setAnswer({ status: "error", text: "", error: e.message });
      }
    },
    [aiEnabled, llm.available, model]
  );

  // ---------- search ----------
  function runKey(q, s, docIds, f) {
    return JSON.stringify({ q, ...s, docIds: [...docIds].sort(), f });
  }

  async function runSearch(q = query, override = {}) {
    q = q.trim();
    if (!q) return;
    if (view !== "overview") go("overview");
    const s = { mode, alpha, rerank, topK, minScore, expand, ...override };
    lastRunKey.current = runKey(q, s, selected, apiFilters);
    lastQuery.current = q;
    setSearching(true);
    setError("");
    setPrevResults(null);
    try {
      const res = await api.search({
        query: q,
        mode: s.mode,
        alpha: s.alpha,
        rerank: s.rerank,
        top_k: s.topK,
        min_score: s.minScore,
        doc_ids: selected.size ? [...selected] : null,
        filters: apiFilters,
        expand: llm.available ? s.expand : "off",
        model: model || null,
      });
      res.results.forEach((r, i) => (r.rank = i + 1));
      setResults(res);
      setActiveId(null);
      setRecent((list) => [{ query: q, ts: Date.now() }, ...list.filter((r) => r.query !== q)].slice(0, MAX_RECENT));
      startAnswer(q, res.results);
    } catch (e) {
      setError(e.message);
    } finally {
      setSearching(false);
    }
  }

  async function runSimilar(source) {
    if (view !== "overview") go("overview");
    setSearching(true);
    setError("");
    try {
      const res = await api.similar({
        chunk_id: source.chunk_id,
        top_k: topK,
        doc_ids: selected.size ? [...selected] : null,
        filters: apiFilters,
      });
      res.results.forEach((r, i) => (r.rank = i + 1));
      res.sourceHit = source;
      if (results?.mode !== "similar") setPrevResults(results);
      setResults(res);
      setActiveId(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(e.message);
    } finally {
      setSearching(false);
    }
  }

  function backFromSimilar() {
    setResults(prevResults);
    setPrevResults(null);
    setActiveId(null);
  }

  function clearResults() {
    answerAbort.current?.abort();
    setAnswer({ status: "idle", text: "" });
    setAnswerSources([]);
    setResults(null);
    setPrevResults(null);
    setActiveId(null);
    setQuery("");
    lastQuery.current = "";
    lastRunKey.current = "";
    focusSearch();
  }

  // Re-run the last search when settings or filters change.
  useEffect(() => {
    if (!results) return;
    if (results.mode === "similar") {
      const t = setTimeout(() => runSimilar(results.sourceHit), 300);
      return () => clearTimeout(t);
    }
    if (!lastQuery.current) return;
    const s = { mode, alpha, rerank, topK, minScore, expand };
    if (runKey(lastQuery.current, s, selected, apiFilters) === lastRunKey.current) return;
    const t = setTimeout(() => runSearch(lastQuery.current), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, alpha, rerank, topK, minScore, expand, selected, apiFilters]);

  function toggleAi(on) {
    setAiEnabled(on);
    if (results && lastQuery.current && results.mode !== "similar") startAnswer(lastQuery.current, results.results, { aiEnabled: on });
  }

  // ---------- history / saved ----------
  const savedEntry = saved.find((s) => s.query === query.trim());

  function saveEntry(q) {
    if (!q || saved.some((s) => s.query === q)) return;
    setSaved((list) => [{ query: q, settings: { mode, alpha, rerank, topK, minScore, expand }, ts: Date.now() }, ...list]);
    notify("Search saved");
  }

  function toggleSaved() {
    const q = query.trim();
    if (!q) return;
    if (savedEntry) setSaved((list) => list.filter((s) => s.query !== q));
    else saveEntry(q);
  }

  function restore(entry) {
    const s = { mode, alpha, rerank, topK, minScore, expand, ...(entry.settings || {}) };
    if (entry.settings) setSettings(s);
    setQuery(entry.query);
    runSearch(entry.query, s);
  }

  // ---------- navigation helpers ----------
  function focusSearch() {
    if (view !== "overview") go("overview");
    setTimeout(() => {
      searchInput.current?.focus();
      searchInput.current?.select();
    }, 30);
  }

  function searchInCollection(tag) {
    setActiveTags([tag]);
    notify(`Searching only “${tag}”`);
    focusSearch();
  }

  function searchSelected() {
    notify(`Searching ${selected.size} selected document${selected.size === 1 ? "" : "s"}`);
    focusSearch();
  }

  // ---------- documents ----------
  async function deleteDoc(id) {
    try {
      await api.deleteDocument(id);
      setSelected((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
      if (results) setResults({ ...results, results: results.results.filter((r) => r.doc_id !== id) });
      if (preview?.doc.id === id) setPreview(null);
      await refreshDocs();
      notify("Document deleted");
    } catch (e) {
      setError(e.message);
    }
  }

  async function setTags(id, tags) {
    try {
      const updated = await api.setTags(id, tags);
      setDocs((list) => list.map((d) => (d.id === id ? updated : d)));
      setPreview((p) => (p && p.doc.id === id ? { ...p, doc: { ...p.doc, tags: updated.tags } } : p));
    } catch (e) {
      setError(e.message);
    }
  }

  function toggleDoc(id) {
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }

  async function openPreview(hit) {
    try {
      const doc = await api.getDocument(hit.doc_id);
      const matches = results?.results.filter((r) => r.doc_id === hit.doc_id) ?? [hit];
      setPreview({ doc, hit, matches });
      setActiveId(hit.chunk_id);
    } catch (e) {
      setError(e.message);
    }
  }

  async function previewDoc(d) {
    try {
      setPreview({ doc: await api.getDocument(d.id), hit: null, matches: [] });
    } catch (e) {
      setError(e.message);
    }
  }

  const copyPassage = useCallback(
    async (hit) => {
      const ok = await copyText(passageToText(hit));
      notify(ok ? "Passage copied with its source" : "Couldn’t access the clipboard");
      return ok;
    },
    [notify]
  );

  function scrollToHit(chunkId) {
    const el = document.getElementById(`hit-${chunkId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("flash");
    void el.offsetWidth; // restart the animation
    el.classList.add("flash");
  }

  const groups = useMemo(() => {
    if (!results) return [];
    const byDoc = new Map();
    for (const r of results.results) {
      if (!byDoc.has(r.doc_id)) byDoc.set(r.doc_id, { doc_id: r.doc_id, filename: r.filename, hits: [] });
      byDoc.get(r.doc_id).hits.push(r);
    }
    return [...byDoc.values()]; // ordered by each document's best-ranked passage
  }, [results]);

  // ---------- keyboard ----------
  const findHit = (id) => results?.results.find((r) => r.chunk_id === id);

  const moveActive = useCallback(
    (delta) => {
      const ids = [...document.querySelectorAll("[data-hit]")].map((el) => Number(el.dataset.hit));
      if (!ids.length) return;
      const i = ids.indexOf(activeId);
      const next = ids[i < 0 ? (delta > 0 ? 0 : ids.length - 1) : Math.min(ids.length - 1, Math.max(0, i + delta))];
      setActiveId(next);
      document.getElementById(`hit-${next}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    },
    [activeId]
  );

  useEffect(() => {
    const onKey = (e) => {
      if (showHelp) return; // the help dialog handles its own keys
      const typing = isTyping(e.target);
      const mod = e.metaKey || e.ctrlKey;

      if ((mod && e.key.toLowerCase() === "k") || (!typing && e.key === "/")) {
        e.preventDefault();
        focusSearch();
        return;
      }
      if (preview) return; // the preview panel owns j/k/n/p/Esc while open
      // ↓ from the search box (suggestions closed) jumps into the results.
      if (e.target === searchInput.current && e.key === "ArrowDown" && !e.defaultPrevented && results?.results.length) {
        e.preventDefault();
        searchInput.current.blur();
        moveActive(1);
        return;
      }
      if (typing || mod || e.altKey) return;

      if (e.key === "?") {
        e.preventDefault();
        setShowHelp(true);
      } else if (e.key === "D" && e.shiftKey) {
        cycleTheme();
      } else if (view !== "overview" || !results?.results.length) {
        return;
      } else if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        moveActive(1);
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        moveActive(-1);
      } else if ((e.key === "Enter" || e.key === "o") && activeId != null) {
        e.preventDefault();
        const h = findHit(activeId);
        if (h) openPreview(h);
      } else if (e.key === "m" && activeId != null) {
        const h = findHit(activeId);
        if (h) runSimilar(h);
      } else if (e.key === "c" && activeId != null) {
        const h = findHit(activeId);
        if (h) copyPassage(h);
      } else if (e.key === "Escape" && activeId != null) {
        setActiveId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Close the mobile nav on Escape.
  useEffect(() => {
    if (!navOpen) return;
    const esc = (e) => e.key === "Escape" && setNavOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [navOpen]);

  const isSimilar = results?.mode === "similar";
  const citedRanks = answer.status === "idle" || isSimilar ? 0 : answerSources.length;

  const ctx = {
    go,
    docs,
    health,
    watch,
    refreshWatch,
    refreshDocs,
    uploads,
    tagCounts,
    allTags,
    fileTypes,
    selected,
    setSelected,
    toggleDoc,
    query,
    setQuery,
    settings,
    setSetting,
    groupByDoc,
    setGroupByDoc,
    aiEnabled,
    toggleAi,
    model,
    setModel,
    llm,
    filters,
    setFilters,
    activeTags,
    setActiveTags,
    apiFilters,
    recent,
    setRecent,
    saved,
    setSaved,
    savedEntry,
    toggleSaved,
    saveEntry,
    restore,
    maxRecent: MAX_RECENT,
    results,
    prevResults,
    searching,
    runSearch,
    runSimilar,
    backFromSimilar,
    clearResults,
    startAnswer,
    answer,
    answerSources,
    lastQuery,
    searchInput,
    groups,
    isSimilar,
    citedRanks,
    activeId,
    setActiveId,
    previewHitId: preview?.hit?.chunk_id,
    openPreview,
    previewDoc,
    copyPassage,
    scrollToHit,
    setTags,
    deleteDoc,
    focusSearch,
    searchInCollection,
    searchSelected,
    themePref,
    setThemePref,
    showShortcuts: () => setShowHelp(true),
  };

  const page =
    view === "documents" ? (
      <DocumentsView ctx={ctx} />
    ) : view === "collections" ? (
      <CollectionsView ctx={ctx} />
    ) : view === "recent" ? (
      <SearchesView ctx={ctx} kind="recent" />
    ) : view === "saved" ? (
      <SearchesView ctx={ctx} kind="saved" />
    ) : view === "settings" ? (
      <SettingsView ctx={ctx} />
    ) : (
      <Overview ctx={ctx} />
    );

  return (
    <div className={`shell ${preview ? "with-preview" : ""}`}>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <Nav
        view={view}
        go={go}
        counts={{ documents: docs.length, collections: tagCounts.length, recent: recent.length, saved: saved.length }}
        themePref={themePref}
        cycleTheme={cycleTheme}
        onShortcuts={() => setShowHelp(true)}
        uploadsBusy={uploads.busy}
        open={navOpen}
        onClose={() => setNavOpen(false)}
      />
      {navOpen && <div className="nav-scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />}

      <div className="workspace">
        <div className="mobile-bar">
          <button className="icon-btn" onClick={() => setNavOpen(true)} aria-label="Open navigation">
            <MenuIcon size={18} />
          </button>
          <strong>Semantic Search</strong>
        </div>

        <main id="main" className="content" key={view}>
          {error && (
            <div className="banner error" role="alert">
              <span>{error}</span>
              <button className="icon-btn" aria-label="Dismiss" onClick={() => setError("")}>
                <XIcon size={14} />
              </button>
            </div>
          )}
          {page}
        </main>
      </div>

      {preview && <DocumentPreview key={preview.doc.id + (preview.hit?.chunk_id ?? "")} {...preview} onClose={() => setPreview(null)} />}
      {showHelp && <ShortcutsHelp onClose={() => setShowHelp(false)} />}
      <GlobalDrop onFiles={addFilesAnywhere} />
      <Toast toast={toast} />
    </div>
  );
}
