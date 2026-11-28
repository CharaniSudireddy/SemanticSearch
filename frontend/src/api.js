async function request(path, options = {}) {
  const res = await fetch(`/api${path}`, options);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch {
      /* non-JSON error body */
    }
    throw new Error(detail || `Request failed (${res.status})`);
  }
  return res.json();
}

const json = (method, body) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  health: () => request("/health"),
  listDocuments: () => request("/documents"),
  getDocument: (id) => request(`/documents/${id}`),
  deleteDocument: (id) => request(`/documents/${id}`, { method: "DELETE" }),
  setTags: (id, tags) => request(`/documents/${id}`, json("PATCH", { tags })),
  llmStatus: () => request("/llm/status"),
  search: (params) => request("/search", json("POST", params)),
  similar: (params) => request("/similar", json("POST", params)),

  watchStatus: () => request("/watch"),
  watchAdd: (path) => request("/watch", json("POST", { path })),
  watchRemove: (path) => request(`/watch?path=${encodeURIComponent(path)}`, { method: "DELETE" }),

  pageImageUrl(docId, page, hit) {
    const p = new URLSearchParams();
    if (hit) {
      p.set("chunk_id", hit.chunk_id);
      const best = hit.highlights?.find((h) => h.kind === "passage");
      if (best) {
        p.set("focus_start", best.start);
        p.set("focus_end", best.end);
      }
    }
    return `/api/documents/${docId}/page/${page}?${p}`;
  },

  /**
   * Upload one file with progress. onProgress(fraction 0..1) fires while bytes are
   * sent; onUploaded() fires when the server starts processing (embedding).
   */
  uploadOne(file, { onProgress, onUploaded } = {}) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/documents");
      xhr.responseType = "json";
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.upload.onload = () => onUploaded?.();
      xhr.onerror = () => reject(new Error("Network error — is the backend running?"));
      xhr.onload = () => {
        const body = xhr.response;
        if (xhr.status >= 200 && xhr.status < 300) return resolve(body?.[0]);
        let detail = body?.detail ?? xhr.statusText ?? `Upload failed (${xhr.status})`;
        if (typeof detail !== "string") detail = JSON.stringify(detail);
        // Server prefixes errors with "<filename>: " — the UI already shows the name.
        reject(new Error(detail.replace(`${file.name}: `, "")));
      };
      const form = new FormData();
      form.append("files", file);
      xhr.send(form);
    });
  },

  /**
   * Stream an answer as NDJSON events. Calls onEvent for each parsed event.
   * Pass an AbortSignal to cancel (e.g. when a new search starts).
   */
  async streamAnswer({ query, chunkIds, model }, onEvent, signal) {
    const res = await fetch("/api/answer", { ...json("POST", { query, chunk_ids: chunkIds, model }), signal });
    if (!res.ok) {
      let detail = res.statusText;
      try {
        detail = (await res.json()).detail ?? detail;
      } catch {
        /* ignore */
      }
      throw new Error(detail);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) onEvent(JSON.parse(line));
      }
    }
    if (buf.trim()) onEvent(JSON.parse(buf));
  },
};
