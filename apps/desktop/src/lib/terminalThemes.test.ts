import { describe, it, expect } from "vitest";
import {
  TERMINAL_THEMES,
  DEFAULT_TERMINAL_THEME,
  DARK_THEMES,
  LIGHT_THEME,
  SYSTEM_THEME,
  getThemeEntry,
  isLightTheme,
  resolveThemeId,
} from "./terminalThemes";
import { contrast, mix } from "@/test/wcag";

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

describe("getThemeEntry", () => {
  it("returns the full entry for a known id", () => {
    const entry = TERMINAL_THEMES[1];
    expect(getThemeEntry(entry.id)).toBe(entry);
  });

  it("falls back to the default entry for an unknown id", () => {
    expect(getThemeEntry("does-not-exist").id).toBe(DEFAULT_TERMINAL_THEME);
  });
});

describe("light theme", () => {
  it("ships exactly one light theme, and it is LIGHT_THEME", () => {
    const light = TERMINAL_THEMES.filter((t) => t.appearance === "light");
    expect(light.map((t) => t.id)).toEqual([LIGHT_THEME]);
  });

  it("keeps the light theme out of DARK_THEMES", () => {
    expect(DARK_THEMES.some((t) => t.id === LIGHT_THEME)).toBe(false);
    expect(DARK_THEMES).toHaveLength(TERMINAL_THEMES.length - 1);
  });

  it("does not collide with the System pseudo-id", () => {
    expect(TERMINAL_THEMES.some((t) => t.id === SYSTEM_THEME)).toBe(false);
  });

  it("isLightTheme flags only the light theme", () => {
    expect(isLightTheme(getThemeEntry(LIGHT_THEME))).toBe(true);
    expect(isLightTheme(getThemeEntry(DEFAULT_TERMINAL_THEME))).toBe(false);
  });
});

describe("Atelier Light contrast", () => {
  const { theme } = getThemeEntry(LIGHT_THEME);
  const bg = theme.background!;
  const card = mix(bg, theme.foreground!, 0.94);
  const hues = ["red", "green", "yellow", "blue", "magenta", "cyan"] as const;
  const brights = [
    "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan",
  ] as const;

  it("derives the --card the palette comment measures against", () => {
    expect(card).toBe("#eeedeb");
  });

  // black/white slots are excluded: by convention they are the near-ground and
  // near-ink extremes, not text colours meant to read on the background.
  it("keeps the foreground and normal ANSI colours >= 5.2:1 on --card and the background", () => {
    for (const key of ["foreground", ...hues] as const) {
      const c = theme[key]!;
      expect(contrast(c, card), `${key} on card`).toBeGreaterThanOrEqual(5.2);
      expect(contrast(c, bg), `${key} on background`).toBeGreaterThanOrEqual(5.2);
    }
  });

  it("keeps bright ANSI colours >= 4.6:1 on the terminal background", () => {
    for (const key of brights) {
      expect(contrast(theme[key]!, bg), `${key} on background`).toBeGreaterThanOrEqual(4.6);
    }
  });
});

describe("resolveThemeId", () => {
  it("passes a concrete selection through regardless of the OS scheme", () => {
    expect(resolveThemeId("tokyo-night", "matrix", true)).toBe("tokyo-night");
    expect(resolveThemeId("tokyo-night", "matrix", false)).toBe("tokyo-night");
  });

  it("follows the OS to the light theme under System", () => {
    expect(resolveThemeId(SYSTEM_THEME, "matrix", true)).toBe(LIGHT_THEME);
  });

  it("follows the OS to the chosen dark theme under System", () => {
    expect(resolveThemeId(SYSTEM_THEME, "matrix", false)).toBe("matrix");
  });
});
