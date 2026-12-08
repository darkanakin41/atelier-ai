import { agentLabel, type AgentId } from "@/lib/agents";
import {
  agentDocsUrl,
  pinDisablesAutoUpdater,
  syncCommand,
  type AgentVersionRule,
  type SyncAction,
  type SyncPlatform,
} from "@/lib/agentInstall";
import {
  connectorDiffers,
  connectorInstallPlan,
  connectorTarget,
  hasMaskedCredential,
  secretNames,
  type AccountConnectors,
  type ConnectorDefinition,
  type InstalledConnector,
} from "@/lib/connectors";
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
  | { kind: "extra"; agentId: AgentId; version: string | null }
  | {
      kind: "connector";
      state: "missing" | "differs";
      connector: ConnectorDefinition;
      accounts: ConnectorAccountTarget[];
      fields: string[];
      claudeVersion: string | null;
      claudePin?: string;
      blocked: string | null;
    }
  | { kind: "connector-sign-in"; name: string; transport: string; configDirs: string[] }
  | { kind: "connector-extra"; installed: InstalledConnector; configDirs: string[]; inCatalog: boolean };

// replace: the account has another entry under the connector's name.
export type ConnectorAccountTarget = { configDir: string; replace: boolean };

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
  | { id: string; kind: "auto-updater"; disable: boolean; configDirs: string[]; title: string; command: string }
  | {
      id: string;
      kind: "connector";
      connector: ConnectorDefinition;
      accounts: ConnectorAccountTarget[];
      claudeVersion: string | null;
      // The version a pin step of the same sync must install first: the plan
      // relies on it.
      claudePin?: string;
      title: string;
      command: string;
    };

export type AgentSyncRequest = { agent: AgentId; action: SyncAction; rule: AgentVersionRule["kind"]; version: string | null };

export type ConnectorSyncRequest = {
  connector: ConnectorDefinition;
  accounts: ConnectorAccountTarget[];
  claudeVersion: string | null;
};

type DriftInput = {
  profile: MachineProfile | undefined;
  agents: MachineAgentRow[];
  platform: SyncPlatform;
  accountDirs: string[];
  autoUpdater: AutoUpdaterOwners;
  catalog: ConnectorDefinition[];
  // undefined: the connectors were not read (yet).
  connectors?: AccountConnectors[];
};

// pin: the pinned version the sync installs before the connector steps.
type ClaudeState = { version: string | null; blocked: string | null; pin?: string };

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

// The version the connector steps will find: the sync runs the agents first,
// so a pin is already in place. A version of null means unknown, or a
// Claude Code the same sync installs as Latest or Stable, so a new one.
function claudeState(profile: MachineProfile, agents: MachineAgentRow[]): ClaudeState {
  const wanted = profile.agents.find((a) => a.agentId === AUTO_UPDATER_AGENT);
  const row = agents.find((r) => r.id === AUTO_UPDATER_AGENT);
  if (wanted?.rule.kind === "pinned") {
    const { version } = wanted.rule;
    return row?.installed && row.version === version ? { version, blocked: null } : { version, blocked: null, pin: version };
  }
  if (row?.installed) return { version: row.version, blocked: null };
  if (wanted) return { version: null, blocked: null };
  return { version: null, blocked: "Install Claude Code on this machine first" };
}

// An older Claude Code puts a replaced entry back with `claude mcp add`, as
// commands/connectors.rs restore_for does: that takes env and header values as
// arguments, needs a stdio command or a remote URL, and would get the masked
// credentials of the command, args and URL (hasMaskedCredential spots them) instead of
// the real ones. Sync refuses such a replace.
function legacyRestoreProblem(found: InstalledConnector): string | null {
  if (found.envKeys.length + found.headerKeys.length > 0) return "has env or header values";
  if (hasMaskedCredential(found)) return "has a credential in its command, arguments or URL";
  const rebuildable =
    found.transport === "stdio" ? found.command !== null : ["http", "sse"].includes(found.transport) && found.url !== null;
  return rebuildable ? null : "is of a kind Atelier doesn't manage";
}

function planBlock(def: ConnectorDefinition, claudeVersion: string | null, replaced: InstalledConnector[]): string | null {
  const plan = connectorInstallPlan(def, claudeVersion);
  if (plan.kind === "blocked") return plan.reason;
  if (plan.kind !== "legacy") return null;
  const problem = replaced.map(legacyRestoreProblem).find((p) => p !== null);
  return problem
    ? `The ${def.name} entry there now ${problem}, which Claude Code ${claudeVersion} couldn't put back should the update fail. Update Claude Code, then sync again.`
    : null;
}

