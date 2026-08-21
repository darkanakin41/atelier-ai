import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { TERMINAL_FONT_STACK } from "./terminalThemes";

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

function oklchToLinear(css: string): [number, number, number] {
  const m = /oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(css);
  if (!m) throw new Error(`unparsed oklch: ${css}`);
  const [L, C, H] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s,
  ];
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));

function luminance(css: string): number {
  const [r, g, b] = oklchToLinear(css).map(clamp);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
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

      it("keeps --destructive distinguishable from --primary", () => {
        expect(destructive).not.toBe(tokenIn(block, "--primary"));
      });
    });
  }
});
