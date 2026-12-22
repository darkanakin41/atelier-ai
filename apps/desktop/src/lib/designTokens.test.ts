import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { TERMINAL_THEMES } from "./terminalThemes";
import { oklchToLinear } from "./oklchContrast";
import { contrast, mix } from "@/test/wcag";

const CSS = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../index.css"), "utf8");

function blockOf(selector: string): string {
  const start = CSS.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`no ${selector} block in index.css`);
  const end = CSS.indexOf("\n}", start);
  return CSS.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, "");
}

function oklchToHex(css: string): string {
  return (
    "#" +
    oklchToLinear(css)
      .map((c) => {
        const x = Math.min(1, Math.max(0, c));
        const v = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
        return Math.round(v * 255)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  );
}

describe("type ramp", () => {
  it("is the 10 / 12 / 13 / 15 / 18 / 24px scale", () => {
    const theme = blockOf("@theme inline");
    const size = (name: string) => {
      const m = new RegExp(`--text-${name}:\\s*([\\d.]+)rem;`).exec(theme);
      if (!m) throw new Error(`no --text-${name}`);
      return Number(m[1]) * 16;
    };
    expect(["micro", "xs", "sm", "base", "lg", "xl"].map(size)).toEqual([10, 12, 13, 15, 18, 24]);
  });

  it("sets body copy to the 13px step", () => {
    expect(CSS).toMatch(/body\s*{[^}]*@apply[^;]*\btext-sm\b/);
  });
});

describe("chart tokens", () => {
  it("defines five series tokens on the default ground", () => {
    const root = blockOf(":root");
    for (let i = 1; i <= 5; i++) {
      expect(root).toMatch(new RegExp(`--chart-${i}:\\s*oklch\\(`));
    }
  });

  it.each([":root", ":root.light"])("keeps every %s series hue away from running and needs you", (selector) => {
    const hue = (block: string, token: string) => Number(new RegExp(`--${token}:\\s*oklch\\(\\S+\\s+\\S+\\s+([\\d.]+)`).exec(block)![1]);
    // A light theme takes --pulse from its own green, which shares the default's hue.
    const status = [hue(blockOf(":root"), "pulse"), hue(blockOf(selector), "signal-amber")];
    for (let i = 1; i <= 5; i++) {
      for (const s of status) {
        const apart = Math.abs(hue(blockOf(selector), `chart-${i}`) - s);
        expect(Math.min(apart, 360 - apart), `--chart-${i}`).toBeGreaterThanOrEqual(40);
      }
    }
  });

  it("registers a Tailwind color alias for every series", () => {
    const theme = blockOf("@theme inline");
    for (let i = 1; i <= 5; i++) {
      expect(theme).toMatch(new RegExp(`--color-chart-${i}:\\s*var\\(--chart-${i}\\)`));
    }
  });

  it("keeps every light series above 3:1 against the light card", () => {
    const light = TERMINAL_THEMES.find((t) => t.id === "atelier-light")!;
    const card = mix(light.theme.background!, light.theme.foreground!, 0.94);
    const block = blockOf(":root.light");
    for (let i = 1; i <= 5; i++) {
      const token = new RegExp(`--chart-${i}:\\s*(oklch\\([^)]*\\))`).exec(block)![1];
      expect(contrast(oklchToHex(token), card), `--chart-${i}`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("light theme contrast", () => {
  const light = TERMINAL_THEMES.find((t) => t.id === "atelier-light")!;
  const bg = light.theme.background!;
  const fg = light.theme.foreground!;
  const card = mix(bg, fg, 0.94);
  const lightestSurface = mix(bg, fg, 0.86);

  it("keeps the needs-you amber legible on its own 14% tint", () => {
    const block = blockOf(":root.light");
    const amber = oklchToHex(/--signal-amber:\s*(oklch\([^)]*\))/.exec(block)![1]);
    const tint = mix(amber, card, 0.14);
    expect(contrast(amber, card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(amber, tint)).toBeGreaterThanOrEqual(4.5);
  });

  it("darkens the light foreground ramp instead of reusing the dark percentages", () => {
    const block = blockOf(":root.light");
    const step = (name: string) => {
      const m = new RegExp(`--${name}:\\s*color-mix\\(in srgb, var\\(--theme-fg\\) (\\d+)%`).exec(block);
      if (!m) throw new Error(`no light ${name} override`);
      return mix(fg, bg, Number(m[1]) / 100);
    };
    expect(contrast(step("muted-foreground"), lightestSurface)).toBeGreaterThanOrEqual(7);
    expect(contrast(step("subtle-foreground"), lightestSurface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(step("faint-foreground"), lightestSurface)).toBeGreaterThanOrEqual(2.5);
  });

  it("strengthens light borders past the dark-ground alpha", () => {
    const alpha = (block: string) =>
      Number(/--border:\s*color-mix\(in srgb, var\(--theme-fg\) (\d+)%/.exec(block)![1]);
    expect(alpha(blockOf(":root.light"))).toBeGreaterThan(alpha(blockOf(":root.themed")));
  });
});
