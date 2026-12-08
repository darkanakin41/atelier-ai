import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { ConnectorAuthChip } from "@/components/molecules/ConnectorAuthChip";
import { SectionCard } from "@/components/molecules/SectionCard";
import { SyncStatusChip, type SyncStatus } from "@/components/molecules/SyncStatusChip";
import type { ConnectorRow, ConnectorRowStatus } from "@/lib/connectorRows";
import type { AccountConnectors } from "@/lib/connectors";
import type { DriftItem } from "@/lib/profileDrift";

type ExtraItem = Extract<DriftItem, { kind: "connector-extra" }>;

type Props = {
  machineName: string;
  status: "loading" | "ready" | "error";
  error?: string;
  accounts: AccountConnectors[];
  rows: ConnectorRow[];
  // The catalog entry of each row, to show its secret names.
  secrets: Record<string, string[]>;
  hasProfile: boolean;
  busy: boolean;
  onRecheck: () => void;
  onSync: (item: DriftItem) => void;
  onAddToProfile: (item: ExtraItem) => void;
  onRemove: (item: ExtraItem) => void;
};

const HEADER = "px-4 py-2 text-left font-mono text-micro font-medium tracking-[0.08em] text-subtle-foreground uppercase";

const CHIP: Record<ConnectorRowStatus, { status: SyncStatus; label?: string }> = {
  "in-sync": { status: "in-sync" },
  installed: { status: "in-sync", label: "Installed" },
  missing: { status: "missing" },
  differs: { status: "update", label: "Differs" },
  "sign-in": { status: "sign-in" },
  blocked: { status: "blocked" },
  extra: { status: "extra" },
};

function accountName(configDir: string): string {
  return configDir || "the default account";
}

export function MachineConnectorsTab({
  machineName,
  status,
  error,
  accounts,
  rows,
  secrets,
  hasProfile,
  busy,
  onRecheck,
  onSync,
  onAddToProfile,
  onRemove,
}: Props) {
  const unreadable = accounts.filter((a) => a.error !== null);
  const readable = accounts.length - unreadable.length;

  function actions(row: ConnectorRow) {
    const item = row.item;
    if (item?.kind === "connector" && !item.blocked) {
      return (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onSync(item)} aria-label={`Sync ${row.name}`}>
          Sync
        </Button>
      );
    }
    if (item?.kind !== "connector-extra") return null;
    return (
      <>
        <Button size="sm" variant="outline" onClick={() => onAddToProfile(item)} aria-label={`Add ${row.name} to the profile`}>
          Add to profile
        </Button>
        {item.inCatalog && (
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive"
            disabled={busy}
            onClick={() => onRemove(item)}
            aria-label={`Remove ${row.name} from ${machineName}`}
          >
            Remove
          </Button>
        )}
      </>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {status === "error" && error && <ErrorBanner wrap message={`Couldn't read the connectors on ${machineName}: ${error}`} />}
      {unreadable.map((a) => (
        <ErrorBanner key={a.configDir} wrap message={`Couldn't read ${accountName(a.configDir)}: ${a.error}`} />
      ))}
      <SectionCard
        title={
          <span className="inline-flex items-center gap-2">
            Connectors
            <span className="text-xs font-normal text-subtle-foreground">user scope</span>
          </span>
        }
        actions={
          <Button size="sm" variant="ghost" className="gap-1.5" onClick={onRecheck} disabled={status === "loading"}>
            <RefreshCw className="size-3.5" aria-hidden="true" />
            {status === "loading" ? "Checking…" : "Check again"}
          </Button>
        }
      >
        <table className="w-full table-fixed text-sm">
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className={HEADER}>Connector</th>
              <th scope="col" className={`${HEADER} w-44`}>Secrets and auth</th>
              <th scope="col" className={`${HEADER} w-56`}>State</th>
              <th scope="col" className="w-32">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {status === "loading" && (
              <tr className="h-11">
                <td className="px-4" colSpan={4}>
                  <Skeleton className="h-3 w-56" />
                </td>
              </tr>
            )}
            {status === "ready" && rows.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-3 text-sm text-muted-foreground">
                  {hasProfile
                    ? `No connector on ${machineName}, and its profile lists none. Add some in Profiles.`
                    : `No connector on ${machineName}.`}
                </td>
              </tr>
            )}
            {status === "ready" &&
              rows.map((row) => (
                <tr key={row.name} className="border-b border-border last:border-b-0">
                  <td className="max-w-0 px-4 py-2">
                    <div className="truncate font-medium">{row.name}</div>
                    <code className="block truncate font-mono text-xs text-subtle-foreground" title={row.target}>
                      {row.transport} · {row.target}
                    </code>
                  </td>
                  <td className="px-4 py-2">
                    <ConnectorAuthChip auth={row.auth} secrets={secrets[row.name] ?? []} />
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex flex-col items-start gap-1">
                      <SyncStatusChip {...CHIP[row.status]} />
                      <span className="text-xs text-muted-foreground">{row.detail}</span>
                    </div>
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex flex-col items-end gap-1">{actions(row)}</div>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </SectionCard>
      <p className="text-xs text-subtle-foreground">
        Atelier reads the user-scope servers of {readable} Claude account{readable === 1 ? "" : "s"} on {machineName}{" "}
        from their .claude.json. Sync adds a connector to every account and never removes one; an OAuth connector needs
        a sign-in with /mcp in Claude Code on each machine.
      </p>
    </div>
  );
}
