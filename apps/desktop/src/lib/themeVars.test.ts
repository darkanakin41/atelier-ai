import { describe, it, expect } from "vitest";
import { themeBaseVars } from "./themeVars";
import type { TerminalTheme } from "./terminalThemes";

const make = (theme: Record<string, string>, accent?: string): TerminalTheme => ({
  id: "x",
  name: "X",
  theme: theme as TerminalTheme["theme"],
  accent,
});

describe("themeBaseVars", () => {
  it("maps bg/fg/green/blue straight from the palette", () => {
    const v = themeBaseVars(
      make({ background: "#111", foreground: "#eee", green: "#0f0", blue: "#00f", cursor: "#abc" }),
    );
    expect(v["--theme-bg"]).toBe("#111");
    expect(v["--theme-fg"]).toBe("#eee");
    expect(v["--theme-green"]).toBe("#0f0");
    expect(v["--theme-blue"]).toBe("#00f");
  });

  it("prefers an explicit accent over the cursor color", () => {
    expect(themeBaseVars(make({ cursor: "#abc" }, "#f0f"))["--theme-accent"]).toBe("#f0f");
  });

  it("falls back to cursor, then foreground, then a default", () => {
    expect(themeBaseVars(make({ cursor: "#abc" }))["--theme-accent"]).toBe("#abc");
    expect(themeBaseVars(make({ foreground: "#eee" }))["--theme-accent"]).toBe("#eee");
    expect(themeBaseVars(make({}))["--theme-accent"]).toBe("#e5e5e5");
  });

  it("uses Atelier-Dark fallbacks for any missing palette field", () => {
    const v = themeBaseVars(make({}));
    expect(v).toEqual({
      "--theme-bg": "#0a0a0a",
      "--theme-fg": "#e5e5e5",
      "--theme-accent": "#e5e5e5",
      "--theme-green": "#4ade80",
      "--theme-blue": "#60a5fa",
    });
  });
});
