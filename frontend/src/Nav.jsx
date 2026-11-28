import { ClockIcon, DocsIcon, HomeIcon, KeyboardIcon, Mark, MonitorIcon, MoonIcon, SettingsIcon, StarIcon, SunIcon, TagIcon } from "./Icons";

const THEME_ICON = { system: MonitorIcon, light: SunIcon, dark: MoonIcon };

/** Left navigation. Counts come from real data; nothing here is decorative. */
export default function Nav({ view, go, counts, themePref, cycleTheme, onShortcuts, uploadsBusy, open, onClose }) {
  const items = [
    { id: "overview", label: "Overview", icon: HomeIcon },
    { id: "documents", label: "Documents", icon: DocsIcon, count: counts.documents, busy: uploadsBusy },
    { id: "collections", label: "Collections", icon: TagIcon, count: counts.collections },
    { id: "recent", label: "Recent searches", icon: ClockIcon, count: counts.recent },
    { id: "saved", label: "Saved searches", icon: StarIcon, count: counts.saved },
  ];
  const ThemeIcon = THEME_ICON[themePref] || MonitorIcon;

  const link = (it) => (
    <li key={it.id}>
      <a
        href={`#/${it.id}`}
        className={view === it.id ? "nav-link on" : "nav-link"}
        aria-current={view === it.id ? "page" : undefined}
        onClick={(e) => {
          e.preventDefault();
          go(it.id);
          onClose?.();
        }}
      >
        <it.icon size={16} />
        <span>{it.label}</span>
        {it.busy ? <span className="spinner xs" aria-label="Uploading" /> : it.count > 0 && <span className="nav-count">{it.count}</span>}
      </a>
    </li>
  );

  return (
    <nav className={`nav ${open ? "open" : ""}`} aria-label="Main">
      <div className="nav-brand">
        <Mark />
        <div>
          <strong>Semantic Search</strong>
          <span>Document intelligence</span>
        </div>
      </div>

      <ul className="nav-list">{items.map(link)}</ul>

      <div className="nav-foot">
        <ul className="nav-list">{link({ id: "settings", label: "Settings", icon: SettingsIcon })}</ul>
        <div className="nav-utils">
          <button className="icon-btn" onClick={onShortcuts} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
            <KeyboardIcon size={16} />
          </button>
          <button className="icon-btn" onClick={cycleTheme} title={`Theme: ${themePref} — click to change (⇧D)`} aria-label={`Theme: ${themePref}. Change theme`}>
            <ThemeIcon size={16} />
          </button>
        </div>
      </div>
    </nav>
  );
}
