import { describe, it, expect } from "vitest";
import { themeBaseVars } from "./themeVars";
import { DEFAULT_TERMINAL_THEME, TERMINAL_THEMES, type TerminalTheme } from "./terminalThemes";
import { contrast, mix } from "@/test/wcag";

function hueOfHex(hex: string): number {
  const bare = hex.replace("#", "");
  const n = parseInt(bare.length === 3 ? bare.replace(/./g, (c) => c + c) : bare, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => c / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return ((h * 60) % 360 + 360) % 360;
}

// The resolver may nudge a red's lightness to make it legible, so asserting an
// exact hex would pin the tuning rather than the behaviour. These assert the two
// properties that actually matter: which colour it derives from, and that the
// result is legible.
const FALLBACK_HUE = 0; // #f87171
function expectHueNear(actual: string, expected: number, tolerance = 8) {
  const raw = Math.abs(hueOfHex(actual) - expected) % 360;
  const delta = Math.min(raw, 360 - raw);
  expect(delta, `hue of ${actual} vs ${expected}`).toBeLessThanOrEqual(tolerance);
}

const make = (theme: Record<string, string>, accent?: string): TerminalTheme => ({
  id: "x",
  name: "X",
  theme: theme as TerminalTheme["theme"],
  accent,
});

describe("themeBaseVars", () => {
  it("maps bg/fg/green/blue/red straight from the palette", () => {
    const v = themeBaseVars(
      make({
        background: "#111",
        foreground: "#eee",
        green: "#0f0",
        blue: "#00f",
        red: "#f66",
        cursor: "#abc",
      }),
    );
    expect(v["--theme-bg"]).toBe("#111");
    expect(v["--theme-fg"]).toBe("#eee");
    expect(v["--theme-green"]).toBe("#0f0");
    expect(v["--theme-blue"]).toBe("#00f");
    expectHueNear(v["--theme-red"], hueOfHex("#f66"));
  });

  it("maps yellow/magenta/cyan straight from the palette, unlike red they are never adjusted", () => {
    const v = themeBaseVars(
      make({ yellow: "#ff0", magenta: "#f0f", cyan: "#0ff" }),
    );
    expect(v["--theme-yellow"]).toBe("#ff0");
    expect(v["--theme-magenta"]).toBe("#f0f");
    expect(v["--theme-cyan"]).toBe("#0ff");
  });

  it("falls back yellow/magenta/cyan to the Atelier Dark defaults when the palette omits them", () => {
    const v = themeBaseVars(make({}));
    expect(v["--theme-yellow"]).toBe("#facc15");
    expect(v["--theme-magenta"]).toBe("#c084fc");
    expect(v["--theme-cyan"]).toBe("#22d3ee");
  });

  it("prefers an explicit accent over the cursor color", () => {
    expect(themeBaseVars(make({ cursor: "#abc" }, "#f0f"))["--theme-accent"]).toBe("#f0f");
  });

  it("falls back to cursor, then foreground, then a default", () => {
    expect(themeBaseVars(make({ cursor: "#abc" }))["--theme-accent"]).toBe("#abc");
    expect(themeBaseVars(make({ foreground: "#eee" }))["--theme-accent"]).toBe("#eee");
    expect(themeBaseVars(make({}))["--theme-accent"]).toBe("#e5e5e5");
  });

  it("falls back only for the missing field, keeping the rest of the palette", () => {
    const v = themeBaseVars(
      make({ background: "#111", foreground: "#eee", green: "#0f0", blue: "#00f" }),
    );
    expectHueNear(v["--theme-red"], FALLBACK_HUE);
    expect(v["--theme-bg"]).toBe("#111");
    expect(v["--theme-fg"]).toBe("#eee");
    expect(v["--theme-green"]).toBe("#0f0");
    expect(v["--theme-blue"]).toBe("#00f");
  });

  it("rejects a red identical to the accent, so --destructive never matches --primary", () => {
    // cyberpunk and claude both reuse their cursor colour as `red`.
    expectHueNear(themeBaseVars(make({ cursor: "#e040fb", red: "#e040fb" }))["--theme-red"], FALLBACK_HUE);
    expectHueNear(themeBaseVars(make({ red: "#c6613f" }, "#c6613f"))["--theme-red"], FALLBACK_HUE);
  });

  it("rejects a red identical to the cursor even when the accent differs", () => {
    expectHueNear(
      themeBaseVars(make({ cursor: "#c6613f", red: "#c6613f" }, "#e8805d"))["--theme-red"],
      FALLBACK_HUE,
    );
  });

  it("rejects a red that is not a red hue", () => {
    // Matrix calls #00c030 its red; a green --destructive reads as success.
    for (const red of ["#00c030", "#268bd2", "#808080"]) {
      expectHueNear(themeBaseVars(make({ red }))["--theme-red"], FALLBACK_HUE);
    }
  });

  it("rejects a malformed hex rather than emitting it as a colour", () => {
    for (const red of ["notahex", "#ff00", ""]) {
      expectHueNear(themeBaseVars(make({ red }))["--theme-red"], FALLBACK_HUE);
    }
  });

  it("accepts shorthand hex and normalises it when comparing against the accent", () => {
    expectHueNear(themeBaseVars(make({ red: "#f66" }))["--theme-red"], hueOfHex("#f66"));
    // #f66 and #ff6666 are the same colour, so this must still read as a collision.
    expectHueNear(themeBaseVars(make({ red: "#f66" }, "#ff6666"))["--theme-red"], FALLBACK_HUE);
  });

  it("includes the hue-band boundaries", () => {
    // hue 25 (upper edge) and hue 335 (lower edge) are inside the band, so the
    // theme's own hue survives; just outside, the fallback's hue takes over.
    expectHueNear(themeBaseVars(make({ red: "#ff6a00" }))["--theme-red"], hueOfHex("#ff6a00"));
    expectHueNear(themeBaseVars(make({ red: "#ff006a" }))["--theme-red"], hueOfHex("#ff006a"));
    expectHueNear(themeBaseVars(make({ red: "#ff8000" }))["--theme-red"], FALLBACK_HUE);
    expectHueNear(themeBaseVars(make({ red: "#ff00c8" }))["--theme-red"], FALLBACK_HUE);
  });

  it("keeps reds inside the destructive hue band, including the magenta and orange edges", () => {
    expectHueNear(themeBaseVars(make({ red: "#f38ba8" }))["--theme-red"], hueOfHex("#f38ba8"));
    expectHueNear(themeBaseVars(make({ red: "#d08770" }))["--theme-red"], hueOfHex("#d08770"));
  });

  it("lightens a too-dark red instead of replacing it, preserving the theme's hue", () => {
    const gruvbox = { background: "#282828", foreground: "#ebdbb2", red: "#cc241d" };
    const resolved = themeBaseVars(make(gruvbox))["--theme-red"];
    expect(resolved).not.toBe("#cc241d");
    expect(resolved).not.toBe("#f87171");
    // Same hue family as the palette's own red, not a generic fallback.
    expect(Math.abs(hueOfHex(resolved) - hueOfHex("#cc241d"))).toBeLessThan(10);
  });

  it("falls back when the theme's own surfaces are unparseable", () => {
    // Without a card the red can't be measured against anything, so trusting it
    // would silently skip the contrast gate.
    expect(
      themeBaseVars(make({ background: "not-a-colour", foreground: "#eee", red: "#cc241d" }))[
        "--theme-red"
      ],
    ).toBe("#f87171");
  });

  it("darkens rather than lightens when the ground is light", () => {
    // Lightening only raises contrast against a dark surface; on a light one the
    // adjustment has to go the other way, and the fallback red is no exception.
    const light = { background: "#fdf6e3", foreground: "#657b83" };
    const surface = mix("#fdf6e3", "#657b83", 0.86);
    for (const red of ["#e8a0a0", "#c6613f"]) {
      const resolved = themeBaseVars(make({ ...light, red }))["--theme-red"];
      expect(contrast(resolved, surface), `${red} on a light ground`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("pairs a dark red with light text and a light red with dark text", () => {
    // A dark red only survives the contrast gate on a light ground, which is the
    // only place the light-foreground branch is reachable.
    const light = { background: "#ffffff", foreground: "#000000" };
    expect(themeBaseVars(make({ ...light, red: "#cc241d" }))["--theme-red-fg"]).toBe("#ffffff");
    expect(themeBaseVars(make({ red: "#f87171" }))["--theme-red-fg"]).toBe("#000000");
    expect(themeBaseVars(make({ red: "#f38ba8" }))["--theme-red-fg"]).toBe("#000000");
  });

  it("every shipped theme resolves a usable destructive pair", () => {
    for (const entry of TERMINAL_THEMES) {
      const v = themeBaseVars(entry);
      expect(v["--theme-red"], `${entry.id} destructive vs accent`).not.toBe(v["--theme-accent"]);
      expect(v["--theme-red"], `${entry.id} destructive vs green`).not.toBe(v["--theme-green"]);
      // The badge role: --destructive-foreground on a --destructive fill.
      expect(contrast(v["--theme-red"], v["--theme-red-fg"]), `${entry.id} destructive badge`)
        .toBeGreaterThanOrEqual(4.5);
    }
  });

  // The token's dominant role is `text-destructive` on the app ground, not the
  // badge fill — and asserting only the badge pair is how four themes shipped at
  // 2.3-3.8:1 while this suite stayed green.
  it("every shipped theme keeps text-destructive legible on card and background", () => {
    for (const entry of TERMINAL_THEMES) {
      const v = themeBaseVars(entry);
      const card = mix(v["--theme-bg"], v["--theme-fg"], 0.94);
      expect(contrast(v["--theme-red"], v["--theme-bg"]), `${entry.id} on background`)
        .toBeGreaterThanOrEqual(4.5);
      expect(contrast(v["--theme-red"], card), `${entry.id} on card`).toBeGreaterThanOrEqual(4.5);
    }
  });

  // index.css derives --card (94%), --popover/--muted (92%), --secondary (90%)
  // and --accent (86%) from the theme. --accent is the lightest, so a foreground
  // that clears it clears all four. Gating on --card left text at 3.6-4.4:1 here.
  it("every shipped theme keeps the foreground ramp legible on the lightest surface", () => {
    for (const entry of TERMINAL_THEMES) {
      const v = themeBaseVars(entry);
      const surface = mix(v["--theme-bg"], v["--theme-fg"], 0.86);
      expect(contrast(v["--theme-fg-muted"], surface), `${entry.id} muted`).toBeGreaterThanOrEqual(7);
      expect(contrast(v["--theme-fg-subtle"], surface), `${entry.id} subtle`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v["--theme-fg-faint"], surface), `${entry.id} faint`).toBeGreaterThanOrEqual(2.5);
      expect(contrast(v["--theme-red"], surface), `${entry.id} destructive`).toBeGreaterThanOrEqual(4.5);
    }
  });

  // --primary is `text-primary` at many call sites, and the fill under
  // --primary-foreground on buttons. `.themed` maps --primary-foreground to
  // --theme-bg, so the background assertion covers the button pair as well.
  // --accent (86%) is the worst-case surface, the one closest to --theme-fg
  // (lightest on a dark theme, darkest on a light one), so clearing it clears
  // --popover and --secondary too. The `bg-primary/10` tint (IconButton's
  // active state) over --card is gated separately because the tint pulls the
  // ground toward the text.
  // atelier-dark is exempt: it is the unthemed default, so useThemeVars discards
  // these vars and index.css's authored :root chrome applies instead
  // (cssTokenContrast.test.ts gates that).
  it("every themed built-in keeps --primary legible as text and as a button fill", () => {
    for (const entry of TERMINAL_THEMES.filter((t) => t.id !== DEFAULT_TERMINAL_THEME)) {
      const v = themeBaseVars(entry);
      const accent = v["--theme-accent"];
      const card = mix(v["--theme-bg"], v["--theme-fg"], 0.94);
      const worstCase = mix(v["--theme-bg"], v["--theme-fg"], 0.86);
      expect(contrast(accent, v["--theme-bg"]), `${entry.id} on background`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(accent, card), `${entry.id} on card`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(accent, worstCase), `${entry.id} on accent surface`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(accent, mix(accent, card, 0.1)), `${entry.id} on primary/10 tint`)
        .toBeGreaterThanOrEqual(4.5);
    }
  });

  it("extends the ramp toward black, not white, when a light theme's own fg is too faint", () => {
    // #888 on white is ~3.5:1, so no blend of the two reaches muted's 7:1; the
    // second leg has to keep darkening past the theme's foreground.
    const v = themeBaseVars(make({ background: "#ffffff", foreground: "#888888" }));
    const surface = mix("#ffffff", "#888888", 0.86);
    expect(contrast(v["--theme-fg-muted"], surface)).toBeGreaterThanOrEqual(7);
    expect(contrast(v["--theme-fg-muted"], "#000000")).toBeLessThan(contrast("#888888", "#000000"));
  });

  it("uses Atelier-Dark fallbacks for any missing palette field", () => {
    const v = themeBaseVars(make({}));
    expect(v).toMatchObject({
      "--theme-bg": "#0a0a0a",
      "--theme-fg": "#e5e5e5",
      "--theme-accent": "#e5e5e5",
      "--theme-green": "#4ade80",
      "--theme-blue": "#60a5fa",
      "--theme-red-fg": "#000000",
    });
    // The fallback red is itself held to the contrast gate, so it may be nudged
    // off #f87171 — its hue is the invariant, not its exact value.
    expectHueNear(v["--theme-red"], FALLBACK_HUE);
    // The ramp steps are derived, not fallbacks — their contract is the contrast
    // asserted below, not a fixed value.
    for (const k of ["--theme-fg-muted", "--theme-fg-subtle", "--theme-fg-faint"] as const) {
      expect(v[k], k).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});
