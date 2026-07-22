// Derives a stable, purely computed visual identity (accent color + label) for
// a pane from data Atelier already has — a linked ticket key (Board Spaces) or
// the OSC-derived live cwd's folder name. Never user-configurable: same inputs
// always produce the same output, so panes stay visually distinguishable
// without a manual color picker.

export type PaneIdentity = { label: string; color: string };

// Kept out of the primary/pulse/sky/destructive hue ranges used by StatusDot's
// status ring and the "done"/"blocked" conventions (see index.css: primary/
// destructive ~17°, pulse ~148°, sky is blue-cyan) so the accent never reads
// as a status signal.
const ACCENT_PALETTE: readonly string[] = [
  "oklch(0.70 0.15 45)",
  "oklch(0.75 0.15 95)",
  "oklch(0.68 0.18 280)",
  "oklch(0.68 0.20 320)",
  "oklch(0.65 0.18 255)",
];

function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i++) hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  return hash;
}

export function shortRepoName(cwd: string): string {
  const trimmed = cwd.replace(/[\\/]+$/, "");
  const segments = trimmed.split(/[\\/]/);
  return segments[segments.length - 1] || cwd;
}

export function derivePaneIdentity(
  linkedTicketKey: string | undefined,
  liveCwd: string | undefined,
): PaneIdentity | null {
  const label = linkedTicketKey || (liveCwd ? shortRepoName(liveCwd) : undefined);
  if (!label) return null;
  return { label, color: ACCENT_PALETTE[hashString(label) % ACCENT_PALETTE.length] };
}
