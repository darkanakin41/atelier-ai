import type { CSSProperties } from "react";

export type ColumnKey = "open" | "progress" | "review" | "blocked" | "done";

export const BOARD_COLUMNS: { key: ColumnKey; label: string; color: string; glow: string }[] = [
  { key: "open", label: "Open", color: "var(--sky)", glow: "var(--sky-glow)" },
  { key: "progress", label: "In Progress", color: "var(--primary)", glow: "var(--primary-glow)" },
  { key: "review", label: "In Review", color: "var(--violet)", glow: "var(--violet-glow)" },
  { key: "blocked", label: "Blocked", color: "var(--flame)", glow: "var(--flame-glow)" },
  { key: "done", label: "Done", color: "var(--pulse)", glow: "var(--pulse-glow)" },
];

// Ticket status is a free-text string from whichever provider is connected (GitLab: opened/
// closed/merged; Jira: To Do/In Progress/Blocked/Done, or any custom workflow name). There is
// no shared enum, so bucket into a column by keyword rather than exact match — unrecognized
// statuses fall into "open" so nothing silently disappears from the board.
export function columnForStatus(status: string): ColumnKey {
  const s = status.toLowerCase();
  if (s.includes("block") || s.includes("hold") || s.includes("stall")) return "blocked";
  if (s.includes("review") || s.includes("qa") || s.includes("test")) return "review";
  if (s.includes("done") || s.includes("closed") || s.includes("merged") || s.includes("resolved") || s.includes("complete")) return "done";
  if (s.includes("progress") || s.includes("doing") || s.includes("wip") || s.includes("started")) return "progress";
  return "open";
}

// A status badge tinted by its column color, so the same status always reads as the same
// column color everywhere it appears (board card, drawer) instead of an unrelated hash color.
export function statusPillStyle(status: string): CSSProperties {
  const column = BOARD_COLUMNS.find((c) => c.key === columnForStatus(status))!;
  return { backgroundColor: column.glow, color: column.color };
}
