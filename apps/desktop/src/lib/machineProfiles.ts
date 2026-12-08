import { AGENTS, agentLabel, type AgentId } from "@/lib/agents";
import { isValidVersion, versionRulesFor, type AgentVersionRule } from "@/lib/agentInstall";
import type { ConnectorDefinition, ProfileConnector } from "@/lib/connectors";

type ProfileAgent = { agentId: AgentId; rule: AgentVersionRule };

// The desired state of a machine. Each section is a list that defaults to
// empty when a saved profile predates it, so a new section (connectors, #7)
// needs no migration: add the field here and a default in normalizeProfile.
export type MachineProfile = {
  id: string;
  name: string;
  description: string;
  agents: ProfileAgent[];
  connectors: ProfileConnector[];
};

const AGENT_IDS = Object.keys(AGENTS) as AgentId[];

const RULE_LABELS = { latest: "Latest", stable: "Stable", pinned: "Pinned" } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeRule(agentId: AgentId, raw: unknown): AgentVersionRule | null {
  if (!isRecord(raw)) return null;
  const kind = raw.kind;
  if (kind !== "latest" && kind !== "stable" && kind !== "pinned") return null;
  if (!versionRulesFor(agentId).includes(kind)) return null;
  if (kind !== "pinned") return { kind };
  return typeof raw.version === "string" ? { kind, version: raw.version } : null;
}

function normalizeAgent(raw: unknown): ProfileAgent | null {
  if (!isRecord(raw) || !AGENT_IDS.includes(raw.agentId as AgentId)) return null;
  const agentId = raw.agentId as AgentId;
  const rule = normalizeRule(agentId, raw.rule);
  return rule ? { agentId, rule } : null;
}

function normalizeProfileConnector(raw: unknown): ProfileConnector | null {
  return isRecord(raw) && typeof raw.name === "string" ? { name: raw.name } : null;
}

function normalizeProfile(raw: unknown): MachineProfile | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.name !== "string") return null;
  return {
    id: raw.id,
    name: raw.name,
    description: typeof raw.description === "string" ? raw.description : "",
    agents: Array.isArray(raw.agents) ? raw.agents.map(normalizeAgent).filter((a) => a !== null) : [],
    connectors: Array.isArray(raw.connectors) ? raw.connectors.map(normalizeProfileConnector).filter((c) => c !== null) : [],
  };
}

export function normalizeProfiles(raw: unknown): MachineProfile[] {
  return Array.isArray(raw) ? raw.map(normalizeProfile).filter((p) => p !== null) : [];
}

export function ruleLabel(rule: AgentVersionRule): string {
  return rule.kind === "pinned" ? `Pinned · ${rule.version}` : RULE_LABELS[rule.kind];
}

function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function profileSummary(profile: MachineProfile): string {
  const agents = profile.agents.length === 0 ? "No agents" : counted(profile.agents.length, "agent");
  return profile.connectors.length === 0 ? agents : `${agents} · ${counted(profile.connectors.length, "connector")}`;
}

export function profileDraftError(
  draft: MachineProfile,
  others: MachineProfile[],
  catalog: ConnectorDefinition[],
): string | null {
  const name = draft.name.trim();
  if (!name) return "Give the profile a name";
  if (others.some((p) => p.id !== draft.id && p.name.trim().toLowerCase() === name.toLowerCase())) {
    return `Another profile is already called ${name}`;
  }
  const badPin = draft.agents.find((a) => a.rule.kind === "pinned" && !isValidVersion(a.rule.version.trim()));
  if (badPin) return `Pin ${agentLabel(badPin.agentId)} to a version such as 2.1.40`;
  const gone = draft.connectors.find((c) => !catalog.some((d) => d.name === c.name));
  if (gone) return `${gone.name} is no longer in the connector catalog; remove it`;
  return null;
}

function sameRule(a: AgentVersionRule, b: AgentVersionRule): boolean {
  return a.kind === b.kind && (a.kind !== "pinned" || (b.kind === "pinned" && a.version === b.version));
}

// `agents` and `connectors` list the draft's rows that are new or changed; a
// removed one counts as a change but has no row to mark.
export function profileChanges(
  saved: MachineProfile,
  draft: MachineProfile,
): { count: number; agents: AgentId[]; connectors: string[] } {
  const agents = draft.agents
    .filter((a) => {
      const before = saved.agents.find((s) => s.agentId === a.agentId);
      return !before || !sameRule(before.rule, a.rule);
    })
    .map((a) => a.agentId);
  const removed = saved.agents.filter((s) => !draft.agents.some((a) => a.agentId === s.agentId)).length;
  const connectors = draft.connectors.filter((c) => !saved.connectors.some((s) => s.name === c.name)).map((c) => c.name);
  const removedConnectors = saved.connectors.filter((s) => !draft.connectors.some((c) => c.name === s.name)).length;
  const fields = [saved.name !== draft.name, saved.description !== draft.description].filter(Boolean).length;
  return { count: fields + agents.length + removed + connectors.length + removedConnectors, agents, connectors };
}

export function joinNames(names: string[]): string {
  const last = names[names.length - 1];
  return names.length === 1 ? last : `${names.slice(0, -1).join(", ")} and ${last}`;
}

export function profileUsage(machineNames: string[]): string {
  return machineNames.length === 0 ? "Not used by any machine" : `Used by ${joinNames(machineNames)}`;
}

export function newProfileName(profiles: MachineProfile[]): string {
  const taken = new Set(profiles.map((p) => p.name));
  for (let n = 1; ; n++) {
    const name = n === 1 ? "New profile" : `New profile ${n}`;
    if (!taken.has(name)) return name;
  }
}

export function agentsNotInProfile(profile: MachineProfile): AgentId[] {
  return AGENT_IDS.filter((id) => !profile.agents.some((a) => a.agentId === id));
}

export function connectorsNotInProfile(profile: MachineProfile, catalog: ConnectorDefinition[]): ConnectorDefinition[] {
  return catalog.filter((c) => !profile.connectors.some((p) => p.name === c.name));
}
