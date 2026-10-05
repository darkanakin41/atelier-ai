import { describe, it, expect } from "vitest";
import {
  clampTerminalFontSize,
  zoomTerminalFontSize,
  MIN_TERMINAL_FONT_SIZE,
  MAX_TERMINAL_FONT_SIZE,
  TERMINAL_SCROLLBACK_OPTIONS,
  DEFAULT_TERMINAL_SCROLLBACK,
} from "./terminalPreferences";
import { DEFAULT_TERMINAL_FONT_SIZE } from "./terminalThemes";

describe("clampTerminalFontSize", () => {
  it("keeps in-range sizes and clamps both ends", () => {
    expect(clampTerminalFontSize(14)).toBe(14);
    expect(clampTerminalFontSize(MIN_TERMINAL_FONT_SIZE - 5)).toBe(MIN_TERMINAL_FONT_SIZE);
    expect(clampTerminalFontSize(MAX_TERMINAL_FONT_SIZE + 5)).toBe(MAX_TERMINAL_FONT_SIZE);
  });
});

describe("zoomTerminalFontSize", () => {
  it("steps by one in either direction", () => {
    expect(zoomTerminalFontSize(14, "in")).toBe(15);
    expect(zoomTerminalFontSize(14, "out")).toBe(13);
  });

  it("stops at the bounds", () => {
    expect(zoomTerminalFontSize(MAX_TERMINAL_FONT_SIZE, "in")).toBe(MAX_TERMINAL_FONT_SIZE);
    expect(zoomTerminalFontSize(MIN_TERMINAL_FONT_SIZE, "out")).toBe(MIN_TERMINAL_FONT_SIZE);
  });

  it("resets to the default size", () => {
    expect(zoomTerminalFontSize(19, "reset")).toBe(DEFAULT_TERMINAL_FONT_SIZE);
  });
});

describe("scrollback options", () => {
  it("offers the default as one of the choices", () => {
    expect(TERMINAL_SCROLLBACK_OPTIONS).toContain(DEFAULT_TERMINAL_SCROLLBACK);
  });
});
