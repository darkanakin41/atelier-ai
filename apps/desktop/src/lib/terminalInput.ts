// Soft newline (insert a line break without submitting). Matches the binding
// Claude Code's `/terminal-setup` installs for terminals that don't negotiate
// the kitty keyboard protocol (e.g. Alacritty): Shift+Enter -> ESC + CR.
export const SOFT_NEWLINE = "\x1b\r";

// Ctrl+V control byte. Claude Code listens for this and reads the OS clipboard
// itself (Win32 GetClipboardData / PowerShell Get-Clipboard) to attach an image.
export const IMAGE_PASTE_TRIGGER = "\x16";

export function isSoftNewline(e: KeyboardEvent): boolean {
  return e.key === "Enter" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
}

export function isPasteShortcut(e: KeyboardEvent): boolean {
  return e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && (e.key === "v" || e.key === "V");
}
