/**
 * Renders text with overlapping highlight layers:
 *  - "chunk": the whole retrieved passage (document viewer only)
 *  - "passage": the sentence(s) most semantically related to the query
 *  - "term": literal occurrences of query words
 *  - "other": other retrieved passages in the same document (viewer only)
 * Highlights may nest/overlap, so we split the text at every boundary and
 * give each segment the classes of all ranges covering it.
 */
export default function HighlightedText({ text, highlights = [], offset = 0 }) {
  const ranges = highlights
    .map((h) => ({ ...h, start: h.start - offset, end: h.end - offset }))
    .filter((h) => h.end > 0 && h.start < text.length);

  const cuts = new Set([0, text.length]);
  for (const h of ranges) {
    cuts.add(Math.max(0, h.start));
    cuts.add(Math.min(text.length, h.end));
  }
  const points = [...cuts].sort((a, b) => a - b);

  const parts = [];
  for (let i = 0; i < points.length - 1; i++) {
    const s = points[i];
    const e = points[i + 1];
    if (s === e) continue;
    const covering = ranges.filter((h) => h.start <= s && h.end >= e);
    const passage = covering.some((h) => h.kind === "passage");
    const term = covering.some((h) => h.kind === "term");
    const chunk = covering.some((h) => h.kind === "chunk");
    const other = !chunk && covering.some((h) => h.kind === "other");
    const segment = text.slice(s, e);
    if (!passage && !term && !chunk && !other) {
      parts.push(segment);
    } else {
      const cls = [other && "hl-other", chunk && "hl-chunk", passage && "hl-passage", term && "hl-term"]
        .filter(Boolean)
        .join(" ");
      parts.push(
        <mark key={s} className={cls}>
          {segment}
        </mark>
      );
    }
  }
  return <>{parts}</>;
}
