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
// Enter keypress, and a real filename or skill name never contains them.
export function stripControlChars(text: string): string {
  return text.replace(/[\x00-\x1f\x7f]/g, "");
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
  return e.key === "Enter" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
}

export function isPasteShortcut(e: KeyboardEvent): boolean {
  return e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && (e.key === "v" || e.key === "V");
}

function isCtrlShiftLetter(e: KeyboardEvent, letter: string): boolean {
  return e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === letter;
}

export function isCopySelectionShortcut(e: KeyboardEvent): boolean {
  return isCtrlShiftLetter(e, "c");
}

export function isTextPasteShortcut(e: KeyboardEvent): boolean {
  return isCtrlShiftLetter(e, "v");
}

export type FontZoomAction = "in" | "out" | "reset";

// Shift is allowed so Ctrl+Shift+= ("+") zooms in too, and so layouts that
// need Shift to reach a digit (e.g. AZERTY's "0") still match.
export function fontZoomAction(e: KeyboardEvent): FontZoomAction | null {
  if (!e.ctrlKey || e.altKey || e.metaKey) return null;
  if (e.key === "=" || e.key === "+" || e.code === "NumpadAdd") return "in";
  if (e.key === "-" || e.code === "NumpadSubtract") return "out";
  if (e.key === "0" || e.code === "Numpad0") return "reset";
  return null;
}

export const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent);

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
// no longer matches the original terminal). Returns true when consumed.
export function consumeAppShortcut(
  e: KeyboardEvent,
  onShortcut: ((e: KeyboardEvent) => boolean) | undefined,
): boolean {
  if ((e.ctrlKey || e.altKey || e.metaKey) && onShortcut?.(e)) {
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  return false;
}
