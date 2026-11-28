import { useCallback, useEffect, useState } from "react";

export const VIEWS = ["overview", "documents", "collections", "recent", "saved", "settings"];

/** Tiny hash router (#/documents) so views are linkable and the back button works. */
export function useHashRoute() {
  const read = () => {
    const v = window.location.hash.replace(/^#\/?/, "");
    return VIEWS.includes(v) ? v : "overview";
  };
  const [view, setView] = useState(read);
  useEffect(() => {
    const on = () => setView(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const go = useCallback((v) => {
    if (`#/${v}` !== window.location.hash) window.location.hash = `/${v}`;
    setView(v);
  }, []);
  return [view, go];
}
