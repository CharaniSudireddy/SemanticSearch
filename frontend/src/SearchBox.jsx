import { useMemo, useState } from "react";
import { ArrowRightIcon, ClockIcon, SearchIcon, StarIcon } from "./Icons";

const MAX_SUGGESTIONS = 7;

/** Highlight the part of `text` matching `q`. */
function Match({ text, q }) {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <b>{text.slice(i, i + q.length)}</b>
      {text.slice(i + q.length)}
    </>
  );
}

/**
 * Search input with a suggestion dropdown built from saved + recent queries.
 * ↑/↓ moves through suggestions, Enter picks one (or searches), Esc closes / clears.
 */
export default function SearchBox({ query, setQuery, onSubmit, onPick, recent, saved, savedEntry, toggleSaved, searching, inputRef, placeholder }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const seen = new Set();
    const out = [];
    for (const [list, kind] of [
      [saved, "saved"],
      [recent, "recent"],
    ]) {
      for (const e of list) {
        const key = e.query.toLowerCase();
        if (seen.has(key) || key === q) continue;
        if (q && !key.includes(q)) continue;
        seen.add(key);
        out.push({ ...e, kind });
      }
    }
    // Prefix matches first, saved before recent within each group.
    if (q) out.sort((a, b) => Number(!a.query.toLowerCase().startsWith(q)) - Number(!b.query.toLowerCase().startsWith(q)));
    return out.slice(0, MAX_SUGGESTIONS);
  }, [query, recent, saved]);

  const show = open && suggestions.length > 0;

  function pick(entry) {
    setOpen(false);
    setActive(-1);
    onPick(entry);
  }

  function onKeyDown(e) {
    if (e.key === "ArrowDown" && show) {
      e.preventDefault();
      setActive((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp" && show) {
      e.preventDefault();
      setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === "Enter" && show && active >= 0) {
      e.preventDefault();
      pick(suggestions[active]);
    } else if (e.key === "Escape") {
      if (show) {
        e.stopPropagation();
        setOpen(false);
      } else if (query) {
        e.stopPropagation();
        setQuery("");
      } else {
        e.currentTarget.blur();
      }
    } else if (e.key === "Tab" && show && active >= 0) {
      e.preventDefault();
      setQuery(suggestions[active].query);
    }
  }

  return (
    <form
      className="search-bar"
      onSubmit={(e) => {
        e.preventDefault();
        setOpen(false);
        onSubmit();
      }}
    >
      <div className={`search-input ${show ? "open" : ""}`}>
        <SearchIcon size={19} className="search-icon" />
        <input
          ref={inputRef}
          autoFocus
          value={query}
          role="combobox"
          aria-expanded={show}
          aria-controls="search-suggestions"
          aria-autocomplete="list"
          aria-activedescendant={show && active >= 0 ? `sugg-${active}` : undefined}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          aria-label="Search your documents"
          placeholder={placeholder || "Ask a question about your documents…"}
        />
        {!query && (
          <kbd className="kbd-hint" aria-hidden="true">
            /
          </kbd>
        )}
        <button
          type="button"
          className={`save-btn ${savedEntry ? "on" : ""}`}
          title={savedEntry ? "Remove from saved searches" : "Save this search"}
          disabled={!query.trim()}
          onClick={toggleSaved}
        >
          <StarIcon size={18} fill={savedEntry ? "currentColor" : "none"} />
        </button>

        {show && (
          <ul className="suggestions" id="search-suggestions" role="listbox">
            {suggestions.map((s, i) => (
              <li
                key={s.kind + s.query}
                id={`sugg-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? "active" : ""}
                onMouseDown={(e) => {
                  e.preventDefault(); // keep focus; fire before blur
                  pick(s);
                }}
                onMouseEnter={() => setActive(i)}
              >
                {s.kind === "saved" ? (
                  <StarIcon size={14} className="star on" />
                ) : (
                  <ClockIcon size={14} className="clock" />
                )}
                <span className="query-text">
                  <Match text={s.query} q={query.trim()} />
                </span>
                {s.kind === "saved" && s.settings?.mode && <span className="sugg-mode">{s.settings.mode}</span>}
              </li>
            ))}
            <li className="sugg-foot" aria-hidden="true">
              <kbd>↑</kbd>
              <kbd>↓</kbd> to navigate · <kbd>Enter</kbd> to search · <kbd>Tab</kbd> to fill
            </li>
          </ul>
        )}
      </div>
      <button type="submit" className="primary" disabled={searching || !query.trim()}>
        {searching ? <span className="spinner sm light" /> : <ArrowRightIcon size={18} />}
        <span>{searching ? "Searching" : "Search"}</span>
      </button>
    </form>
  );
}
