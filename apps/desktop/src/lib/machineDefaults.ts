import type { AgentId, SshHost } from "@/lib/agents";

export type MachineDefaults = { agentId: AgentId; workspaceRoot?: string };

type LocalDefaults = { defaultAgentId: AgentId; localWorkspaceRoot?: string };

// undefined host = this machine. A host without its own default agent uses the global one.
export function machineDefaults(host: string | undefined, hosts: SshHost[], local: LocalDefaults): MachineDefaults {
  if (!host) return { agentId: local.defaultAgentId, workspaceRoot: local.localWorkspaceRoot };
  const entry = hosts.find((h) => h.alias === host);
  return { agentId: entry?.defaultAgentId ?? local.defaultAgentId, workspaceRoot: entry?.workspaceRoot };
}
