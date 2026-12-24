import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { TERMINAL_FONT_STACK } from "./terminalThemes";
import { contrast, oklchToLinear } from "./oklchContrast";
import { contrast as hexContrast, mix } from "@/test/wcag";

// `--destructive` regressed twice inside a single branch: once to a value equal
// to `--primary`, once to one that could not clear 4.5:1 against any surface.
// Neither was visible to the suite, because `useThemeVars` strips `.themed` for
// the default theme — so `:root`'s authored literals render through a path no
// unit test touches. This reads those literals straight out of the stylesheet.

const CSS = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../index.css"),
  "utf8",
);

function blockOf(selector: string): string {
  const start = CSS.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`no ${selector} block in index.css`);
  const end = CSS.indexOf("\n}", start);
  // Comments are stripped so a commented-out declaration fails loudly rather
  // than letting a stale value quoted nearby satisfy the match. This block is
  // heavily commented with the very ratios under test.
  return CSS.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, "");
}

function tokenIn(block: string, name: string): string {
  const m = new RegExp(`${name}:\\s*(oklch\\([^)]*\\))`).exec(block);
  if (!m) throw new Error(`no ${name} in block`);
  return m[1];
}

// Tailwind's `bg-primary/10` composites in sRGB, so the tint is measured on
// 8-bit hex like the themed gate in themeVars.test.ts.
function oklchToHex(css: string): string {
  return (
    "#" +
    oklchToLinear(css)
      .map((c) => {
        const x = Math.min(1, Math.max(0, c));
        const v = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
        return Math.round(v * 255).toString(16).padStart(2, "0");
      })
      .join("")
  );
}

describe("index.css invariants", () => {
  // The whole branch exists because these two drifted: --font-mono pointed at the
  // proportional face while the terminal used the real one. A comment in
  // terminalThemes.ts asks them to stay byte-identical; this enforces it.
  it("keeps --font-mono byte-identical to the terminal's font stack", () => {
    const m = /--font-mono:\s*([^;]+);/.exec(CSS.replace(/\/\*[\s\S]*?\*\//g, ""));
    expect(m?.[1].trim()).toBe(TERMINAL_FONT_STACK);
  });
});

describe("index.css authored token contrast", () => {
  // .dev overrides only primary/destructive/ring, so it inherits :root surfaces.
  const surfaces = (() => {
    const root = blockOf(":root");
    return {
      background: tokenIn(root, "--background"),
      card: tokenIn(root, "--card"),
      popover: tokenIn(root, "--popover"),
      secondary: tokenIn(root, "--secondary"),
      accent: tokenIn(root, "--accent"),
    };
  })();

  for (const selector of [":root", ".dark", ".dev"]) {
    describe(selector, () => {
      const block = blockOf(selector);
      const destructive = tokenIn(block, "--destructive");
      const destructiveFg = tokenIn(block, "--destructive-foreground");

      it("keeps text-destructive legible on every surface", () => {
        for (const [name, surface] of Object.entries(surfaces)) {
          expect(contrast(destructive, surface), `on --${name}`).toBeGreaterThanOrEqual(4.5);
        }
      });

      it("keeps destructive-foreground legible on a destructive fill", () => {
        expect(contrast(destructive, destructiveFg)).toBeGreaterThanOrEqual(4.5);
      });

      it("keeps text-primary legible on every surface", () => {
        const primary = tokenIn(block, "--primary");
        for (const [name, surface] of Object.entries(surfaces)) {
          expect(contrast(primary, surface), `on --${name}`).toBeGreaterThanOrEqual(4.5);
        }
      });

      it("keeps text-primary legible on the bg-primary/10 tint over --card", () => {
        const primary = oklchToHex(tokenIn(block, "--primary"));
        const tint = mix(primary, oklchToHex(surfaces.card), 0.1);
        expect(hexContrast(primary, tint)).toBeGreaterThanOrEqual(4.5);
      });

      it("keeps primary-foreground legible on a primary fill", () => {
        expect(contrast(tokenIn(block, "--primary-fill"), tokenIn(block, "--primary-foreground")))
          .toBeGreaterThanOrEqual(4.5);
      });

      it("keeps --destructive distinguishable from --primary", () => {
        expect(destructive).not.toBe(tokenIn(block, "--primary"));
      });
    });
  }

  // The palette's key hints are text-subtle-foreground, on the selected row too.
  it.each([":root", ".dark"])("keeps %s text-subtle-foreground legible on every surface", (selector) => {
    const subtle = tokenIn(blockOf(selector), "--subtle-foreground");
    for (const [name, surface] of Object.entries(surfaces)) {
      expect(contrast(subtle, surface), `on --${name}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Button fills read --primary-fill, so a variant that forgets to set it
  // silently inherits :root's crimson fill under its own accent.
  it("keeps dev mode's button fill on its own accent", () => {
    const dev = blockOf(".dev");
    expect(tokenIn(dev, "--primary-fill")).toBe(tokenIn(dev, "--primary"));
  });

  it("keeps a themed button fill on the theme's accent", () => {
    expect(blockOf(":root.themed")).toMatch(/--primary-fill:\s*var\(--theme-accent\);/);
  });
});
