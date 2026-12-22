import { readImage, readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { IMAGE_PASTE_TRIGGER, stripPasteMarkers } from "@/lib/terminalInput";

export type PasteTarget = {
  paste: (text: string) => void;
  input: (data: string) => void;
};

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
