import { isReservedForShell, isWorkspaceDigitKey, matchesShortcut } from "@/lib/shortcuts";

// Soft newline (insert a line break without submitting). Matches the binding
// Claude Code's `/terminal-setup` installs for terminals that don't negotiate
// the kitty keyboard protocol (e.g. Alacritty): Shift+Enter -> ESC + CR.
export const SOFT_NEWLINE = "\x1b\r";

// Ctrl+V control byte. Claude Code listens for this and reads the OS clipboard
// itself (Win32 GetClipboardData / PowerShell Get-Clipboard) to attach an image.
export const IMAGE_PASTE_TRIGGER = "\x16";

// Custom MIME type marking a native drag as "a file path from FileExplorer".
// Distinct from text/plain so a SessionPane's drop handler only reacts to
// this specific drag source, not any other text/URL dragged in from outside.
export const FILE_DRAG_MIME = "application/x-atelier-file-path";

// Strips C0/C1 control characters (including DEL) from text about to be
// written into a live PTY — a newline would auto-submit as a command with no
// Enter keypress, and a real filename never contains them.
export function stripControlChars(text: string): string {
  return text.replace(/[\x00-\x1f\x7f-\x9f]/g, "");
}

// A pasted end marker would close xterm's bracketed paste early and let the
// rest of the clipboard run as typed input.
const BRACKETED_PASTE_MARKERS = /\x1b\[20[01]~/g;

// Repeated so a marker split around another ("\x1b[20\x1b[201~1~") can't
// reassemble after one pass.
export function stripPasteMarkers(text: string): string {
  let prev;
  do {
    prev = text;
    text = text.replace(BRACKETED_PASTE_MARKERS, "");
  } while (text !== prev);
  return text;
}

function printableLines(text: string): string[] {
  return stripPasteMarkers(text)
    .replace(/\t/g, " ")
    .split(/\r\n?|\n/)
    .map(stripControlChars);
}

// CR between lines is what a real terminal paste sends.
export function toBracketedPaste(text: string): string {
  return `\x1b[200~${printableLines(text).join("\r")}\x1b[201~`;
}

export function toSingleLine(text: string): string {
  return printableLines(text)
    .filter((line) => line.trim())
    .join(" ");
}

// Dropped file paths are inserted live into a PTY (SessionPane) and can be
// attacker-controlled filenames. Single-quote wrapping (with POSIX '\'' escaping)
// makes $(...), backticks, \, spaces and globs inert; control chars are stripped
// first via `stripControlChars`.
export function quotePathForShell(path: string): string {
  const sanitized = stripControlChars(path);
  return `'${sanitized.replace(/'/g, "'\\''")}'`;
}

export function extractDroppedFilePath(dataTransfer: Pick<DataTransfer, "types" | "getData">): string | null {
  if (!dataTransfer.types.includes(FILE_DRAG_MIME)) return null;
  const path = dataTransfer.getData(FILE_DRAG_MIME);
  return path || null;
}

export function isSoftNewline(e: KeyboardEvent): boolean {
  return matchesShortcut("soft-newline", e);
}

export function isPasteShortcut(e: KeyboardEvent): boolean {
  return matchesShortcut("paste", e);
}

export function isCopySelectionShortcut(e: KeyboardEvent): boolean {
  return matchesShortcut("copy-selection", e);
}

export function isTextPasteShortcut(e: KeyboardEvent): boolean {
  return matchesShortcut("paste-text", e);
}

export type FontZoomAction = "in" | "out" | "reset";

// Physical keys win over e.key: digit row 1…9 is workspace switching even
// where it types "-" (AZERTY), and Digit0 always resets (AZERTY types "à").
export function fontZoomAction(e: KeyboardEvent): FontZoomAction | null {
  if (!e.ctrlKey || e.altKey || e.metaKey || isWorkspaceDigitKey(e)) return null;
  if (matchesShortcut("zoom-in", e) || e.code === "NumpadAdd") return "in";
  if (matchesShortcut("zoom-out", e) || e.code === "NumpadSubtract") return "out";
  if (matchesShortcut("zoom-reset", e) || e.code === "Numpad0" || e.code === "Digit0") return "reset";
  return null;
}

export function isLinkActivation(e: Pick<MouseEvent, "ctrlKey" | "metaKey">, isMac: boolean): boolean {
  return isMac ? e.metaKey : e.ctrlKey;
}

export function linkOpenHint(isMac: boolean): string {
  return `${isMac ? "Cmd" : "Ctrl"}+click to open`;
}

// A modifier keystroke (Ctrl/Alt/Meta) inside the terminal may be an app-level
// shortcut. If `onShortcut` handles it, consume the event — preventDefault +
// stopPropagation — so it cannot ALSO bubble to the window keydown listener,
// which would otherwise run the shortcut a second time once the handler has
// moved focus to a newly-created pane (the window guard checks activeElement and
// no longer matches the original terminal). Chords reserved for the shell
// (Ctrl+K/P/F) are never offered to onShortcut. Returns true when consumed.
export function consumeAppShortcut(
  e: KeyboardEvent,
  onShortcut: ((e: KeyboardEvent) => boolean) | undefined,
): boolean {
  if ((e.ctrlKey || e.altKey || e.metaKey) && !isReservedForShell(e) && onShortcut?.(e)) {
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  return false;
}
