import { collectLeaves } from "@/lib/paneTree";
import { countByStatus } from "@/lib/sessionStatus";
import { formatRelativeTime } from "@/lib/time";
import type { SshHost } from "@/lib/agents";
import type { StatusDotTone } from "@/components/atoms/StatusDot";
import type { ChipTone } from "@/components/atoms/Chip";
import type { PaneNode } from "@/lib/workspaceTypes";

type WorkspaceLike = { id: string; name: string; remoteHost?: string };

export type MachineEntry<W extends WorkspaceLike = WorkspaceLike> = {
  key: string;
  // undefined = this machine; otherwise the SSH alias.
  host: string | undefined;
  name: string;
  address: string;
  workspaces: W[];
  running: number;
  blocked: number;
  liveSessions: number;
};

export const LOCAL_MACHINE_NAME = "This machine";

export function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

export function machineAddress({ alias, hostname, user, port }: SshHost): string {
  return `${user ? `${user}@` : ""}${hostname ?? alias}${port ? `:${port}` : ""}`;
}

export function buildMachineEntries<W extends WorkspaceLike>(
  hosts: SshHost[],
  workspaces: W[],
  layouts: Record<string, { root: PaneNode | null } | undefined>,
): MachineEntry<W>[] {
  const entry = (host: SshHost | undefined): MachineEntry<W> => {
    const own = workspaces.filter((w) => w.remoteHost === host?.alias);
    const sessions = own.flatMap((w) => collectLeaves(layouts[w.id]?.root ?? null)).map((l) => l.session);
    return {
      key: host?.alias ?? "local",
      host: host?.alias,
      name: host?.alias ?? LOCAL_MACHINE_NAME,
      address: host ? machineAddress(host) : "Local",
      workspaces: own,
      running: countByStatus(sessions, "working"),
      blocked: countByStatus(sessions, "blocked"),
      liveSessions: sessions.filter((s) => s.status !== "exited").length,
    };
  };
  return [entry(undefined), ...hosts.map(entry)];
}

export type MachineConnection =
  | { state: "local" }
  | { state: "checking"; lastSeenAt?: number }
  | { state: "online"; lastSeenAt: number }
  | { state: "unreachable"; reason: string; lastSeenAt?: number };

type ReachabilityProbe = {
  unreachable: { host: string; reason: string }[];
  lastSeenAt: Record<string, number>;
  probing: string[];
};

// undefined host = this machine, which needs no probe.
export function machineConnection(host: string | undefined, probe: ReachabilityProbe): MachineConnection {
  if (!host) return { state: "local" };
  const lastSeenAt = probe.lastSeenAt[host];
  const down = probe.unreachable.find((u) => u.host === host);
  if (down) return { state: "unreachable", reason: down.reason, lastSeenAt };
  if (lastSeenAt !== undefined) return { state: "online", lastSeenAt };
  return { state: "checking", lastSeenAt };
}

const CONNECTION_DISPLAY: Record<MachineConnection["state"], { tone: StatusDotTone; label: string }> = {
  local: { tone: "pulse", label: "Online" },
  online: { tone: "pulse", label: "Online" },
  checking: { tone: "muted", label: "Checking…" },
  unreachable: { tone: "danger", label: "Unreachable" },
};

export function connectionDisplay(connection: MachineConnection): { tone: StatusDotTone; label: string } {
  return CONNECTION_DISPLAY[connection.state];
}

export function reachabilityDetail(connection: MachineConnection): string {
  switch (connection.state) {
    case "local":
      return "local";
    case "checking":
      return "probing over SSH";
    case "online":
      return `answered ${formatRelativeTime(connection.lastSeenAt)}`;
    case "unreachable":
      return connection.lastSeenAt === undefined
        ? "not seen this session"
        : `last answered ${formatRelativeTime(connection.lastSeenAt)}`;
  }
}

export function removeMachineDescription(name: string, workspaceNames: string[]): string {
  const impact =
    workspaceNames.length === 0
      ? "No workspace uses it."
      : `${plural(workspaceNames.length, "workspace")} ${workspaceNames.length === 1 ? "loses its" : "lose their"} machine: ${workspaceNames.join(", ")}.`;
  return `Atelier forgets ${name}. ${impact} The machine itself is not changed.`;
}

export function machineRowDetail(entry: Pick<MachineEntry, "running" | "workspaces">): string | undefined {
  if (entry.running > 0) return `${entry.running} running`;
  if (entry.workspaces.length > 0) return plural(entry.workspaces.length, "workspace");
  return undefined;
}

// drift: items that differ from the machine's profile, undefined until checked.
export function machineRowBadge(
  entry: Pick<MachineEntry, "blocked">,
  connection: MachineConnection,
  sync?: { syncing: boolean; drift?: number },
): { tone: ChipTone; label: string } | null {
  if (connection.state === "unreachable") return { tone: "danger", label: "Unreachable" };
  if (entry.blocked > 0) return { tone: "warning", label: `${entry.blocked} ${entry.blocked === 1 ? "needs" : "need"} you` };
  if (sync?.syncing) return { tone: "success", label: "Syncing" };
  if (sync?.drift === undefined) return null;
  return sync.drift > 0 ? { tone: "info", label: `${sync.drift} differ` } : { tone: "muted", label: "In sync" };
}

export function filterMachines<E extends { name: string; address: string }>(entries: E[], query: string): E[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return entries;
  return entries.filter((e) => e.name.toLowerCase().includes(needle) || e.address.toLowerCase().includes(needle));
}
