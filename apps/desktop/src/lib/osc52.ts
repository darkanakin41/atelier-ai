// Decodes an OSC 52 clipboard-set payload (xterm strips the leading "52;",
// so `data` is "<selection>;<base64>"). Returns null for query requests
// ("?") or malformed payloads, which callers should ignore rather than act on.
export function decodeOsc52(data: string): string | null {
  const semi = data.indexOf(";");
  const payload = semi === -1 ? data : data.slice(semi + 1);
  if (!payload || payload === "?") return null;
  try {
    const bytes = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

const OSC52_PREVIEW_LIMIT = 40;

// Collapses control characters (including newlines) and whitespace runs into a
// single space so a preview of copied text can't spoof extra toast lines or
// fake UI. Kept as a char-code scan to avoid embedding control bytes in source.
function collapseForPreview(text: string): string {
  let out = "";
  let inGap = false;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    const isControlOrSpace = code <= 0x20 || code === 0x7f;
    if (isControlOrSpace) {
      inGap = true;
      continue;
    }
    if (inGap && out.length > 0) out += " ";
    inGap = false;
    out += ch;
  }
  return out;
}

// Builds the clipboard toast message. The preview lets the user recognize a
// hijacked/prompt-injected copy, then truncated with an ellipsis when longer
// than the limit.
export function formatOsc52ToastMessage(text: string): string {
  const collapsed = collapseForPreview(text);
  const preview =
    collapsed.length > OSC52_PREVIEW_LIMIT
      ? `${collapsed.slice(0, OSC52_PREVIEW_LIMIT)}…`
      : collapsed;
  const count = `${text.length} character${text.length === 1 ? "" : "s"}`;
  return `Copied ${count} to clipboard: ${preview}`;
}
