const LOCAL_URL = /^(https?:\/\/)(?:localhost|127\.0\.0\.1):(\d+)(\/.*)?$/i;

/** The port from a `http(s)://localhost:PORT` / `127.0.0.1:PORT` URL, or null if it isn't one. */
export function extractPreviewPort(url: string): number | null {
  const match = LOCAL_URL.exec(url.trim());
  return match ? Number(match[2]) : null;
}

/**
 * Rewrite a `localhost`/`127.0.0.1` URL to point at `localPort` on `127.0.0.1`,
 * preserving scheme and path. Returns null if `url` isn't a local dev-server URL.
 */
export function rewritePreviewUrl(url: string, localPort: number): string | null {
  const match = LOCAL_URL.exec(url.trim());
  if (!match) return null;
  const [, scheme, , rest] = match;
  return `${scheme}127.0.0.1:${localPort}${rest ?? ""}`;
}
