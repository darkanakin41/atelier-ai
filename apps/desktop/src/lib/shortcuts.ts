import { useSettings } from "@/store/settings";

export type ShortcutScope =
  | "global"
  | "workspaces"
  | "panes"
  | "panel"
  | "terminal"
  | "sidebar"
  | "pane-header"
  | "resize"
  | "copy";

export const SHORTCUT_SCOPES: { scope: ShortcutScope; title: string }[] = [
  { scope: "global", title: "Global" },
  { scope: "workspaces", title: "Workspaces" },
  { scope: "panes", title: "Panes" },
  { scope: "panel", title: "Workspace panel" },
  { scope: "terminal", title: "Terminal (when focused)" },
  { scope: "sidebar", title: "Workspace list (when focused)" },
  { scope: "pane-header", title: "Pane header" },
  { scope: "resize", title: "Resize mode" },
  { scope: "copy", title: "Copy mode" },
];

type ShortcutDef = {
  id: string;
  label: string;
  scope: ShortcutScope;
  // Alternative chords ("Ctrl+Shift+P"), the first being the one shown in
  // tooltips and the command palette.
  keys: readonly string[];
  // Listed in the shortcuts modal only: its keys aren't real chords
  // ("Double-click", "hjkl", "Ctrl+1…9") or are handled outside the registry,
  // so matchesShortcut never matches it.
  displayOnly?: true;
};

