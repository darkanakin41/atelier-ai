import { beforeEach, describe, it, expect } from "vitest";
import {
  attentionOptionFromEvent,
  SHORTCUTS,
  SHORTCUT_SCOPES,
  chordFromEvent,
  chordTokens,
  formatChord,
  filterShortcutGroups,
  getShortcut,
  isAltGr,
  isCharacterKey,
  isReservedForShell,
  isWorkspaceDigitKey,
  matchesChord,
  matchesShortcut,
  paneIndexFromEvent,
  parseChord,
  shortcutConflict,
  shortcutHint,
  shortcutsByScope,
  withShortcut,
  workspaceIndexFromEvent,
} from "@/lib/shortcuts";
import { useSettings } from "@/store/settings";

const key = (init: Partial<KeyboardEvent>) =>
  ({ key: "", code: "", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...init }) as KeyboardEvent;

beforeEach(() => {
  useSettings.setState({ shortcutOverrides: {} });
});

describe("parseChord", () => {
  it("splits modifiers from the key", () => {
    expect(parseChord("Ctrl+Shift+P")).toEqual({ ctrl: true, shift: true, alt: false, meta: false, key: "P" });
    expect(parseChord("Alt+ArrowLeft")).toEqual({ ctrl: false, shift: false, alt: true, meta: false, key: "ArrowLeft" });
    expect(parseChord("?")).toEqual({ ctrl: false, shift: false, alt: false, meta: false, key: "?" });
  });

  it("treats a trailing + as the key itself", () => {
    expect(parseChord("Ctrl++")).toMatchObject({ ctrl: true, key: "+" });
  });
});

