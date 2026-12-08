import { AGENTS, type AgentId } from "@/lib/agents";
import {
  pinDisablesAutoUpdater,
  syncCommand,
  type AgentVersionRule,
  type SyncAction,
  type SyncPlatform,
} from "@/lib/agentInstall";
import type { MachineAgentRow } from "@/lib/machineAgents";
import { ruleLabel, type MachineProfile } from "@/lib/machineProfiles";

// Who turned Claude Code's auto-updater off in an account, keyed by config
// folder ("" = the default ~/.claude). Atelier only turns back on what it
// turned off.
export type AutoUpdaterOwners = Record<string, "atelier" | "user">;

export type DriftItem =
  | { kind: "missing"; agentId: AgentId; rule: AgentVersionRule; manual: boolean }
  | { kind: "version"; agentId: AgentId; rule: AgentVersionRule; installed: string | null; manual: boolean }
  | { kind: "auto-updater"; disable: boolean; configDirs: string[] }
  | { kind: "extra"; agentId: AgentId; version: string | null };

export type SyncStep =
  | {
      id: string;
      kind: "agent";
      agentId: AgentId;
      action: SyncAction;
      rule: AgentVersionRule;
      title: string;
      command: string;
    }
  | { id: string; kind: "auto-updater"; disable: boolean; configDirs: string[]; title: string; command: string };

export type AgentSyncRequest = { agent: AgentId; action: SyncAction; rule: AgentVersionRule["kind"]; version: string | null };

type DriftInput = {
  profile: MachineProfile | undefined;
  agents: MachineAgentRow[];
  platform: SyncPlatform;
  accountDirs: string[];
  autoUpdater: AutoUpdaterOwners;
};

const AUTO_UPDATER_AGENT: AgentId = "claude";

function agentDrift(
  { agentId, rule }: MachineProfile["agents"][number],
  row: MachineAgentRow | undefined,
  platform: SyncPlatform,
): DriftItem | null {
  const manual = syncCommand(agentId, "install", rule, platform) === null;
  if (!row?.installed) return { kind: "missing", agentId, rule, manual };
  // Latest and Stable have no cheap, reliable "newest version" source, so an
  // installed agent counts as in sync; the Agents tab offers Update instead.
  if (rule.kind !== "pinned" || row.version === rule.version) return null;
  return { kind: "version", agentId, rule, installed: row.version, manual };
}

function autoUpdaterDrift({ profile, accountDirs, autoUpdater }: DriftInput): DriftItem | null {
  const claude = profile?.agents.find((a) => a.agentId === AUTO_UPDATER_AGENT);
  const wantsOff = claude?.rule.kind === "pinned" && pinDisablesAutoUpdater(AUTO_UPDATER_AGENT);
  if (wantsOff) {
    const stillOn = accountDirs.filter((dir) => !autoUpdater[dir]);
    return stillOn.length > 0 ? { kind: "auto-updater", disable: true, configDirs: stillOn } : null;
  }
  const ours = accountDirs.filter((dir) => autoUpdater[dir] === "atelier");
  return ours.length > 0 ? { kind: "auto-updater", disable: false, configDirs: ours } : null;
}

export function computeDrift(input: DriftInput): DriftItem[] {
  const { profile, agents, platform } = input;
  if (!profile) return [];
  const own = profile.agents
    .map((entry) => agentDrift(entry, agents.find((r) => r.id === entry.agentId), platform))
    .filter((item) => item !== null);
  const autoUpdater = autoUpdaterDrift(input);
  const extras: DriftItem[] = agents
    .filter((row) => row.installed && !profile.agents.some((a) => a.agentId === row.id))
    .map((row) => ({ kind: "extra", agentId: row.id, version: row.version }));
  return [...own, ...(autoUpdater ? [autoUpdater] : []), ...extras];
}

export function isFixable(item: DriftItem): boolean {
  if (item.kind === "extra") return false;
  if (item.kind === "auto-updater") return true;
  return !item.manual;
}

