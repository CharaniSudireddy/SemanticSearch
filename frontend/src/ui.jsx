// Small shared UI primitives.
import { useEffect, useRef, useState } from "react";

export function FileBadge({ name, type }) {
  const ext = type || (/\.([a-z0-9]+)$/i.exec(name || "")?.[1] || "file").toLowerCase();
  return <span className={`file-badge ext-${ext}`}>{ext.slice(0, 4)}</span>;
}

/** Comma-separated tag editor; Enter saves, Esc / blur cancels. */
export function TagInput({ initial = "", placeholder, allTags, onSave, onCancel }) {
  const [value, setValue] = useState(initial);
  const save = () => onSave(value.split(",").map((t) => t.trim()).filter(Boolean));
  return (
    <div className="tag-input">
      <input
        autoFocus
        value={value}
        list="all-tags"
        aria-label="Collections, separated by commas"
        placeholder={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            onCancel();
          }
        }}
        onBlur={onCancel}
      />
      <datalist id="all-tags">
        {allTags.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <span className="hint">Separate with commas · Enter to save · Esc to cancel</span>
    </div>
  );
}

/** Button that opens a floating panel; closes on outside click or Esc. */
export function Popover({ trigger, children, align = "left", className = "" }) {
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
    <div className={`popover-wrap ${className}`} ref={ref}>
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      {open && (
        <div className={`popover ${align}`} role="menu" onClick={(e) => e.target.closest("[data-close]") && setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

/** Two-step destructive button: first click arms it, second confirms. */
export function ConfirmButton({ label, confirmLabel, onConfirm, title, className = "icon-btn danger", disabled, children }) {
  const [armed, setArmed] = useState(false);
  if (armed)
    return (
      <button className="confirm-btn" autoFocus onBlur={() => setArmed(false)} onClick={() => (setArmed(false), onConfirm())}>
        {confirmLabel}
      </button>
    );
  return (
    <button className={className} title={title} aria-label={label} disabled={disabled} onClick={() => setArmed(true)}>
      {children}
    </button>
  );
}

export function Toggle({ checked, onChange, disabled, label, hint }) {
  return (
    <label className={`switch-row ${disabled ? "disabled" : ""}`}>
      <span className="switch-text">
        <span className="switch-label">{label}</span>
        {hint && <span className="switch-hint">{hint}</span>}
      </span>
      <input type="checkbox" className="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
