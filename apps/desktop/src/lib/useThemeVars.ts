import { useEffect } from "react";
import { useSettings } from "@/store/settings";
import { getThemeEntry, DEFAULT_TERMINAL_THEME } from "@/lib/terminalThemes";
import { themeBaseVars } from "@/lib/themeVars";

// Drives app-wide theming off the selected theme. For the default theme it clears
// the base vars and the `.themed` class so the authored `:root` chrome renders
// unchanged; for any other theme it sets the five base vars and toggles `.themed`,
// from which `index.css` derives every semantic token (mirrors the `.dev` pattern).
export function useThemeVars() {
  const themeId = useSettings((s) => s.terminalTheme);

  useEffect(() => {
    const root = document.documentElement;
    const entry = getThemeEntry(themeId);
    const vars = themeBaseVars(entry);

    // Gate on the resolved id so an unknown/corrupted persisted id (which
    // getThemeEntry maps to the default) renders unthemed rather than "themed default".
    if (entry.id === DEFAULT_TERMINAL_THEME) {
      root.classList.remove("themed");
      for (const key of Object.keys(vars)) root.style.removeProperty(key);
      return;
    }

    for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);
    root.classList.add("themed");
  }, [themeId]);
}
