export const DATE_OPTIONS = [
  { id: "any", label: "Any time" },
  { id: "24h", label: "Past 24 hours", seconds: 86400 },
  { id: "7d", label: "Past 7 days", seconds: 7 * 86400 },
  { id: "30d", label: "Past 30 days", seconds: 30 * 86400 },
];

export const SIZE_OPTIONS = [
  { id: "any", label: "Any size" },
  { id: "small", label: "Under 100 KB", max: 100 * 1024 },
  { id: "medium", label: "100 KB – 1 MB", min: 100 * 1024, max: 1024 * 1024 },
  { id: "large", label: "Over 1 MB", min: 1024 * 1024 },
];

export const EMPTY_FILTERS = { types: [], date: "any", size: "any" };

export function activeFilterCount(f, tags = []) {
  return f.types.length + (f.date !== "any") + (f.size !== "any") + tags.length;
}

/** Convert UI filter state into the API's `filters` object (or null when nothing is set). */
export function toApiFilters(f, tags = []) {
  const out = {};
  if (tags.length) out.tags = tags;
  if (f.types.length) out.file_types = f.types;
  const d = DATE_OPTIONS.find((o) => o.id === f.date);
  if (d?.seconds) out.created_after = Date.now() / 1000 - d.seconds;
  const s = SIZE_OPTIONS.find((o) => o.id === f.size);
  if (s?.min != null) out.min_size = s.min;
  if (s?.max != null) out.max_size = s.max;
  return Object.keys(out).length ? out : null;
}