export const SHORTCUTS = [
  { id: "command-palette", label: "Command palette", scope: "global", keys: ["Ctrl+Shift+P", "Ctrl+K"] },
  { id: "file-open", label: "Fuzzy file open", scope: "global", keys: ["Ctrl+Shift+O", "Ctrl+P"] },
  { id: "settings", label: "Settings", scope: "global", keys: ["Ctrl+,"] },
  { id: "dashboard", label: "Home", scope: "global", keys: ["Ctrl+Shift+N"] },
  { id: "attention-queue", label: "Attention Queue", scope: "global", keys: ["Ctrl+Shift+A"] },
  { id: "focus-sidebar", label: "Focus workspace list", scope: "global", keys: ["Ctrl+Shift+E"] },
  { id: "focus-cycle", label: "Move focus between terminal and workspace list (F6 again to return)", scope: "global", keys: ["F6"] },
  { id: "focus-terminal", label: "Focus active terminal (outside a terminal)", scope: "global", keys: ["Escape"] },
  { id: "show-shortcuts", label: "Show shortcuts (outside a terminal)", scope: "global", keys: ["?"] },

  { id: "workspace-by-index", label: "Switch to the Nth workspace in the sidebar (digit row, even in a terminal)", scope: "workspaces", keys: ["Ctrl+1…9"], displayOnly: true },
  { id: "workspace-mru-next", label: "Switch to recent workspaces (hold Ctrl, repeat Tab)", scope: "workspaces", keys: ["Ctrl+Tab"] },
  { id: "workspace-mru-previous", label: "Cycle recent workspaces backwards", scope: "workspaces", keys: ["Ctrl+Shift+Tab"] },
  { id: "next-blocked", label: "Go to next agent that needs you", scope: "workspaces", keys: ["Ctrl+Enter"] },
  { id: "previous-blocked", label: "Go to previous agent that needs you", scope: "workspaces", keys: ["Ctrl+Shift+Enter"] },

  { id: "new-agent-session", label: "New agent session (split right)", scope: "panes", keys: ["Ctrl+Shift+T"] },
  { id: "new-terminal-session", label: "New terminal (split right)", scope: "panes", keys: ["Ctrl+Shift+S"] },
  { id: "split-right", label: "Split focused pane right", scope: "panes", keys: ["Ctrl+Alt+Shift+ArrowRight"] },
  { id: "split-down", label: "Split focused pane down", scope: "panes", keys: ["Ctrl+Alt+Shift+ArrowDown"] },
  { id: "focus-pane-left", label: "Focus left pane", scope: "panes", keys: ["Ctrl+Alt+ArrowLeft"] },
  { id: "focus-pane-right", label: "Focus right pane", scope: "panes", keys: ["Ctrl+Alt+ArrowRight"] },
  { id: "focus-pane-up", label: "Focus pane above", scope: "panes", keys: ["Ctrl+Alt+ArrowUp"] },
  { id: "focus-pane-down", label: "Focus pane below", scope: "panes", keys: ["Ctrl+Alt+ArrowDown"] },
  { id: "fullscreen-pane", label: "Toggle fullscreen pane", scope: "panes", keys: ["Ctrl+Shift+M"] },
  { id: "pane-by-index", label: "Jump to the Nth pane in the active workspace", scope: "panes", keys: ["Ctrl+Alt+1…9"], displayOnly: true },
  { id: "close-pane", label: "Close pane", scope: "panes", keys: ["Ctrl+Shift+W"] },
  { id: "reopen-pane", label: "Reopen the last closed pane", scope: "panes", keys: ["Ctrl+Shift+Z"] },
  { id: "resize-mode", label: "Toggle pane resize mode", scope: "panes", keys: ["Ctrl+Shift+R"] },

  { id: "toggle-panel", label: "Toggle workspace panel", scope: "panel", keys: ["Ctrl+Shift+B"] },
  { id: "panel-diff", label: "Show or hide the panel on the Diff tab", scope: "panel", keys: ["Ctrl+Shift+D"] },
  { id: "panel-files", label: "Show or hide the panel on the Files tab", scope: "panel", keys: ["Ctrl+Shift+X"] },

  { id: "terminal-search", label: "Search terminal output", scope: "terminal", keys: ["Ctrl+Shift+F"] },
  { id: "soft-newline", label: "Insert line break (don't submit)", scope: "terminal", keys: ["Shift+Enter"] },
  { id: "copy-selection", label: "Copy selection", scope: "terminal", keys: ["Ctrl+Shift+C"] },
  { id: "paste", label: "Paste (an image-only clipboard is sent to the agent — experimental)", scope: "terminal", keys: ["Ctrl+V"] },
  { id: "paste-text", label: "Paste text", scope: "terminal", keys: ["Ctrl+Shift+V"] },
  { id: "zoom-in", label: "Increase terminal font size (numpad + too)", scope: "terminal", keys: ["Ctrl+=", "Ctrl++"] },
  { id: "zoom-out", label: "Decrease terminal font size (numpad - too; replaces readline undo)", scope: "terminal", keys: ["Ctrl+-"] },
  { id: "zoom-reset", label: "Reset terminal font size (numpad 0 too)", scope: "terminal", keys: ["Ctrl+0"] },
  { id: "open-link", label: "Open link", scope: "terminal", keys: ["Ctrl+Click"], displayOnly: true },
  { id: "copy-mode", label: "Enter copy mode", scope: "terminal", keys: ["Ctrl+Shift+Space"] },
  // A focused terminal passes these to the shell; outside a terminal Ctrl+K
  // and Ctrl+P still open the palette (see command-palette / file-open).
  { id: "shell-keys", label: "Sent to the shell, not Atelier", scope: "terminal", keys: ["Ctrl+K", "Ctrl+P", "Ctrl+F"] },

  { id: "sidebar-navigate", label: "Move between workspaces", scope: "sidebar", keys: ["ArrowUp", "ArrowDown"], displayOnly: true },
  { id: "sidebar-collapse", label: "Collapse / expand the focused group", scope: "sidebar", keys: ["ArrowLeft", "ArrowRight"], displayOnly: true },
  { id: "sidebar-type-ahead", label: "Jump to a workspace by name", scope: "sidebar", keys: ["A-Z"], displayOnly: true },

  { id: "rename-pane", label: "Rename session label", scope: "pane-header", keys: ["Double-click", "Enter"], displayOnly: true },

  { id: "resize-width", label: "Narrow / widen focused pane", scope: "resize", keys: ["h", "l"], displayOnly: true },
  { id: "resize-height", label: "Shorter / taller focused pane", scope: "resize", keys: ["k", "j"], displayOnly: true },
  { id: "resize-exit", label: "Exit resize mode", scope: "resize", keys: ["Escape"], displayOnly: true },

  { id: "copy-move", label: "Move cursor (arrow keys also work)", scope: "copy", keys: ["hjkl"], displayOnly: true },
  { id: "copy-visual", label: "Start / stop visual selection", scope: "copy", keys: ["v"], displayOnly: true },
  { id: "copy-yank", label: "Yank selection to clipboard", scope: "copy", keys: ["y", "Ctrl+C"], displayOnly: true },
  { id: "copy-top-bottom", label: "Jump to top / bottom", scope: "copy", keys: ["g", "G"], displayOnly: true },
  { id: "copy-line-ends", label: "Jump to line start / end", scope: "copy", keys: ["0", "$"], displayOnly: true },
  { id: "copy-exit", label: "Exit copy mode", scope: "copy", keys: ["Escape", "q"], displayOnly: true },
] as const satisfies readonly ShortcutDef[];

