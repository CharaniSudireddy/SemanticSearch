import { useMemo, useState } from "react";
import { api } from "./api";
import { formatBytes, timeAgo } from "./exporters";
import { AlertIcon, EyeIcon, FolderIcon, PlusIcon, SearchIcon, TagIcon, TrashIcon, XIcon } from "./Icons";
import { Dropzone, UploadQueue } from "./Upload";
import { ConfirmButton, FileBadge, TagInput } from "./ui";

const SORTS = {
  newest: { label: "Newest first", fn: (a, b) => b.created_at - a.created_at },
  name: { label: "Name", fn: (a, b) => a.filename.localeCompare(b.filename) },
  size: { label: "Largest", fn: (a, b) => b.size_bytes - a.size_bytes },
  passages: { label: "Most passages", fn: (a, b) => b.num_chunks - a.num_chunks },
};

function shortPath(p) {
  const parts = p.split("/").filter(Boolean);
  return parts.length > 3 ? `…/${parts.slice(-3).join("/")}` : p;
}

/** Folders kept in sync with the index (status is polled by the app shell). */
function WatchedFolders({ watch, refreshWatch, onChange }) {
  const [adding, setAdding] = useState(false);
  const [path, setPath] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function add(e) {
    e.preventDefault();
    if (!path.trim()) return;
    setBusy(true);
    setError("");
    try {
      await api.watchAdd(path.trim());
      setPath("");
      setAdding(false);
      await refreshWatch();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(p) {
    try {
      await api.watchRemove(p);
      await refreshWatch();
      onChange();
    } catch (err) {
      setError(err.message);
    }
  }

  const recentErrors = watch.errors.filter((e) => Date.now() / 1000 - e.ts < 600).slice(-3);

  return (
    <section className="panel" aria-labelledby="watched-title">
      <div className="panel-head">
        <div>
          <h3 id="watched-title">Watched folders</h3>
          <p className="panel-sub">Supported files in these folders are indexed and kept in sync as they’re added, edited or deleted.</p>
        </div>
        {!adding && (
          <button className="ghost-btn" onClick={() => setAdding(true)}>
            <PlusIcon size={14} /> Add folder
          </button>
        )}
      </div>
      {adding && (
        <form className="watch-form" onSubmit={add}>
          <label className="sr-only" htmlFor="watch-path">
            Folder path
          </label>
          <input
            id="watch-path"
            autoFocus
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="/Users/you/Documents/notes"
            onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setAdding(false))}
          />
          <button type="button" className="ghost-btn" onClick={() => (setAdding(false), setError(""))}>
            Cancel
          </button>
          <button type="submit" className="primary-btn" disabled={busy || !path.trim()}>
            {busy ? "Adding…" : "Watch folder"}
          </button>
        </form>
      )}
      {error && <div className="inline-error">{error}</div>}
      {watch.folders.length === 0 && !adding ? (
        <div className="empty-inline">
          <FolderIcon size={16} />
          <span>No folders yet. Watching a folder is the easiest way to keep notes or reports searchable.</span>
        </div>
      ) : (
        <ul className="row-list">
          {watch.folders.map((f) => (
            <li key={f.path} className="row static" title={f.path}>
              <FolderIcon size={16} className="row-icon accent" />
              <span className="row-main">
                <span className="row-title mono">{shortPath(f.path)}</span>
                <span className="row-sub">
                  {f.scanning ? (
                    <>
                      <span className="spinner xs" /> Scanning…
                    </>
                  ) : (
                    <>
                      <span className="live-dot" aria-hidden="true" /> {f.documents} file{f.documents === 1 ? "" : "s"} indexed
                      {f.last_sync && ` · synced ${timeAgo(f.last_sync * 1000)}`}
                    </>
                  )}
                </span>
              </span>
              <ConfirmButton label="Stop watching" title="Stop watching. Its documents are removed from the index; files on disk are untouched." confirmLabel="Stop watching?" onConfirm={() => remove(f.path)}>
                <XIcon size={14} />
              </ConfirmButton>
            </li>
          ))}
        </ul>
      )}
      {recentErrors.map((e) => (
        <div key={e.path + e.ts} className="inline-error small" title={e.path}>
          <AlertIcon size={12} /> {e.path.split("/").pop()}: {e.message}
        </div>
      ))}
    </section>
  );
}

