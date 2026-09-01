import type { BackgroundSource } from "@/lib/sessionStatus";

// Human-readable label per BackgroundSource — shared by the badge (tooltip)
// and any future consumer (a session detail panel, a filter) so the wording
// can't drift between them. "subagent" never actually toggles a
// backgroundActivity source (see sessionStatus.ts) but is still a member of
// the type, so it's included here for exhaustiveness rather than left to
// silently fall through if that ever changes.
const LABELS: Record<BackgroundSource, string> = {
  subagent: "Subagent running",
  shell: "Background shell",
  workflow: "Workflow running",
  monitor: "Monitoring",
  watch: "Watching artifact",
};

export function backgroundSourceLabel(source: BackgroundSource): string {
  return LABELS[source];
}

const SOURCE_ORDER = Object.keys(LABELS) as BackgroundSource[];

// Sorted to a fixed order (rather than detector-arrival order) so two
// sessions with the same active sources always show the same tooltip text.
export function backgroundActivitySummary(sources: BackgroundSource[]): string {
  return SOURCE_ORDER.filter((source) => sources.includes(source))
    .map(backgroundSourceLabel)
    .join(", ");
}
