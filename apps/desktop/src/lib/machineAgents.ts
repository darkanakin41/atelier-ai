import { invoke } from "@tauri-apps/api/core";
import { AGENTS, agentBinaryName, type AgentId } from "@/lib/agents";
import type { MachineHost } from "@/lib/machineList";

type DetectedAgent = { binary: string; path: string | null; version: string | null };

export type MachineAgents = { os: string | null; arch: string | null; agents: DetectedAgent[] };

export type MachineAgentRow = {
  id: AgentId;
  label: string;
  binary: string;
  path: string | null;
  version: string | null;
  installed: boolean;
};

const AGENT_IDS = Object.keys(AGENTS) as AgentId[];

export function detectMachineAgents(host: MachineHost): Promise<MachineAgents> {
  return invoke<MachineAgents>("detect_machine_agents", {
    host: host ?? null,
    binaries: AGENT_IDS.map(agentBinaryName),
  });
}

export function machineAgentRows(report: MachineAgents): MachineAgentRow[] {
  return AGENT_IDS.map((id) => {
    const binary = agentBinaryName(id);
    const found = report.agents.find((a) => a.binary === binary);
    return {
      id,
      label: AGENTS[id].label,
      binary,
      path: found?.path ?? null,
      version: found?.version ?? null,
      installed: !!found?.path,
    };
  });
}

export function installedAgentsSummary(rows: MachineAgentRow[]): { value: string; detail?: string } {
  const installed = rows.filter((row) => row.installed);
  if (installed.length === 0) return { value: "None found" };
  return {
    value: installed[0].label,
    detail: installed.map((row) => (row.version ? `${row.label} ${row.version}` : row.label)).join(" · "),
  };
}