export type ShortcutId = (typeof SHORTCUTS)[number]["id"];
export type Shortcut = ShortcutDef & { id: ShortcutId };

const BY_ID = new Map<string, Shortcut>(SHORTCUTS.map((s) => [s.id, s]));

export function getShortcut(id: ShortcutId): Shortcut {
  const shortcut = BY_ID.get(id)!;
  const override = useSettings.getState?.()?.shortcutOverrides?.[id];
  return override ? { ...shortcut, keys: [override] } : shortcut;
}

type Chord = { ctrl: boolean; shift: boolean; alt: boolean; meta: boolean; key: string };

const MODIFIERS = ["Ctrl", "Shift", "Alt", "Meta"] as const;

export function parseChord(chord: string): Chord {
  const parts = chord.split("+");
  // "Ctrl++" splits into a trailing empty part: the key itself is "+".
  if (parts.length > 1 && parts[parts.length - 1] === "") parts.splice(-2, 2, "+");
  const key = parts.pop()!;
  const mods = new Set(parts);
  return { ctrl: mods.has("Ctrl"), shift: mods.has("Shift"), alt: mods.has("Alt"), meta: mods.has("Meta"), key };
}

// AltGr arrives as Ctrl+Alt on Windows, so Ctrl+Alt on a key that produces a
// character is how a non-US layout types @ or € — never a shortcut. Named keys
// (arrows, Enter…) can't produce a character, so Ctrl+Alt+Arrow is safe.
// Takes an e.key (" " for space) or a chord key ("Space").
export function isCharacterKey(key: string): boolean {
  return key.length === 1 || key === "Space";
}

export function isAltGr(e: Pick<KeyboardEvent, "ctrlKey" | "altKey" | "key">): boolean {
  return e.ctrlKey && e.altKey && isCharacterKey(e.key);
}

type KeyEventLike = Pick<KeyboardEvent, "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey"> & { code?: string };

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta"]);

export function chordFromEvent(e: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.shiftKey) mods.push("Shift");
  if (e.altKey) mods.push("Alt");
  if (e.metaKey) mods.push("Meta");
  const raw = e.key === " " ? "Space" : e.key;
  if (raw.includes("+") || raw.length === 0) return null;
  const key = raw.length === 1 ? raw.toUpperCase() : raw;
  if (mods.length === 0 && !/^F\d{1,2}$/.test(key)) return null;
  return [...mods, key].join("+");
}

function sameChord(a: string, b: string): boolean {
  const ca = parseChord(a);
  const cb = parseChord(b);
  return (
    ca.ctrl === cb.ctrl &&
    ca.alt === cb.alt &&
    ca.shift === cb.shift &&
    ca.meta === cb.meta &&
    ca.key.toLowerCase() === cb.key.toLowerCase()
  );
}

export function shortcutConflict(id: ShortcutId, chord: string): Shortcut | undefined {
  return SHORTCUTS.find((s) => {
    if (s.id === id) return false;
    const def = getShortcut(s.id);
    return !def.displayOnly && def.keys.some((key) => sameChord(key, chord));
  });
}

export function matchesChord(chord: string, e: KeyEventLike): boolean {
  if (isAltGr(e)) return false;
  const c = parseChord(chord);
  if (c.ctrl !== e.ctrlKey || c.alt !== e.altKey || c.meta !== e.metaKey) return false;
  // e.code covers layouts/IMEs where the space bar doesn't report key " ".
  if (c.key === "Space") return (e.key === " " || e.code === "Space") && c.shift === e.shiftKey;
  if (c.key.length > 1) return e.key === c.key && c.shift === e.shiftKey;
  if (/^[a-z]$/i.test(c.key)) return e.key.toLowerCase() === c.key.toLowerCase() && c.shift === e.shiftKey;
  // Symbols like "?" and digits need Shift on some layouts (AZERTY) and not
  // others, so Shift is only checked when the chord itself asks for it.
  return e.key === c.key && (!c.shift || e.shiftKey);
}

