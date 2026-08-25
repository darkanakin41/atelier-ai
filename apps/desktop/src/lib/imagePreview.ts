import { getFileExtension } from "@/lib/fileExtension";

// SVG is deliberately excluded: it's valid UTF-8, so it already renders as syntax-highlighted
// source through the text-read path — routing it here would drop search/copy for no benefit.
const IMAGE_MIME_TYPES = new Map<string, string>([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["bmp", "image/bmp"],
  ["ico", "image/x-icon"],
  ["avif", "image/avif"],
]);

export function imageMimeType(filename: string): string | null {
  const ext = getFileExtension(filename);
  return ext ? (IMAGE_MIME_TYPES.get(ext) ?? null) : null;
}
