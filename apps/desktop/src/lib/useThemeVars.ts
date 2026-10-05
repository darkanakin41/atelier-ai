import { useEffect } from "react";
import { DEFAULT_TERMINAL_THEME, isLightTheme } from "@/lib/terminalThemes";
import { themeBaseVars } from "@/lib/themeVars";
import { useResolvedTheme } from "@/lib/useResolvedTheme";

// Drives app-wide theming off the selected theme. For the default theme it clears
// the base vars and the `.themed` class so the authored `:root` chrome renders
// unchanged; for any other theme it sets the base vars and toggles `.themed`,
// from which `index.css` derives every semantic token (mirrors the `.dev` pattern).
// `.light` additionally swaps the fixed tokens that assume a dark ground, and
// replaces the `.dark` main.tsx sets so shadcn's `dark:` variants stop firing.
export function useThemeVars() {
  const entry = useResolvedTheme();

  useEffect(() => {
    const root = document.documentElement;
    const vars = themeBaseVars(entry);
    const light = isLightTheme(entry);
    root.classList.toggle("light", light);
    root.classList.toggle("dark", !light);

    // Gate on the resolved id so an unknown/corrupted persisted id (which
    // getThemeEntry maps to the default) renders unthemed rather than "themed default".
    if (entry.id === DEFAULT_TERMINAL_THEME) {
      root.classList.remove("themed");
      for (const key of Object.keys(vars)) root.style.removeProperty(key);
      return;
    }

    for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);
    root.classList.add("themed");
  }, [entry]);
}
