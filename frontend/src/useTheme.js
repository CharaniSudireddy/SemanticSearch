import { useEffect } from "react";
import { useLocalStorage } from "./useLocalStorage";

const ORDER = ["system", "light", "dark"];

/** Theme preference ("system" | "light" | "dark"), applied as <html data-theme>. */
export function useTheme() {
  const [pref, setPref] = useLocalStorage("ss.theme", "system");

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolved = pref === "system" ? (mq.matches ? "dark" : "light") : pref;
      document.documentElement.dataset.theme = resolved;
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [pref]);

  const cycle = () => setPref((p) => ORDER[(ORDER.indexOf(p) + 1) % ORDER.length]);
  return [pref, setPref, cycle];
}
