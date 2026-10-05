import { describe, it, expect } from "vitest";
import { buildSearchOptions, formatSearchStatus, isValidSearchQuery, DEFAULT_SEARCH_TOGGLES } from "./terminalSearch";

describe("isValidSearchQuery", () => {
  it("accepts anything when regex is off", () => {
    expect(isValidSearchQuery("(", false)).toBe(true);
  });

  it("validates the pattern when regex is on", () => {
    expect(isValidSearchQuery("a.+b", true)).toBe(true);
    expect(isValidSearchQuery("(", true)).toBe(false);
  });
});

describe("formatSearchStatus", () => {
  it("is empty without a query", () => {
    expect(formatSearchStatus("", false, null)).toBe("");
  });

  it("reports an invalid regex before anything else", () => {
    expect(formatSearchStatus("(", true, { resultIndex: 0, resultCount: 3 })).toBe("Invalid regex");
  });

  it("reports no results for a missing or zero count", () => {
    expect(formatSearchStatus("x", false, null)).toBe("No results");
    expect(formatSearchStatus("x", false, { resultIndex: -1, resultCount: 0 })).toBe("No results");
  });

  it("shows the 1-based active index over the total", () => {
    expect(formatSearchStatus("x", false, { resultIndex: 1, resultCount: 5 })).toBe("2 / 5");
  });

  it("shows only the total when no match is selected", () => {
    expect(formatSearchStatus("x", false, { resultIndex: -1, resultCount: 5 })).toBe("5 matches");
  });
});

describe("buildSearchOptions", () => {
  it("passes the toggles through and always enables decorations from the theme", () => {
    const opts = buildSearchOptions(
      { caseSensitive: true, regex: false, wholeWord: true },
      { yellow: "#111111", cyan: "#222222", brightBlack: "#333333" },
    );
    expect(opts).toMatchObject({ caseSensitive: true, regex: false, wholeWord: true });
    expect(opts.decorations).toEqual({
      matchBorder: "#111111",
      matchOverviewRuler: "#111111",
      activeMatchBackground: "#333333",
      activeMatchBorder: "#222222",
      activeMatchColorOverviewRuler: "#222222",
    });
  });

  it("falls back to fixed colors for a theme missing them", () => {
    const opts = buildSearchOptions(DEFAULT_SEARCH_TOGGLES, {});
    expect(opts.decorations?.matchOverviewRuler).toMatch(/^#[0-9a-f]{6}$/);
    expect(opts.decorations?.activeMatchBackground).toMatch(/^#[0-9a-f]{6}$/);
    expect(opts.decorations?.activeMatchColorOverviewRuler).toMatch(/^#[0-9a-f]{6}$/);
  });
});
