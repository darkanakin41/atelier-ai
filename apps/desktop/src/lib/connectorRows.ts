import {
  connectorFromInstalled,
  connectorTarget,
  type AccountConnectors,
  type ConnectorAuth,
  type ConnectorDefinition,
  type InstalledConnector,
} from "@/lib/connectors";
import type { MachineProfile } from "@/lib/machineProfiles";
import type { DriftItem } from "@/lib/profileDrift";

export type ConnectorRowStatus = "in-sync" | "missing" | "differs" | "sign-in" | "blocked" | "extra" | "installed";

export type ConnectorRow = {
  name: string;
  transport: string;
  target: string;
  // null: not in the catalog, so Atelier doesn't know how it authenticates.
  auth: ConnectorAuth | null;
  status: ConnectorRowStatus;
  detail: string;
  item?: DriftItem;
};

function share(count: number, total: number): string {
  return `${count} of ${total} account${total === 1 ? "" : "s"}`;
}

function profileRow(def: ConnectorDefinition, items: DriftItem[], total: number): ConnectorRow {
  const base = { name: def.name, transport: def.transport, target: connectorTarget(def), auth: def.auth };
  const item = items.find(
    (i) => (i.kind === "connector" && i.connector.name === def.name) || (i.kind === "connector-sign-in" && i.name === def.name),
  );
  if (item?.kind === "connector") {
    if (item.blocked) return { ...base, status: "blocked", detail: item.blocked, item };
    const where = share(item.accounts.length, total);
    return item.state === "missing"
      ? { ...base, status: "missing", detail: `Missing in ${where}`, item }
      : { ...base, status: "differs", detail: `Differs in ${item.fields.join(", ")}, in ${where}`, item };
  }
  if (item?.kind === "connector-sign-in") {
    const where = share(item.configDirs.length, total);
    return { ...base, status: "sign-in", detail: `Not signed in, in ${where}. Run /mcp in Claude Code.`, item };
  }
  return { ...base, status: "in-sync", detail: `In all ${total} account${total === 1 ? "" : "s"}` };
}

function installedRow(found: InstalledConnector, configDirs: string[], total: number) {
  return {
    name: found.name,
    transport: found.transport,
    target: connectorTarget(connectorFromInstalled(found)),
    auth: null,
    detail: `In ${share(configDirs.length, total)}`,
  };
}

// One row per connector on the machine's Connectors tab: the profile's own,
// then those it doesn't list. Without a profile, what each account holds.
export function connectorRows(
  profile: MachineProfile | undefined,
  catalog: ConnectorDefinition[],
  items: DriftItem[],
  accounts: AccountConnectors[],
): ConnectorRow[] {
  const total = accounts.filter((a) => a.error === null).length;
  if (!profile) {
    const seen = new Map<string, { found: InstalledConnector; dirs: string[] }>();
    for (const account of accounts) {
      for (const found of account.servers) {
        const entry = seen.get(found.name) ?? { found, dirs: [] };
        entry.dirs.push(account.configDir);
        seen.set(found.name, entry);
      }
    }
    return [...seen.values()].map(({ found, dirs }) => ({ ...installedRow(found, dirs, total), status: "installed" }));
  }
  const own = profile.connectors
    .map((entry) => catalog.find((c) => c.name === entry.name))
    .filter((def) => def !== undefined)
    .map((def) => profileRow(def, items, total));
  const extras = items
    .filter((i) => i.kind === "connector-extra")
    .map((item): ConnectorRow => {
      const row = installedRow(item.installed, item.configDirs, total);
      return { ...row, status: "extra", detail: `${row.detail} · not in profile`, item };
    });
  return [...own, ...extras];
}