export default function DocumentsView({ ctx }) {
  const { docs, selected, toggleDoc, setSelected, allTags } = ctx;
  const [q, setQ] = useState("");
  const [type, setType] = useState("all");
  const [sort, setSort] = useState("newest");
  const [editing, setEditing] = useState(null);
  const [bulk, setBulk] = useState(false);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return docs
      .filter((d) => (type === "all" || d.file_type === type) && (!needle || d.filename.toLowerCase().includes(needle) || d.tags?.some((t) => t.toLowerCase().includes(needle))))
      .sort(SORTS[sort].fn);
  }, [docs, q, type, sort]);

  const allShownSelected = shown.length > 0 && shown.every((d) => selected.has(d.id));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Documents</h1>
          <p>
            {docs.length} document{docs.length === 1 ? "" : "s"} · {docs.reduce((n, d) => n + d.num_chunks, 0).toLocaleString()} indexed passages
          </p>
        </div>
      </header>

      <div className="upload-area">
        <Dropzone onFiles={ctx.uploads.addFiles} busy={ctx.uploads.busy} />
        <UploadQueue uploads={ctx.uploads} />
      </div>

      <section className="panel table-panel" aria-labelledby="library-title">
        <div className="panel-head">
          <h3 id="library-title">Library</h3>
          <div className="toolbar">
            <label className="search-mini">
              <SearchIcon size={14} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name or tag" aria-label="Filter documents by name or tag" />
            </label>
            <select value={type} onChange={(e) => setType(e.target.value)} aria-label="File type">
              <option value="all">All types</option>
              {ctx.fileTypes.map((t) => (
                <option key={t} value={t}>
                  {t.toUpperCase()}
                </option>
              ))}
            </select>
            <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
              {Object.entries(SORTS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {selected.size > 0 && (
          <div className="selection-bar" role="region" aria-label="Selection">
            <span>
              <b>{selected.size}</b> selected — searches are limited to these
            </span>
            <button className="ghost-btn" onClick={() => ctx.searchSelected()}>
              <SearchIcon size={13} /> Search these
            </button>
            {bulk ? (
              <TagInput
                placeholder="Add to collection…"
                allTags={allTags}
                onCancel={() => setBulk(false)}
                onSave={async (tags) => {
                  setBulk(false);
                  for (const id of selected) {
                    const d = docs.find((x) => x.id === id);
                    if (d) await ctx.setTags(id, [...(d.tags || []), ...tags]);
                  }
                }}
              />
            ) : (
              <button className="ghost-btn" onClick={() => setBulk(true)}>
                <TagIcon size={13} /> Add to collection
              </button>
            )}
            <button className="text-btn" onClick={() => setSelected(new Set())}>
              Clear selection
            </button>
          </div>
        )}

        {docs.length === 0 ? (
          <div className="empty-state">
            <strong>Your library is empty</strong>
            <span>Upload files above or watch a folder below.</span>
          </div>
        ) : shown.length === 0 ? (
          <div className="empty-state">
            <strong>No documents match</strong>
            <button className="text-btn" onClick={() => (setQ(""), setType("all"))}>
              Clear filters
            </button>
          </div>
        ) : (
          <table className="doc-table">
            <thead>
              <tr>
                <th className="col-check">
                  <input
                    type="checkbox"
                    className="check-box"
                    checked={allShownSelected}
                    aria-label="Select all shown documents"
                    onChange={() =>
                      setSelected((s) => {
                        const n = new Set(s);
                        shown.forEach((d) => (allShownSelected ? n.delete(d.id) : n.add(d.id)));
                        return n;
                      })
                    }
                  />
                </th>
                <th>Name</th>
                <th className="col-num">Passages</th>
                <th className="col-num hide-sm">Size</th>
                <th className="hide-sm">Added</th>
                <th className="col-actions">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((d) => (
                <tr key={d.id} className={selected.has(d.id) ? "selected" : ""}>
                  <td className="col-check">
                    <input type="checkbox" className="check-box" checked={selected.has(d.id)} onChange={() => toggleDoc(d.id)} aria-label={`Select ${d.filename}`} />
                  </td>
                  <td>
                    <div className="doc-cell">
                      <FileBadge name={d.filename} type={d.file_type} />
                      <div className="doc-cell-main">
                        <button className="doc-name" onClick={() => ctx.previewDoc(d)} title={d.source_path || d.filename}>
                          {d.filename}
                        </button>
                        {d.source_path && (
                          <span className="synced" title={`Synced from ${d.source_path}`}>
                            <EyeIcon size={12} /> synced
                          </span>
                        )}
                        {editing === d.id ? (
                          <TagInput
                            initial={(d.tags || []).join(", ")}
                            placeholder="e.g. Research, Clients"
                            allTags={allTags}
                            onCancel={() => setEditing(null)}
                            onSave={(tags) => {
                              setEditing(null);
                              ctx.setTags(d.id, tags);
                            }}
                          />
                        ) : (
                          d.tags?.length > 0 && (
                            <span className="doc-tags">
                              {d.tags.map((t) => (
                                <button key={t} className="tag-pill" onClick={() => ctx.searchInCollection(t)} title={`Search only “${t}”`}>
                                  {t}
                                </button>
                              ))}
                            </span>
                          )
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="col-num">{d.num_chunks}</td>
                  <td className="col-num hide-sm">
                    {formatBytes(d.size_bytes)}
                    {d.num_pages ? <span className="muted"> · {d.num_pages} pp</span> : null}
                  </td>
                  <td className="hide-sm muted">{timeAgo(d.created_at * 1000)}</td>
                  <td className="col-actions">
                    <button className="icon-btn" title="Edit collections" aria-label={`Edit collections for ${d.filename}`} onClick={() => setEditing(d.id)}>
                      <TagIcon size={14} />
                    </button>
                    <ConfirmButton label={`Delete ${d.filename}`} title="Delete from the index" confirmLabel="Delete?" onConfirm={() => ctx.deleteDoc(d.id)}>
                      <TrashIcon size={14} />
                    </ConfirmButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <WatchedFolders watch={ctx.watch} refreshWatch={ctx.refreshWatch} onChange={ctx.refreshDocs} />
    </div>
  );
}
