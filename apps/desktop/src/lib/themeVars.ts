import type { TerminalTheme } from "@/lib/terminalThemes";

const DEFAULT_RED = "#f87171";

// Hue band a colour must sit in to read as "destructive". Terminal palettes are
// free to call anything "red" — Matrix's is #00c030, a green — and some reuse the
// cursor colour for it, which would make --destructive identical to --primary.
const RED_BAND_START = 335;
const RED_BAND_END = 25;

function expandHex(hex: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1].toLowerCase();
  return h.length === 3 ? h.replace(/./g, (c) => c + c) : h;
}

function channels(expanded: string): [number, number, number] {
  const n = parseInt(expanded, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hueOf(hex: string): number | null {
  const expanded = expandHex(hex);
  if (!expanded) return null;
  const [r, g, b] = channels(expanded).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  if (chroma === 0) return null;
  const h =
    max === r ? ((g - b) / chroma) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  return ((h * 60) % 360 + 360) % 360;
}

// Pure rather than near-black/near-white: mid reds like solarized's #dc322f clear
// 4.5:1 against #fff (4.63) but not against #f5f5f5 (4.25), and there is no other
// foreground for them to fall back to.
const ON_LIGHT = "#000000";
const ON_DARK = "#ffffff";

// Above this luminance, black outreads white on the colour. The value sits where
// the two are equal (~4.58:1 either way), so neither side of the split can land
// under 4.5:1. The same split makes a ground count as light, so contrast fixes
// darken rather than lighten.
const BLACK_TEXT_PIVOT = 0.179;

// --destructive's dominant role is text (`text-destructive` at ~20 call sites,
// the destructive button variant, .hljs-deletion), not the badge fill. A palette
// red dark enough to fail as text is unusable however good the badge pair looks:
// gruvbox's #cc241d measured 2.32:1 on --card.
//
// Gated against --accent, the lightest surface `.themed` derives (86% bg), not
// --card (94%): card is not the hard case, and gating there left text at
// 3.75-4.59:1 on --popover/--secondary/--accent. The margin over 4.5 also covers
// the `bg-destructive/10|15` composites that the destructive button and the
// workspace context menu render on top of those surfaces.
const MIN_TEXT_CONTRAST = 5.5;
const LIGHTEST_SURFACE_MIX = 0.86;

// index.css derives the foreground ramp from --theme-fg by fixed percentage.
// Fixed percentages carry no contrast guarantee, so these are the ratios each
// step is held to instead — against the lightest surface, as above.
const RAMP_TARGETS = { muted: 7, subtle: 4.5, faint: 2.5 } as const;
const RAMP_AUTHORED = { muted: 0.78, subtle: 0.55, faint: 0.38 } as const;

// WCAG relative luminance, not Rec.601 — the 4.5:1 ratios below depend on it.
function luminance(expanded: string): number {
  const [r, g, b] = channels(expanded).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Shipped reds span both lightness halves (#cc241d through #f87171), so the text
// that sits on --destructive cannot be a fixed colour or the theme background —
// either choice is dark-on-dark for part of the range. Pick per resolved red.
// Always called with resolveRed's output, which is either a validated hex or
// DEFAULT_RED — expandHex cannot fail here.
function foregroundFor(red: string): string {
  return luminance(expandHex(red)!) > BLACK_TEXT_PIVOT ? ON_LIGHT : ON_DARK;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    return Math.round(v * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

function saturationLightness(expanded: string): [number, number] {
  const [r, g, b] = channels(expanded).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 || l === 0 || l === 1 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return [s, l];
}

// Mirrors index.css's `color-mix(in srgb, <a> N%, <b>)`. Takes and returns
// expanded (no-#) hex, matching the rest of this module's internals.
function blend(a: string, b: string, weightA: number): string {
  const [ar, ag, ab] = channels(a);
  const [br, bg, bb] = channels(b);
  const f = (x: number, y: number) => Math.round(x * weightA + y * (1 - weightA));
  return [f(ar, br), f(ag, bg), f(ab, bb)]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("");
}

// The lightest surface `.themed` derives (--accent), i.e. the hardest ground for
// any foreground token to sit on.
function lightestSurface(background: string, foreground: string): string | null {
  const bg = expandHex(background);
  const fg = expandHex(foreground);
  if (!bg || !fg) return null;
  return blend(bg, fg, LIGHTEST_SURFACE_MIX);
}

// Nudge a colour's HSL lightness until it clears `target` against `surface`,
// keeping hue and saturation. Tries the direction the surface calls for first,
// then the other — a light ground needs a darker colour, a dark ground a lighter
// one, and the fallback red is not exempt from either.
function adjustForContrast(expanded: string, surface: string, target: number): string | null {
  if (contrast(expanded, surface) >= target) return `#${expanded}`;
  const h = hueOf(expanded);
  if (h === null) return null;
  const [s, l] = saturationLightness(expanded);
  const sweep = (dir: 1 | -1) => {
    for (let next = l + dir * 0.02; next >= 0.05 && next <= 0.95; next += dir * 0.02) {
      const candidate = hslToHex(h, s, next);
      if (contrast(expandHex(candidate)!, surface) >= target) return candidate;
    }
    return null;
  };
  const first = luminance(surface) > BLACK_TEXT_PIVOT ? -1 : 1;
  return sweep(first) ?? sweep(first === 1 ? -1 : 1);
}

// Walk the ramp from its authored position toward --theme-fg, then past it toward
// the extreme away from the ground (white on dark, black on light), stopping at
// the first step that clears `target`. Solarized Dark needs the second leg: its
// own foreground is 4.75:1 on its own background, so no blend of the two can
// reach 4.5:1 against a lightened surface.
function rampStep(bg: string, fg: string, surface: string, authored: number, target: number): string {
  for (let w = authored; w <= 1; w += 0.02) {
    const c = blend(fg, bg, w);
    if (contrast(c, surface) >= target) return `#${c}`;
  }
  const extreme = luminance(bg) > BLACK_TEXT_PIVOT ? "000000" : "ffffff";
  for (let w = 0.02; w <= 1; w += 0.02) {
    const c = blend(extreme, fg, w);
    if (contrast(c, surface) >= target) return `#${c}`;
  }
  return `#${extreme}`;
}

// A destructive colour has to look destructive, differ from the accent it sits
// beside, and be legible as text on the theme's own surfaces. When the palette's
// own red fails any of the three, fall back.
function resolveRed(
  red: string | undefined,
  brand: (string | undefined)[],
  background: string,
  foreground: string,
): string {
  // No surface means the theme's own bg/fg are malformed, so nothing can be
  // verified against anything — take the known-good red rather than trust one.
  const surface = lightestSurface(background, foreground);
  if (!surface) return DEFAULT_RED;

  // Keep the palette's own red when it reads as red and isn't the accent in
  // disguise. The cursor counts too: claude's accent is its cursor lightened for
  // contrast, and its red is that same cursor, so the red would be lightened into
  // a near-copy of --primary. Four of the shipped palettes' reds then need
  // nudging to be legible, and swapping in a generic red instead would give
  // every theme the same one.
  const expanded = red ? expandHex(red) : null;
  const h = expanded === null ? null : hueOf(expanded);
  const usable =
    expanded !== null &&
    !brand.some((c) => c !== undefined && expandHex(c) === expanded) &&
    h !== null &&
    (h >= RED_BAND_START || h <= RED_BAND_END);

  const base = usable ? expanded : expandHex(DEFAULT_RED)!;
  // The fallback is adjusted too: on a light-ish ground DEFAULT_RED itself only
  // measures 3.58:1, so returning it unchecked would defeat this whole gate.
  return adjustForContrast(base, surface, MIN_TEXT_CONTRAST) ?? DEFAULT_RED;
}

// What the `.themed` CSS block derives every app token from. Most are raw
// palette values and the derivations live in CSS (color-mix); the exceptions are
// the destructive pair and the foreground ramp, which are computed here because
// a fixed percentage carries no contrast guarantee.
export type ThemeBaseVars = {
  "--theme-bg": string;
  "--theme-fg": string;
  "--theme-accent": string;
  "--theme-green": string;
  "--theme-blue": string;
  "--theme-yellow": string;
  "--theme-magenta": string;
  "--theme-cyan": string;
  "--theme-red": string;
  "--theme-red-fg": string;
  "--theme-fg-muted": string;
  "--theme-fg-subtle": string;
  "--theme-fg-faint": string;
};

// Fallbacks mirror the Atelier Dark palette so a theme missing a field still
// yields a sane app chrome rather than `undefined`.
export function themeBaseVars(entry: TerminalTheme): ThemeBaseVars {
  const p = entry.theme;
  const accent = entry.accent ?? p.cursor ?? p.foreground ?? "#e5e5e5";

  const background = p.background ?? "#0a0a0a";
  const foreground = p.foreground ?? "#e5e5e5";
  const red = resolveRed(p.red, [accent, p.cursor], background, foreground);
  const bg = expandHex(background);
  const fg = expandHex(foreground);
  // A malformed bg/fg leaves nothing to measure against; the raw foreground is
  // the only honest answer, and index.css's own fallbacks cover the rest.
  const surface = bg && fg ? blend(bg, fg, LIGHTEST_SURFACE_MIX) : null;
  const step = (k: keyof typeof RAMP_TARGETS) =>
    bg && fg && surface ? rampStep(bg, fg, surface, RAMP_AUTHORED[k], RAMP_TARGETS[k]) : foreground;
  return {
    "--theme-bg": background,
    "--theme-fg": foreground,
    "--theme-accent": accent,
    "--theme-green": p.green ?? "#4ade80",
    "--theme-blue": p.blue ?? "#60a5fa",
    "--theme-yellow": p.yellow ?? "#facc15",
    "--theme-magenta": p.magenta ?? "#c084fc",
    "--theme-cyan": p.cyan ?? "#22d3ee",
    "--theme-red": red,
    "--theme-red-fg": foregroundFor(red),
    "--theme-fg-muted": step("muted"),
    "--theme-fg-subtle": step("subtle"),
    "--theme-fg-faint": step("faint"),
  };
}