function accounts(count: number): string {
  return `${count} account${count === 1 ? "" : "s"}`;
}

function agentStep(
  agentId: AgentId,
  action: SyncAction,
  rule: AgentVersionRule,
  platform: SyncPlatform,
  title: string,
): SyncStep | null {
  const command = syncCommand(agentId, action, rule, platform);
  return command === null ? null : { id: `agent:${agentId}`, kind: "agent", agentId, action, rule, title, command };
}

function itemStep(item: DriftItem, platform: SyncPlatform): SyncStep | null {
  if (!isFixable(item)) return null;
  if (item.kind === "auto-updater") {
    return {
      id: "auto-updater",
      kind: "auto-updater",
      disable: item.disable,
      configDirs: item.configDirs,
      title: item.disable ? "Turn off Claude Code auto-update" : "Turn Claude Code auto-update back on",
      command: item.disable
        ? `Set env.DISABLE_AUTOUPDATER=1 in settings.json of ${accounts(item.configDirs.length)}`
        : `Remove the env.DISABLE_AUTOUPDATER Atelier set in settings.json of ${accounts(item.configDirs.length)}`,
    };
  }
  if (item.kind === "extra") return null;
  const label = AGENTS[item.agentId].label;
  if (item.kind === "missing") {
    return agentStep(item.agentId, "install", item.rule, platform, `Install ${label} (${ruleLabel(item.rule)})`);
  }
  const target = item.rule.kind === "pinned" ? item.rule.version : ruleLabel(item.rule);
  const title = item.installed ? `Update ${label} ${item.installed} → ${target}` : `Install ${label} ${target}`;
  return agentStep(item.agentId, "install", item.rule, platform, title);
}

// Agents come before settings: turning the auto-updater off only matters once
// the pinned version is in place.
export function driftSteps(items: DriftItem[], platform: SyncPlatform): SyncStep[] {
  const steps = items.map((item) => itemStep(item, platform)).filter((s) => s !== null);
  return [...steps.filter((s) => s.kind === "agent"), ...steps.filter((s) => s.kind !== "agent")];
}

export function updateStep(agentId: AgentId, rule: AgentVersionRule, platform: SyncPlatform): SyncStep | null {
  return agentStep(agentId, "update", rule, platform, `Update ${AGENTS[agentId].label} (${ruleLabel(rule)})`);
}

export function stepRequest(step: Extract<SyncStep, { kind: "agent" }>): AgentSyncRequest {
  return {
    agent: step.agentId,
    action: step.action,
    rule: step.rule.kind,
    version: step.rule.kind === "pinned" ? step.rule.version : null,
  };
}

export function driftRowText(item: DriftItem): { section: string; title: string; detail: string; status: string } {
  switch (item.kind) {
    case "missing":
      return {
        section: "Agent",
        title: AGENTS[item.agentId].label,
        detail: `Not installed · profile wants ${ruleLabel(item.rule)}`,
        status: "Missing",
      };
    case "version": {
      const target = item.rule.kind === "pinned" ? item.rule.version : ruleLabel(item.rule);
      return {
        section: "Agent",
        title: AGENTS[item.agentId].label,
        detail: `${item.installed ?? "Unknown version"} → ${target}`,
        status: "Update",
      };
    }
    case "extra":
      return {
        section: "Agent",
        title: AGENTS[item.agentId].label,
        detail: `Installed${item.version ? ` ${item.version}` : ""} · not in profile`,
        status: "Not in profile",
      };
    case "auto-updater":
      return item.disable
        ? {
            section: "Setting",
            title: "Claude Code auto-update",
            detail: `On in ${accounts(item.configDirs.length)} · a pinned version needs it off`,
            status: "Auto-update on",
          }
        : {
            section: "Setting",
            title: "Claude Code auto-update",
            detail: `Off in ${accounts(item.configDirs.length)} by Atelier · the profile no longer pins Claude Code`,
            status: "Auto-update off",
          };
  }
}
