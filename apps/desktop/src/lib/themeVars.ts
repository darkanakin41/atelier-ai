import type { TerminalTheme } from "@/lib/terminalThemes";

// The five base colors the `.themed` CSS block derives every app token from.
// Keeping the surface here to five values means the derivation formulas live once
// in CSS (color-mix) instead of being recomputed per token in JS.
export type ThemeBaseVars = {
  "--theme-bg": string;
  "--theme-fg": string;
  "--theme-accent": string;
  "--theme-green": string;
  "--theme-blue": string;
};

// Fallbacks mirror the Atelier Dark palette so a theme missing a field still
// yields a sane app chrome rather than `undefined`.
export function themeBaseVars(entry: TerminalTheme): ThemeBaseVars {
  const p = entry.theme;
  return {
    "--theme-bg": p.background ?? "#0a0a0a",
    "--theme-fg": p.foreground ?? "#e5e5e5",
    // Accent prefers an explicit per-theme value, then the cursor color.
    "--theme-accent": entry.accent ?? p.cursor ?? p.foreground ?? "#e5e5e5",
    "--theme-green": p.green ?? "#4ade80",
    "--theme-blue": p.blue ?? "#60a5fa",
  };
}
