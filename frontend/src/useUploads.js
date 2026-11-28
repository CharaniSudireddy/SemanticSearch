import { useCallback, useRef, useState } from "react";
import { api } from "./api";
import { formatBytes } from "./exporters";

export const ACCEPT = [".txt", ".md", ".pdf", ".docx", ".html", ".htm", ".csv", ".json"];
const MAX_BYTES = 25 * 1024 * 1024;
let nextId = 1;

/** Reject obviously bad files in the browser so they fail instantly with a clear reason. */
function precheck(file) {
  const ext = (/\.[^.]+$/.exec(file.name)?.[0] || "").toLowerCase();
  if (!ACCEPT.includes(ext)) return `Unsupported type${ext ? ` (${ext})` : ""}`;
  if (file.size === 0) return "File is empty";
  if (file.size > MAX_BYTES) return `Too large (${formatBytes(file.size)}; limit 25 MB)`;
  return null;
}

/**
 * Upload queue shared by every drop zone. Files upload one at a time (embedding is
 * CPU-bound) with byte progress, then an "indexing" phase while the server embeds.
 */
export function useUploads(onIndexed) {
  const [items, setItems] = useState([]);
  const queue = useRef(Promise.resolve());
  const indexed = useRef(onIndexed);
  indexed.current = onIndexed;

  const update = (id, patch) => setItems((list) => list.map((it) => (it.id === id ? { ...it, ...patch } : it)));

  const uploadOne = useCallback(async (it) => {
    update(it.id, { status: "uploading" });
    try {
      const doc = await api.uploadOne(it.file, {
        onProgress: (p) => update(it.id, { progress: p }),
        onUploaded: () => update(it.id, { status: "indexing", progress: 1 }),
      });
      update(it.id, {
        status: "done",
        doc,
        message: doc ? `${doc.num_chunks} passage${doc.num_chunks === 1 ? "" : "s"} indexed` : "Indexed",
      });
      indexed.current?.(doc);
    } catch (e) {
      update(it.id, { status: "error", message: e.message });
    }
  }, []);

  const addFiles = useCallback(
    (fileList) => {
      const files = [...fileList];
      if (!files.length) return;
      const fresh = files.map((f) => {
        const problem = precheck(f);
        return { id: nextId++, file: f, name: f.name, size: f.size, progress: 0, status: problem ? "error" : "queued", message: problem };
      });
      setItems((list) => [...fresh, ...list]);
      for (const it of fresh.filter((x) => x.status === "queued")) queue.current = queue.current.then(() => uploadOne(it));
    },
    [uploadOne]
  );

  const dismiss = (id) => setItems((l) => l.filter((x) => x.id !== id));
  const clearFinished = () => setItems((l) => l.filter((i) => i.status !== "done" && i.status !== "error"));
  const busy = items.some((i) => ["queued", "uploading", "indexing"].includes(i.status));
  return { items, addFiles, dismiss, clearFinished, busy };
}
