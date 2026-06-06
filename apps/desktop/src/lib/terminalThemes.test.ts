import { describe, it, expect } from "vitest";
import { TERMINAL_THEMES, DEFAULT_TERMINAL_THEME, getTerminalTheme, getThemeEntry } from "./terminalThemes";

const HEX = /^#[0-9a-fA-F]{6}$/;
const REQUIRED_KEYS = [
  "foreground", "background", "cursor",
  "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
  "brightBlack", "brightRed", "brightGreen", "brightYellow",
  "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
] as const;

describe("TERMINAL_THEMES", () => {
  it("offers more than one theme", () => {
    expect(TERMINAL_THEMES.length).toBeGreaterThan(1);
  });

  it("has unique ids and non-empty names", () => {
    const ids = TERMINAL_THEMES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of TERMINAL_THEMES) expect(t.name.trim()).not.toBe("");
  });

  it("includes the default theme id", () => {
    expect(TERMINAL_THEMES.some((t) => t.id === DEFAULT_TERMINAL_THEME)).toBe(true);
  });

  it("every theme defines a complete, valid-hex palette", () => {
    for (const { id, theme } of TERMINAL_THEMES) {
      for (const key of REQUIRED_KEYS) {
        const value = (theme as Record<string, string | undefined>)[key];
        expect(value, `${id}.${key}`).toMatch(HEX);
      }
    }
  });
});

describe("getTerminalTheme", () => {
  it("returns the palette for a known id", () => {
    const entry = TERMINAL_THEMES[1];
    expect(getTerminalTheme(entry.id)).toBe(entry.theme);
  });

  it("falls back to the default theme for an unknown id", () => {
    const fallback = TERMINAL_THEMES.find((t) => t.id === DEFAULT_TERMINAL_THEME)!.theme;
    expect(getTerminalTheme("does-not-exist")).toBe(fallback);
  });
});

describe("getThemeEntry", () => {
  it("returns the full entry for a known id", () => {
    const entry = TERMINAL_THEMES[1];
    expect(getThemeEntry(entry.id)).toBe(entry);
  });

  it("falls back to the default entry for an unknown id", () => {
    expect(getThemeEntry("does-not-exist").id).toBe(DEFAULT_TERMINAL_THEME);
  });
});
