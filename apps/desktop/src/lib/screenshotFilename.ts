function sanitizeFilenameSegment(input: string): string {
  return input
    .replace(/[^a-zA-Z0-9-_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

// Query strings are intentionally dropped from the derived name — they're often noisy
// (cache-busters, tokens) and can carry sensitive values that shouldn't end up in a filename.
export function defaultScreenshotFilename(pageUrl: string, now: Date = new Date()): string {
  const timestamp = now.toISOString().replace(/[:.]/g, "-");
  let base = "";
  if (pageUrl) {
    try {
      const parsed = new URL(pageUrl);
      const path = parsed.pathname === "/" ? "" : parsed.pathname;
      let decodedPath = path;
      try {
        decodedPath = decodeURIComponent(path);
      } catch {
        // Malformed percent-encoding — fall back to the raw (still-encoded) path.
      }
      base = sanitizeFilenameSegment(`${parsed.hostname}${decodedPath}`);
    } catch {
      base = sanitizeFilenameSegment(pageUrl);
    }
  }
  return `${base || "screenshot"}_${timestamp}.png`;
}
