import { invoke } from "@tauri-apps/api/core";

// Anchored on the phrasing dev-server frameworks use once they're actually
// ready to serve (Vite/CRA "Local:", Next.js "ready in"/"started server",
// Express-style "Listening on") — a bare localhost:PORT elsewhere in the
// output (a quoted URL, a curl trace, a Node inspector) never matches.
const READY_MARKER = /local:|ready in|listening on|started server/i;
const URL_PATTERN = /https?:\/\/(localhost|127\.0\.0\.1):\d+/g;

// Only a URL on a line that itself carries the ready marker counts — a
// marker line elsewhere in the same chunk must not legitimize an unrelated
// URL later in the haystack (a curl trace, a stale line from a prior chunk).
// Preferring the last match then picks up a dev server restarting on a new
// port (a fresh "Local:" line superseding the old one).
export function detectDevServer(text: string): string | null {
  let last: string | null = null;
  for (const line of text.split("\n")) {
    if (!READY_MARKER.test(line)) continue;
    const matches = line.match(URL_PATTERN);
    if (matches && matches.length > 0) last = matches[matches.length - 1];
  }
  return last;
}

// A ready-marker line can quote a URL for a server that never actually
// bound (or bound elsewhere) — confirm the port is really listening before
// promoting a detected match to a preview target.
export async function confirmPortListening(url: string): Promise<boolean> {
  try {
    const port = Number(new URL(url).port);
    if (!port) return false;
    return await invoke<boolean>("is_port_listening", { port });
  } catch {
    return false;
  }
}

const TAIL_LENGTH = 200;
const PROBE_THROTTLE_MS = 1000;

// Owns the rolling-tail scrape → detect → confirm-listening → promote
// sequence for one PTY session, so the hot per-chunk callback that feeds it
// is a single call. Throttling re-probes of the *same* URL (rather than a
// one-shot latch) bounds a server whose port never comes up, while still
// retrying it periodically instead of giving up on it for the rest of the
// session; it doubles as the "latest wins" guard against an in-flight probe
// for an old URL resolving after a newer detection superseded it.
export function createDevServerTracker(onListening: (url: string) => void, isDisposed: () => boolean) {
  let tail = "";
  let lastDetectedUrl: string | undefined;
  let lastProbedAt = 0;

  return function feed(chunk: string): void {
    const haystack = tail + chunk;
    const detected = detectDevServer(haystack);
    if (detected && (detected !== lastDetectedUrl || Date.now() - lastProbedAt >= PROBE_THROTTLE_MS)) {
      lastDetectedUrl = detected;
      lastProbedAt = Date.now();
      void confirmPortListening(detected).then((listening) => {
        if (listening && !isDisposed() && lastDetectedUrl === detected) onListening(detected);
      });
    }
    tail = haystack.length > TAIL_LENGTH ? haystack.slice(-TAIL_LENGTH) : haystack;
  };
}
