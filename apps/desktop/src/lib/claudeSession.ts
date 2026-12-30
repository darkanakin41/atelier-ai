import type { Session } from "@/lib/workspaceTypes";
import type { ClaudeSessionArg } from "@/lib/agents";

// The argument buildCommand needs to launch (or resume) this pane's Claude
// Code process. Only agent-kind sessions ever have a claudeSessionId.
export function resolveClaudeSessionArg(session: Session): ClaudeSessionArg | undefined {
  // The conversation of such a pane has an id that Atelier did not choose.
  if (session.agentSessionStarted) return undefined;
  if (session.kind !== "agent" || !session.claudeSessionId) return undefined;
  return { id: session.claudeSessionId, resume: !!session.claudeSessionStarted };
}

// Whether this pane's first user submission should flip claudeSessionStarted
// to true. False once it's already true (nothing left to mark) or for
// non-agent panes (no Claude session concept applies).
export function shouldMarkClaudeSessionStarted(session: Session): boolean {
  return session.kind === "agent" && !!session.claudeSessionId && !session.claudeSessionStarted;
}