export function matchesShortcut(id: ShortcutId, e: KeyEventLike): boolean {
  const shortcut = getShortcut(id);
  return !shortcut.displayOnly && shortcut.keys.some((k) => matchesChord(k, e));
}

export function isReservedForShell(e: KeyEventLike): boolean {
  return matchesShortcut("shell-keys", e);
}

// The physical digit row 1…9 belongs to workspace switching, whatever
// character the layout puts there (AZERTY's Digit6 types "-"), so a chord
// that would otherwise read e.key (terminal zoom) must yield to it.
const WORKSPACE_DIGIT_CODE = /^Digit([1-9])$/;

export function isWorkspaceDigitKey(e: { code?: string }): boolean {
  return WORKSPACE_DIGIT_CODE.test(e.code ?? "");
}

// Ctrl+1…9 by physical key (e.code), so layouts whose digit row needs Shift
// (AZERTY) still work. Returns the 1-based index, or null.
const PANE_DIGIT_CODE = /^Digit([1-9])$/;

export function paneIndexFromEvent(e: KeyEventLike): number | null {
  if (!e.ctrlKey || !e.altKey || e.shiftKey || e.metaKey) return null;
  const m = PANE_DIGIT_CODE.exec(e.code ?? "") ?? /^([1-9])$/.exec(e.key);
  return m ? Number(m[1]) : null;
}

// Alt+1…3 answers a permission prompt. Numpad digits are left out: on Windows
// Alt+numpad types a character by its code.
export function attentionOptionFromEvent(e: KeyEventLike): number | null {
  if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return null;
  const m = /^Digit([1-3])$/.exec(e.code ?? "");
  return m ? Number(m[1]) : null;
}

export function workspaceIndexFromEvent(e: KeyEventLike): number | null {
  if (!e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return null;
  const m = WORKSPACE_DIGIT_CODE.exec(e.code ?? "") ?? /^([1-9])$/.exec(e.key);
  return m ? Number(m[1]) : null;
}

const KEY_DISPLAY: Record<string, string> = {
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Escape: "Esc",
};

const MAC_MODIFIER_DISPLAY: Record<(typeof MODIFIERS)[number], string> = { Ctrl: "⌃", Shift: "⇧", Alt: "⌥", Meta: "⌘" };

export const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent);

export function chordTokens(chord: string, mac = IS_MAC): string[] {
  const c = parseChord(chord);
  const mods = MODIFIERS.filter((m) => c[m.toLowerCase() as "ctrl" | "shift" | "alt" | "meta"]);
  return [...mods.map((m) => (mac ? MAC_MODIFIER_DISPLAY[m] : m)), KEY_DISPLAY[c.key] ?? c.key];
}

export function formatChord(chord: string, mac = IS_MAC): string {
  return chordTokens(chord, mac).join("+");
}

export function shortcutHint(id: ShortcutId): string {
  return formatChord(getShortcut(id).keys[0]);
}

export function withShortcut(text: string, id: ShortcutId): string {
  return `${text} (${shortcutHint(id)})`;
}

export type ShortcutGroup = { scope: ShortcutScope; title: string; shortcuts: Shortcut[] };

export function shortcutsByScope(): ShortcutGroup[] {
  return SHORTCUT_SCOPES.map(({ scope, title }) => ({
    scope,
    title,
    shortcuts: SHORTCUTS.filter((s) => s.scope === scope).map((s) => getShortcut(s.id)),
  }));
}

/** Search the shortcut reference by label, scope, id or rendered chord. */
export function filterShortcutGroups(groups: ShortcutGroup[], query: string): ShortcutGroup[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return groups;
  return groups
    .map((group) => ({
      ...group,
      shortcuts: group.shortcuts.filter((shortcut) => {
        const haystack = [
          shortcut.label,
          shortcut.id,
          group.title,
          ...shortcut.keys.map((chord) => formatChord(chord)),
          ...shortcut.keys,
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(needle);
      }),
    }))
    .filter((group) => group.shortcuts.length > 0);
}