describe("matchesChord", () => {
  it("matches letters case-insensitively but with exact modifiers", () => {
    expect(matchesChord("Ctrl+Shift+P", key({ key: "P", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(matchesChord("Ctrl+Shift+P", key({ key: "p", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(matchesChord("Ctrl+Shift+P", key({ key: "P", ctrlKey: true }))).toBe(false);
    expect(matchesChord("Ctrl+K", key({ key: "k", ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(matchesChord("Ctrl+K", key({ key: "k", ctrlKey: true, metaKey: true }))).toBe(false);
  });

  it("matches named keys with exact Shift", () => {
    expect(matchesChord("Ctrl+Enter", key({ key: "Enter", ctrlKey: true }))).toBe(true);
    expect(matchesChord("Ctrl+Enter", key({ key: "Enter", ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(matchesChord("Alt+ArrowLeft", key({ key: "ArrowLeft", altKey: true }))).toBe(true);
    expect(matchesChord("Alt+ArrowLeft", key({ key: "ArrowRight", altKey: true }))).toBe(false);
  });

  it("matches Space by the physical key when key isn't a literal space", () => {
    expect(matchesChord("Ctrl+Shift+Space", key({ key: "Unidentified", code: "Space", ctrlKey: true, shiftKey: true }))).toBe(true);
  });

  it("matches Space against the literal space key", () => {
    expect(matchesChord("Ctrl+Shift+Space", key({ key: " ", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(matchesChord("Ctrl+Shift+Space", key({ key: " ", ctrlKey: true }))).toBe(false);
  });

  it("ignores Shift for symbol and digit keys unless the chord asks for it", () => {
    expect(matchesChord("Ctrl+0", key({ key: "0", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(matchesChord("Ctrl+0", key({ key: "0", ctrlKey: true }))).toBe(true);
    expect(matchesChord("?", key({ key: "?", shiftKey: true }))).toBe(true);
    expect(matchesChord("?", key({ key: "?" }))).toBe(true);
    expect(matchesChord("Ctrl+,", key({ key: ",", ctrlKey: true }))).toBe(true);
    expect(matchesChord("Ctrl+Shift++", key({ key: "+", ctrlKey: true }))).toBe(false);
    expect(matchesChord("Ctrl+Shift++", key({ key: "+", ctrlKey: true, shiftKey: true }))).toBe(true);
  });

  it("never matches a character-producing AltGr (Ctrl+Alt) keystroke", () => {
    expect(matchesChord("Ctrl+Alt+K", key({ key: "k", ctrlKey: true, altKey: true }))).toBe(false);
    expect(matchesChord("Ctrl+Alt+Space", key({ key: " ", ctrlKey: true, altKey: true }))).toBe(false);
    expect(isAltGr(key({ key: "@", ctrlKey: true, altKey: true }))).toBe(true);
    expect(isAltGr(key({ key: "@", altKey: true }))).toBe(false);
  });

  it("matches Ctrl+Alt with named keys, which never produce a character", () => {
    expect(isAltGr(key({ key: "ArrowLeft", ctrlKey: true, altKey: true }))).toBe(false);
    expect(matchesChord("Ctrl+Alt+ArrowLeft", key({ key: "ArrowLeft", ctrlKey: true, altKey: true }))).toBe(true);
    expect(matchesChord("Ctrl+Alt+ArrowLeft", key({ key: "ArrowLeft", altKey: true }))).toBe(false);
    expect(isCharacterKey("ArrowLeft")).toBe(false);
    expect(isCharacterKey(" ")).toBe(true);
    expect(isCharacterKey("Space")).toBe(true);
  });
});

describe("matchesShortcut / isReservedForShell", () => {
  it("matches any of an entry's alternative chords", () => {
    expect(matchesShortcut("command-palette", key({ key: "P", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(matchesShortcut("command-palette", key({ key: "k", ctrlKey: true }))).toBe(true);
    expect(matchesShortcut("command-palette", key({ key: "p", ctrlKey: true }))).toBe(false);
  });

  it("reserves Ctrl+K/P/F for the shell but not their Shift variants", () => {
    for (const k of ["k", "p", "f"]) {
      expect(isReservedForShell(key({ key: k, ctrlKey: true }))).toBe(true);
      expect(isReservedForShell(key({ key: k.toUpperCase(), ctrlKey: true, shiftKey: true }))).toBe(false);
    }
  });
});

describe("display-only entries", () => {
  it("are never matched, even when a key looks like a chord", () => {
    expect(matchesShortcut("resize-exit", key({ key: "Escape" }))).toBe(false);
    expect(matchesShortcut("copy-visual", key({ key: "v" }))).toBe(false);
    expect(matchesShortcut("focus-terminal", key({ key: "Escape" }))).toBe(true);
  });
});

describe("isWorkspaceDigitKey", () => {
  it("is true for the physical digit row 1…9 only, whatever it types", () => {
    expect(isWorkspaceDigitKey({ code: "Digit6" })).toBe(true);
    expect(isWorkspaceDigitKey({ code: "Digit0" })).toBe(false);
    expect(isWorkspaceDigitKey({ code: "Numpad6" })).toBe(false);
    expect(isWorkspaceDigitKey({})).toBe(false);
  });
});

describe("workspaceIndexFromEvent", () => {
  it("maps AZERTY Digit6 ('-') to workspace 6", () => {
    expect(workspaceIndexFromEvent(key({ key: "-", code: "Digit6", ctrlKey: true }))).toBe(6);
  });

  it("reads the physical digit key", () => {
    expect(workspaceIndexFromEvent(key({ key: "&", code: "Digit1", ctrlKey: true }))).toBe(1);
    expect(workspaceIndexFromEvent(key({ key: "9", code: "Digit9", ctrlKey: true }))).toBe(9);
  });

  it("falls back to the key when there is no code", () => {
    expect(workspaceIndexFromEvent(key({ key: "3", ctrlKey: true }))).toBe(3);
  });

  it("rejects 0, missing Ctrl and extra modifiers", () => {
    expect(workspaceIndexFromEvent(key({ key: "0", code: "Digit0", ctrlKey: true }))).toBeNull();
    expect(workspaceIndexFromEvent(key({ key: "1", code: "Digit1" }))).toBeNull();
    expect(workspaceIndexFromEvent(key({ key: "!", code: "Digit1", ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(workspaceIndexFromEvent(key({ key: "1", code: "Digit1", ctrlKey: true, altKey: true }))).toBeNull();
  });
});

describe("display", () => {
  it("renders arrows, Escape and modifiers", () => {
    expect(chordTokens("Ctrl+Alt+Shift+ArrowRight", false)).toEqual(["Ctrl", "Shift", "Alt", "→"]);
    expect(formatChord("Escape", false)).toBe("Esc");
    expect(formatChord("Ctrl+Shift+P", false)).toBe("Ctrl+Shift+P");
  });

  it("uses macOS modifier symbols on a Mac", () => {
    expect(chordTokens("Ctrl+Alt+Shift+Meta+K", true)).toEqual(["⌃", "⇧", "⌥", "⌘", "K"]);
  });

  it("builds tooltip text from the primary chord", () => {
    expect(shortcutHint("dashboard")).toBe("Ctrl+Shift+N");
    expect(withShortcut("Dashboard", "dashboard")).toBe("Dashboard (Ctrl+Shift+N)");
    expect(shortcutHint("command-palette")).toBe("Ctrl+Shift+P");
  });
});

describe("registry", () => {
  it("has unique ids and only known scopes", () => {
    const ids = SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const scopes = new Set(SHORTCUT_SCOPES.map((s) => s.scope));
    for (const s of SHORTCUTS) expect(scopes.has(s.scope)).toBe(true);
    expect(getShortcut("settings").keys).toEqual(["Ctrl+,"]);
  });

  it("never binds two matchable app shortcuts to the same chord", () => {
    const appScopes = new Set(["global", "workspaces", "panes", "panel", "terminal"]);
    const seen = new Map<string, string>();
    for (const s of SHORTCUTS.filter((x) => appScopes.has(x.scope) && x.id !== "shell-keys" && !("displayOnly" in x))) {
      for (const chord of s.keys) {
        const normalized = JSON.stringify({ ...parseChord(chord), key: parseChord(chord).key.toLowerCase() });
        expect(seen.get(normalized), `${chord} bound by ${seen.get(normalized)} and ${s.id}`).toBeUndefined();
        seen.set(normalized, s.id);
      }
    }
  });

  it("binds no shortcut to Ctrl+Alt + a character key (AltGr on non-US layouts)", () => {
    for (const s of SHORTCUTS) {
      for (const chord of s.keys) {
        const c = parseChord(chord);
        expect(c.ctrl && c.alt && isCharacterKey(c.key), chord).toBe(false);
      }
    }
  });

  it("groups shortcuts by scope in display order", () => {
    const groups = shortcutsByScope();
    expect(groups.map((g) => g.scope)).toEqual(SHORTCUT_SCOPES.map((s) => s.scope));
    expect(groups.flatMap((g) => g.shortcuts)).toHaveLength(SHORTCUTS.length);
    expect(groups.find((g) => g.scope === "sidebar")!.shortcuts.map((s) => s.id)).toContain("sidebar-navigate");
  });
});

describe("filterShortcutGroups", () => {
  const groups = shortcutsByScope();

  it("returns the full reference for an empty query", () => {
    expect(filterShortcutGroups(groups, "   ")).toBe(groups);
  });

  it("matches labels, ids, scopes and rendered chords", () => {
    const byLabel = filterShortcutGroups(groups, "command palette");
    expect(byLabel.flatMap((g) => g.shortcuts).map((s) => s.id)).toEqual(["command-palette"]);

    const byId = filterShortcutGroups(groups, "focus-cycle");
    expect(byId.flatMap((g) => g.shortcuts).map((s) => s.id)).toEqual(["focus-cycle"]);

    const byChord = filterShortcutGroups(groups, "ctrl+shift+e");
    expect(byChord.flatMap((g) => g.shortcuts).map((s) => s.id)).toContain("focus-sidebar");
  });

  it("drops groups with no matching shortcuts", () => {
    const result = filterShortcutGroups(groups, "visual selection");
    expect(result.map((g) => g.scope)).toEqual(["copy"]);
  });

  it("returns nothing for an unmatched query", () => {
    expect(filterShortcutGroups(groups, "zzzz")).toEqual([]);
  });
});

describe("shortcut overrides", () => {
  it("matches the override and stops matching the old chord", () => {
    useSettings.setState({ shortcutOverrides: { "command-palette": "Ctrl+Shift+K" } });
    expect(matchesShortcut("command-palette", key({ key: "K", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(matchesShortcut("command-palette", key({ key: "k", ctrlKey: true }))).toBe(false);
    expect(shortcutHint("command-palette")).toBe("Ctrl+Shift+K");
  });

  it("reflects the override in grouped shortcuts", () => {
    useSettings.setState({ shortcutOverrides: { dashboard: "Ctrl+Alt+H" } });
    const dashboard = shortcutsByScope().flatMap((g) => g.shortcuts).find((s) => s.id === "dashboard");
    expect(dashboard?.keys).toEqual(["Ctrl+Alt+H"]);
  });

  it("reports a conflict with another shortcut", () => {
    expect(shortcutConflict("command-palette", "Ctrl+Shift+N")?.id).toBe("dashboard");
    expect(shortcutConflict("command-palette", "Ctrl+Shift+K")).toBeUndefined();
  });
});

describe("chordFromEvent", () => {
  it("builds a modifier chord", () => {
    expect(chordFromEvent(key({ key: "k", ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+K");
    expect(chordFromEvent(key({ key: " ", ctrlKey: true }))).toBe("Ctrl+Space");
    expect(chordFromEvent(key({ key: "F5" }))).toBe("F5");
  });

  it("rejects bare characters, modifier-only presses and plus", () => {
    expect(chordFromEvent(key({ key: "a" }))).toBeNull();
    expect(chordFromEvent(key({ key: "Shift", shiftKey: true }))).toBeNull();
    expect(chordFromEvent(key({ key: "+", ctrlKey: true }))).toBeNull();
  });
});

describe("paneIndexFromEvent", () => {
  it("returns the physical digit for Ctrl+Alt+digit", () => {
    expect(paneIndexFromEvent(key({ key: "2", code: "Digit2", ctrlKey: true, altKey: true }))).toBe(2);
  });

  it("rejects missing modifiers, Shift and out-of-range digits", () => {
    expect(paneIndexFromEvent(key({ key: "2", code: "Digit2", ctrlKey: true }))).toBeNull();
    expect(paneIndexFromEvent(key({ key: "2", code: "Digit2", ctrlKey: true, altKey: true, shiftKey: true }))).toBeNull();
    expect(paneIndexFromEvent(key({ key: "0", code: "Digit0", ctrlKey: true, altKey: true }))).toBeNull();
  });
});

describe("attentionOptionFromEvent", () => {
  it("returns the physical digit for Alt+digit, including AZERTY and macOS Option characters", () => {
    expect(attentionOptionFromEvent(key({ key: "1", code: "Digit1", altKey: true }))).toBe(1);
    expect(attentionOptionFromEvent(key({ key: "&", code: "Digit1", altKey: true }))).toBe(1);
    expect(attentionOptionFromEvent(key({ key: "™", code: "Digit2", altKey: true }))).toBe(2);
  });

  it("rejects other modifiers and digits above 3", () => {
    expect(attentionOptionFromEvent(key({ key: "1", code: "Digit1" }))).toBeNull();
    expect(attentionOptionFromEvent(key({ key: "1", code: "Digit1", altKey: true, ctrlKey: true }))).toBeNull();
    expect(attentionOptionFromEvent(key({ key: "!", code: "Digit1", altKey: true, shiftKey: true }))).toBeNull();
    expect(attentionOptionFromEvent(key({ key: "1", code: "Digit1", altKey: true, metaKey: true }))).toBeNull();
    expect(attentionOptionFromEvent(key({ key: "4", code: "Digit4", altKey: true }))).toBeNull();
  });

  it("leaves the numpad alone, since Alt+numpad types a character code on Windows", () => {
    expect(attentionOptionFromEvent(key({ key: "1", code: "Numpad1", altKey: true }))).toBeNull();
  });
});
