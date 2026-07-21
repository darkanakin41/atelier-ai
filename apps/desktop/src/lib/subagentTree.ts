import type { SessionStatus } from "./sessionStatus";

// Heuristic detection of Claude Code's Task-tool subagent invocations from
// the rendered terminal screen. Claude Code has no hook event with subagent-
// level granularity (its hooks only cover UserPromptSubmit/Stop/Notification —
// see commands::status_integration), so this parses the same rendered-screen
// text classifyScreen.ts already relies on, looking for the tool-call chrome
// Claude Code renders around a Task invocation:
//
//   ⏺ Task(<description>)
//     ⎿ Done (12 tool uses · 4.2k tokens · 45s)
//
// This is a best-effort heuristic, not a protocol: a truncated description
// line, or a future Claude Code UI change, can miss an entry.
// Subagents are grouped by their description text (no stable id is rendered),
// so two different invocations sharing the same description collapse into one
// entry — an accepted limitation given the source data.
export type SubagentStatus = "running" | "done" | "failed";

export type SubagentNode = {
  label: string;
  status: SubagentStatus;
  detail?: string;
};

const SPAWN_RE = /^⏺\s*Task\((.*)\)\s*$/;

export function parseSubagentTree(content: string): SubagentNode[] {
  const lines = content.split("\n");
  const nodes: SubagentNode[] = [];
  const indexByLabel = new Map<string, number>();

  for (let i = 0; i < lines.length; i++) {
    const match = SPAWN_RE.exec(lines[i].trim());
    if (!match) continue;
    const label = match[1].trim();
    if (!label) continue;

    const node = deriveNode(label, lines[i + 1]);
    const existingIndex = indexByLabel.get(label);
    if (existingIndex === undefined) {
      indexByLabel.set(label, nodes.length);
      nodes.push(node);
    } else {
      nodes[existingIndex] = node;
    }
  }

  return nodes;
}

function deriveNode(label: string, nextLine: string | undefined): SubagentNode {
  const next = nextLine?.trim();
  if (!next?.startsWith("⎿")) {
    return { label, status: "running" };
  }
  const detail = next.slice(1).trim();
  const lower = detail.toLowerCase();
  const status: SubagentStatus =
    lower.startsWith("error") || lower.startsWith("failed") ? "failed" : lower.startsWith("done") ? "done" : "running";
  return { label, status, detail: detail || undefined };
}

// A subagent has no "waiting" state of its own — a running subagent renders
// as "waiting" when the parent session is itself blocked (awaiting the
// user's permission/input), reusing the same blocked signal classifyScreen
// already produces for the pane as a whole, rather than inventing a second
// detector for the same condition.
export type SubagentDisplayStatus = "running" | "waiting" | "done" | "failed";

export function subagentDisplayStatus(node: SubagentNode, parentBlocked: boolean): SubagentDisplayStatus {
  if (node.status === "failed") return "failed";
  if (node.status === "done") return "done";
  return parentBlocked ? "waiting" : "running";
}

// Maps the display status onto the existing SessionStatus palette so the UI
// can reuse StatusDot instead of a parallel color system.
export function subagentStatusDot(display: SubagentDisplayStatus): SessionStatus {
  switch (display) {
    case "failed":
      return "exited";
    case "done":
      return "done";
    case "waiting":
      return "blocked";
    case "running":
      return "working";
  }
}

export function subagentTreesEqual(a: SubagentNode[], b: SubagentNode[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((node, i) => {
    const other = b[i];
    return node.label === other.label && node.status === other.status && node.detail === other.detail;
  });
}

export type BufferLine = { text: string; isWrapped: boolean };

// A narrow-pane Task line wraps onto a following terminal row that isn't a
// new logical line — xterm marks that continuation row's isWrapped so it can
// be rejoined onto the previous line before SPAWN_RE ever sees it.
export function joinWrappedLines(lines: BufferLine[]): string {
  const out: string[] = [];
  for (const line of lines) {
    if (line.isWrapped && out.length > 0) {
      out[out.length - 1] += line.text;
    } else {
      out.push(line.text);
    }
  }
  return out.join("\n");
}