function connectorDrift(def: ConnectorDefinition, accounts: AccountConnectors[], claude: ClaudeState): DriftItem | null {
  const targets: ConnectorAccountTarget[] = [];
  const fields = new Set<string>();
  const replaced: InstalledConnector[] = [];
  for (const account of accounts) {
    const found = account.servers.find((s) => s.name === def.name);
    const differs = found ? connectorDiffers(def, found) : [];
    differs.forEach((f) => fields.add(f));
    if (!found || differs.length > 0) targets.push({ configDir: account.configDir, replace: !!found });
    if (found && differs.length > 0) replaced.push(found);
  }
  if (targets.length > 0) {
    return {
      kind: "connector",
      state: targets.some((t) => t.replace) ? "differs" : "missing",
      connector: def,
      accounts: targets,
      fields: [...fields],
      claudeVersion: claude.version,
      ...(claude.pin === undefined ? {} : { claudePin: claude.pin }),
      blocked: claude.blocked ?? planBlock(def, claude.version, replaced),
    };
  }
  if (def.auth !== "oauth") return null;
  // null: the sign-ins can't be read, so this account is not reported.
  const signedOut = accounts.filter((a) => a.servers.find((s) => s.name === def.name)?.signedIn === false);
  if (signedOut.length === 0) return null;
  return { kind: "connector-sign-in", name: def.name, transport: def.transport, configDirs: signedOut.map((a) => a.configDir) };
}

function connectorExtras(profile: MachineProfile, accounts: AccountConnectors[], catalog: ConnectorDefinition[]): DriftItem[] {
  const extras = new Map<string, { installed: InstalledConnector; configDirs: string[] }>();
  for (const account of accounts) {
    for (const found of account.servers) {
      if (profile.connectors.some((c) => c.name === found.name)) continue;
      const entry = extras.get(found.name) ?? { installed: found, configDirs: [] };
      entry.configDirs.push(account.configDir);
      extras.set(found.name, entry);
    }
  }
  return [...extras.values()].map((e) => ({
    kind: "connector-extra",
    ...e,
    inCatalog: catalog.some((c) => c.name === e.installed.name),
  }));
}

export function computeDrift(input: DriftInput): DriftItem[] {
  const { profile, agents, platform, catalog } = input;
  if (!profile) return [];
  const own = profile.agents
    .map((entry) => agentDrift(entry, agents.find((r) => r.id === entry.agentId), platform))
    .filter((item) => item !== null);
  // An account whose config can't be read is shown as an error, not as drift.
  const accounts = input.connectors?.filter((a) => a.error === null) ?? [];
  const claude = claudeState(profile, agents);
  const ownConnectors = input.connectors
    ? profile.connectors
        .map((entry) => catalog.find((c) => c.name === entry.name))
        .filter((def) => def !== undefined)
        .map((def) => connectorDrift(def, accounts, claude))
        .filter((item) => item !== null)
    : [];
  const autoUpdater = autoUpdaterDrift(input);
  const extras: DriftItem[] = agents
    .filter((row) => row.installed && !profile.agents.some((a) => a.agentId === row.id))
    .map((row) => ({ kind: "extra", agentId: row.id, version: row.version }));
  return [
    ...own,
    ...ownConnectors,
    ...(autoUpdater ? [autoUpdater] : []),
    ...extras,
    ...connectorExtras(profile, accounts, catalog),
  ];
}

export function isFixable(item: DriftItem): boolean {
  switch (item.kind) {
    case "extra":
    case "connector-extra":
    case "connector-sign-in":
      return false;
    case "auto-updater":
      return true;
    case "connector":
      return item.blocked === null;
    default:
      return !item.manual;
  }
}

