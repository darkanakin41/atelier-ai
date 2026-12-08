import { useState } from "react";
import { MoreHorizontal, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { MachineOverviewTab } from "@/components/organisms/MachineOverviewTab";
import { MachineConnectionTab } from "@/components/organisms/MachineConnectionTab";
import { MachineAgentsTab } from "@/components/organisms/MachineAgentsTab";
import { MachineAccountsTab } from "@/components/organisms/MachineAccountsTab";
import { MachineDefaultsTab } from "@/components/organisms/MachineDefaultsTab";
import { detectMachineAgents } from "@/lib/machineAgents";
import { connectionDisplay, type MachineConnection, type MachineEntry } from "@/lib/machineList";
import { useMachineQuery } from "@/lib/useMachineQuery";
import type { PaneNode } from "@/lib/workspaceTypes";
import type { RegisteredSshHost } from "@/store/sshHosts";

const MACHINE_TABS = [
  { id: "overview", label: "Overview" },
  { id: "connection", label: "Connection" },
  { id: "agents", label: "Agents" },
  { id: "accounts", label: "Accounts" },
  { id: "defaults", label: "Defaults" },
] as const;

type MachineTabId = (typeof MACHINE_TABS)[number]["id"];

type Props = {
  entry: MachineEntry<{ id: string; name: string; folder: string; remoteHost?: string }>;
  // The registered SSH host; undefined for this machine.
  hostConfig?: RegisteredSshHost;
  connection: MachineConnection;
  layouts: Record<string, { root: PaneNode | null } | undefined>;
  retrying: boolean;
  onRetry: () => void;
  onRemove: () => void;
  onOpenWorkspace: (workspaceId: string) => void;
  onNewWorkspace: () => void;
};

export function MachineDetail({
  entry,
  hostConfig,
  connection,
  layouts,
  retrying,
  onRetry,
  onRemove,
  onOpenWorkspace,
  onNewWorkspace,
}: Props) {
  const [tab, setTab] = useState<MachineTabId>("overview");
  const agents = useMachineQuery(entry.host, detectMachineAgents);
  const status = connectionDisplay(connection);
  const unreachable = connection.state === "unreachable";
  const subtitle = [entry.address, agents.data?.os].filter(Boolean).join(" · ");

  function retry() {
    onRetry();
    agents.reload();
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-4 @max-[60rem]:px-4 @max-[60rem]:py-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <MachineIndicator host={entry.host} className="size-6 shrink-0 text-muted-foreground" decorative />
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold">{entry.name}</h2>
            <TruncatedText value={subtitle} className="block font-mono text-xs text-subtle-foreground" />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="mr-2 inline-flex items-center gap-2 font-mono text-xs text-muted-foreground">
            <StatusDot tone={status.tone} />
            {status.label}
          </span>
          {unreachable && (
            <Button size="sm" onClick={retry} disabled={retrying} className="gap-1.5">
              <RefreshCw className="size-3.5" aria-hidden="true" />
              {retrying ? "Retrying…" : "Retry connection"}
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={`More actions for ${entry.name}`}>
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => agents.reload()}>Check agents again</DropdownMenuItem>
              {hostConfig && <DropdownMenuItem onSelect={() => setTab("connection")}>Edit connection</DropdownMenuItem>}
              {hostConfig && (
                <DropdownMenuItem variant="destructive" onSelect={onRemove}>
                  Remove machine
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as MachineTabId)} className="min-h-0 flex-1 gap-0">
        <TabsList
          variant="line"
          className="h-9 w-full shrink-0 justify-start gap-1 border-b border-border px-6 @max-[60rem]:gap-0 @max-[60rem]:px-4"
        >
          {MACHINE_TABS.map(({ id, label }) => (
            <TabsTrigger key={id} value={id} className="flex-none px-3 after:bg-primary @max-[60rem]:px-2">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="min-h-0 flex-1 overflow-y-auto p-6 @max-[60rem]:p-4">
          <TabsContent value="overview">
            <MachineOverviewTab
              entry={entry}
              connection={connection}
              agents={{ status: agents.status, report: agents.data }}
              layouts={layouts}
              onEditConnection={() => setTab("connection")}
              onOpenWorkspace={onOpenWorkspace}
              onNewWorkspace={onNewWorkspace}
            />
          </TabsContent>
          <TabsContent value="connection">
            <MachineConnectionTab host={hostConfig} onRemove={onRemove} />
          </TabsContent>
          <TabsContent value="agents">
            <MachineAgentsTab
              machineName={entry.name}
              status={agents.status}
              report={agents.data}
              error={agents.error}
              onRecheck={agents.reload}
            />
          </TabsContent>
          <TabsContent value="accounts">
            <MachineAccountsTab host={entry.host} machineName={entry.name} />
          </TabsContent>
          <TabsContent value="defaults">
            <MachineDefaultsTab key={entry.key} host={hostConfig} />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
