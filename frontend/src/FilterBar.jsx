import { useEffect, useRef, useState } from "react";
import { DATE_OPTIONS, SIZE_OPTIONS, activeFilterCount } from "./filters";
import { CheckIcon, ChevronDownIcon, FilterIcon, TagIcon, XIcon } from "./Icons";

function Popover({ label, active, onClear, children }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const close = (e) => !ref.current?.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === "Escape" && (e.stopPropagation(), setOpen(false));
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc, true);
    };
  }, [open]);

  return (
    <div className="popover-wrap" ref={ref}>
      <button
        type="button"
        className={`filter-chip ${active ? "active" : ""}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
        {active ? (
          <span
            className="chip-x"
            role="button"
            aria-label="Clear filter"
            onClick={(e) => {
              e.stopPropagation();
              onClear();
            }}
          >
            <XIcon size={12} />
          </span>
        ) : (
          <ChevronDownIcon size={13} />
        )}
      </button>
      {open && (
        <div className="popover" role="menu" onClick={(e) => e.target.closest("[data-close]") && setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

function Option({ selected, onClick, children, close = true }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={selected} className="pop-option" data-close={close ? "" : undefined} onClick={onClick}>
      <span className={`pop-check ${selected ? "on" : ""}`}>{selected && <CheckIcon size={12} />}</span>
      {children}
    </button>
  );
}

/** File type / upload date / size filters, plus active collection chips. */
export default function FilterBar({ filters, setFilters, types, activeTags, setActiveTags }) {
  const set = (k, v) => setFilters((f) => ({ ...f, [k]: v }));
  const count = activeFilterCount(filters, activeTags);
  const date = DATE_OPTIONS.find((o) => o.id === filters.date);
  const size = SIZE_OPTIONS.find((o) => o.id === filters.size);

  return (
    <div className="filter-bar">
      <span className="filter-label">
        <FilterIcon size={13} /> Filters
      </span>
      <Popover
        label={filters.types.length ? filters.types.map((t) => t.toUpperCase()).join(", ") : "File type"}
        active={filters.types.length > 0}
        onClear={() => set("types", [])}
      >
        {types.length === 0 && <div className="pop-empty">No documents yet</div>}
        {types.map((t) => {
          const on = filters.types.includes(t);
          return (
            <Option key={t} selected={on} close={false} onClick={() => set("types", on ? filters.types.filter((x) => x !== t) : [...filters.types, t])}>
              <span className={`file-badge ext-${t}`}>{t}</span>
            </Option>
          );
        })}
      </Popover>
      <Popover label={filters.date === "any" ? "Uploaded" : date.label} active={filters.date !== "any"} onClear={() => set("date", "any")}>
        {DATE_OPTIONS.map((o) => (
          <Option key={o.id} selected={filters.date === o.id} onClick={() => set("date", o.id)}>
            {o.label}
          </Option>
        ))}
      </Popover>
      <Popover label={filters.size === "any" ? "Size" : size.label} active={filters.size !== "any"} onClear={() => set("size", "any")}>
        {SIZE_OPTIONS.map((o) => (
          <Option key={o.id} selected={filters.size === o.id} onClick={() => set("size", o.id)}>
            {o.label}
          </Option>
        ))}
      </Popover>
      {activeTags.map((t) => (
        <button key={t} type="button" className="filter-chip active tag" onClick={() => setActiveTags(activeTags.filter((x) => x !== t))} title="Remove collection filter">
          <TagIcon size={12} /> {t} <XIcon size={12} />
        </button>
      ))}
      {count > 0 && (
        <button
          type="button"
          className="link clear-filters"
          onClick={() => {
            setFilters({ types: [], date: "any", size: "any" });
            setActiveTags([]);
          }}
        >
          Clear all
        </button>
      )}
    </div>
  );
}