export function driftItemKey(item: DriftItem): string {
  switch (item.kind) {
    case "auto-updater":
      return item.kind;
    case "connector":
      return `connector:${item.connector.name}`;
    case "connector-sign-in":
      return `sign-in:${item.name}`;
    case "connector-extra":
      return `connector-extra:${item.installed.name}`;
    default:
      return `${item.kind}:${item.agentId}`;
  }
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

function connectorStep(item: Extract<DriftItem, { kind: "connector" }>): SyncStep | null {
  const plan = connectorInstallPlan(item.connector, item.claudeVersion);
  if (plan.kind === "blocked") return null;
  const { name } = item.connector;
  const replace = item.accounts.some((a) => a.replace);
  const where = item.accounts.length > 1 ? ` in ${accounts(item.accounts.length)}` : "";
  return {
    id: `connector:${name}`,
    kind: "connector",
    connector: item.connector,
    accounts: item.accounts,
    claudeVersion: item.claudeVersion,
    ...(item.claudePin === undefined ? {} : { claudePin: item.claudePin }),
    title: `${item.state === "missing" ? "Add" : "Update"} connector ${name}${where}`,
    command: replace ? `claude mcp remove ${name} --scope user, then ${plan.command}` : plan.command,
  };
}

function itemStep(item: DriftItem, platform: SyncPlatform): SyncStep | null {
  if (!isFixable(item)) return null;
  if (item.kind === "connector") return connectorStep(item);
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
  if (item.kind !== "missing" && item.kind !== "version") return null;
  const label = agentLabel(item.agentId);
  if (item.kind === "missing") {
    return agentStep(item.agentId, "install", item.rule, platform, `Install ${label} (${ruleLabel(item.rule)})`);
  }
  const target = item.rule.kind === "pinned" ? item.rule.version : ruleLabel(item.rule);
  const title = item.installed ? `Update ${label} ${item.installed} → ${target}` : `Install ${label} ${target}`;
  return agentStep(item.agentId, "install", item.rule, platform, title);
}

// Agents come first: a connector needs Claude Code, and turning the
// auto-updater off only matters once the pinned version is in place.
const STEP_ORDER: SyncStep["kind"][] = ["agent", "connector", "auto-updater"];

export function driftSteps(items: DriftItem[], platform: SyncPlatform): SyncStep[] {
  const steps = items.map((item) => itemStep(item, platform)).filter((s) => s !== null);
  return STEP_ORDER.flatMap((kind) => steps.filter((s) => s.kind === kind));
}

export function updateStep(agentId: AgentId, rule: AgentVersionRule, platform: SyncPlatform): SyncStep | null {
  return agentStep(agentId, "update", rule, platform, `Update ${agentLabel(agentId)} (${ruleLabel(rule)})`);
}

export function stepRequest(step: Extract<SyncStep, { kind: "agent" }>): AgentSyncRequest {
  return {
    agent: step.agentId,
    action: step.action,
    rule: step.rule.kind,
    version: step.rule.kind === "pinned" ? step.rule.version : null,
  };
}

export function connectorStepRequest(step: Extract<SyncStep, { kind: "connector" }>): ConnectorSyncRequest {
  return { connector: step.connector, accounts: step.accounts, claudeVersion: step.claudeVersion };
}

function connectorRowText(item: Extract<DriftItem, { kind: "connector" }>) {
  const { connector } = item;
  const detail =
    item.state === "missing"
      ? `Missing · ${connector.transport} · ${connectorTarget(connector)}`
      : `Differs in ${item.fields.join(", ")} · ${connector.transport}`;
  return {
    section: "Connector",
    title: connector.name,
    detail: item.blocked ? `${detail} · ${item.blocked}` : detail,
    status: item.blocked ? "Can't sync" : item.state === "missing" ? "Missing" : "Differs",
  };
}

export function driftRowText(item: DriftItem): { section: string; title: string; detail: string; status: string } {
  switch (item.kind) {
    case "connector":
      return connectorRowText(item);
    case "connector-sign-in":
      return {
        section: "Connector",
        title: item.name,
        detail: `Registered, not signed in · ${item.transport} OAuth`,
        status: "Needs sign-in",
      };
    case "connector-extra":
      return {
        section: "Connector",
        title: item.installed.name,
        detail: "Installed · not in profile",
        status: "Not in profile",
      };
    case "missing":
      return {
        section: "Agent",
        title: agentLabel(item.agentId),
        detail: `Not installed · profile wants ${ruleLabel(item.rule)}`,
        status: "Missing",
      };
    case "version": {
      const target = item.rule.kind === "pinned" ? item.rule.version : ruleLabel(item.rule);
      return {
        section: "Agent",
        title: agentLabel(item.agentId),
        detail: `${item.installed ?? "Unknown version"} → ${target}`,
        status: "Update",
      };
    }
    case "extra":
      return {
        section: "Agent",
        title: agentLabel(item.agentId),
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

// The review lists what Atelier can't do here too, so the list is complete.
export function reviewNote(item: DriftItem, machineName: string): { key: string; title: string; detail: string } | null {
  switch (item.kind) {
    case "missing":
    case "version":
      return item.manual
        ? {
            key: `agent:${item.agentId}`,
            title: `${agentLabel(item.agentId)} needs a manual install`,
            detail: `Atelier has no installer it can run here. Follow ${agentDocsUrl(item.agentId)}`,
          }
        : null;
    case "connector":
      return item.blocked
        ? {
            key: `connector:${item.connector.name}`,
            title: `${item.connector.name} can't be ${item.state === "missing" ? "added" : "updated"} yet`,
            detail: item.blocked,
          }
        : null;
    case "connector-sign-in":
      return {
        key: `sign-in:${item.name}`,
        title: `${item.name} needs sign-in`,
        detail: `Atelier cannot sign in for you. After the sync, open Claude Code on ${machineName} and run /mcp.`,
      };
    default:
      return null;
  }
}

// What the review shows under a step: the exact command, and for a
// connector where its secrets come from.
export function stepDetail(step: SyncStep): string {
  if (step.kind !== "connector") return step.command;
  const secrets = secretNames(step.connector);
  return secrets.length === 0 ? step.command : `${step.command} · ${secrets.join(", ")} from the keychain, on stdin`;
}
