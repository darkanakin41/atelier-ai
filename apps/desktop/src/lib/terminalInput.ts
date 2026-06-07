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
