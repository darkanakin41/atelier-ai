import type { AgentId } from "@/lib/agents";
import type { Session } from "@/lib/workspaceTypes";

export function sessionAgentId(session: Pick<Session, "agentId">, workspaceAgentId: AgentId): AgentId {
  return session.agentId ?? workspaceAgentId;
}
