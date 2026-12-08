import type { AgentId, SshHost } from "@/lib/agents";
import type { MachineHost } from "@/lib/machineList";

type MachineDefaults = { agentId: AgentId; workspaceRoot?: string };

type LocalDefaults = { defaultAgentId: AgentId; localWorkspaceRoot?: string };

export function machineDefaults(host: MachineHost, hosts: SshHost[], local: LocalDefaults): MachineDefaults {
  if (!host) return { agentId: local.defaultAgentId, workspaceRoot: local.localWorkspaceRoot };
  const entry = hosts.find((h) => h.alias === host);
  return { agentId: entry?.defaultAgentId ?? local.defaultAgentId, workspaceRoot: entry?.workspaceRoot };
}
