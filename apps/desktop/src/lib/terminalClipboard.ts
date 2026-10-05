import { readImage, readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { IMAGE_PASTE_TRIGGER } from "@/lib/terminalInput";

export type PasteTarget = {
  paste: (text: string) => void;
  input: (data: string) => void;
};

// A pasted end marker would close xterm's bracketed paste early and let the
// rest of the clipboard run as typed input.
const BRACKETED_PASTE_MARKERS = /\x1b\[20[01]~/g;

// Repeated so a marker split around another ("\x1b[20\x1b[201~1~") can't
// reassemble after one pass.
function stripPasteMarkers(text: string): string {
  let prev;
  do {
    prev = text;
    text = text.replace(BRACKETED_PASTE_MARKERS, "");
  } while (text !== prev);
  return text;
}

export function copyText(text: string): void {
  if (text) void writeText(text).catch(() => {});
}

// Text always wins: only an image-only clipboard forwards Ctrl+V (\x16) so
// Claude reads the image itself — WebView2 never exposes clipboard images to
// the DOM paste event. readText/readImage reject when the clipboard holds no
// text/image respectively.
export async function pasteClipboard(target: PasteTarget, { allowImage }: { allowImage: boolean }): Promise<void> {
  const text = stripPasteMarkers(await readText().catch(() => ""));
  if (text) {
    target.paste(text);
    return;
  }
  if (!allowImage) return;
  try {
    await readImage();
    target.input(IMAGE_PASTE_TRIGGER);
  } catch {
    // no image either — nothing to paste
  }
}
