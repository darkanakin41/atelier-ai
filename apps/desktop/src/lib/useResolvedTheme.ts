import { useSettings } from "@/store/settings";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { getThemeEntry, resolveThemeId, type TerminalTheme } from "@/lib/terminalThemes";

export function useResolvedTheme(): TerminalTheme {
  const selected = useSettings((s) => s.terminalTheme);
  const systemDark = useSettings((s) => s.systemDarkTheme);
  const prefersLight = useMediaQuery("(prefers-color-scheme: light)");
  return getThemeEntry(resolveThemeId(selected, systemDark, prefersLight));
}
