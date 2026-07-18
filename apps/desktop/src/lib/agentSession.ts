import type { Session } from "@/lib/workspaceTypes";

// Whether this pane's first completed turn should flip agentSessionStarted to
// true. Generic/agent-agnostic counterpart to claudeSession.ts's
// shouldMarkClaudeSessionStarted — used for agents whose session resume works
// by discovery (see agents.ts's discoverSessionFlag) rather than a
// pre-assigned id. False once already true, or for non-agent panes.
export function shouldMarkAgentSessionStarted(session: Session): boolean {
  return session.kind === "agent" && !session.agentSessionStarted;
}
