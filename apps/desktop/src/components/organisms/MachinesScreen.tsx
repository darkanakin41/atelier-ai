import { useMemo, useState } from "react";
import { Download, Plus } from "lucide-react";
import { BackLink } from "@/components/atoms/BackLink";
import { PageHeader } from "@/components/molecules/PageHeader";
import { NoRemoteMachines } from "@/components/molecules/NoRemoteMachines";
import { Button } from "@/components/ui/button";
import { MachineList } from "@/components/organisms/MachineList";
import { MachineDetail } from "@/components/organisms/MachineDetail";
import { MachineProfilesView } from "@/components/organisms/MachineProfilesView";
import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import { SshHostDialog } from "@/components/organisms/SshHostDialog";
import { ImportSshHostsDialog } from "@/components/organisms/ImportSshHostsDialog";
import {
  buildMachineEntries,
  machineConnection,
  plural,
  removeMachineDescription,
  type MachineConnection,
} from "@/lib/machineList";
import { useMachineReachability } from "@/lib/useMachineReachability";
import { useConfirm } from "@/lib/useConfirm";
import { runWithToast } from "@/lib/runWithToast";
import { useSshHosts } from "@/store/sshHosts";
import { useWorkspaces } from "@/store/workspaces";
import { useMachineProfiles } from "@/store/machineProfiles";
import { useMachineSync } from "@/store/machineSync";

const VIEWS = ["machines", "profiles"] as const;
const VIEW_LABELS = { machines: "Machines", profiles: "Profiles" };

type Props = {
  onClose: () => void;
  onOpenWorkspace: (workspaceId: string) => void;
  // Opens the shared New workspace dialog scoped to this machine.
  onNewWorkspace: (host?: string) => void;
  // Opens the Add machine dialog as the screen appears.
  startAdding?: boolean;
};

export function MachinesScreen({ onClose, onOpenWorkspace, onNewWorkspace, startAdding = false }: Props) {
  const hosts = useSshHosts((s) => s.hosts);
  const removeHost = useSshHosts((s) => s.removeHost);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const layouts = useWorkspaces((s) => s.layouts);
  const [selectedKey, setSelectedKey] = useState("local");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(startAdding);
  const [importing, setImporting] = useState(false);
  const [view, setView] = useState<(typeof VIEWS)[number]>("machines");
  const profiles = useMachineProfiles((s) => s.profiles);
  const assignments = useMachineProfiles((s) => s.assignments);
  const runs = useMachineSync((s) => s.runs);
  const driftCounts = useMachineSync((s) => s.driftCounts);
  const { confirm, confirmDialogJsx } = useConfirm();

  const aliases = useMemo(() => hosts.map((h) => h.alias), [hosts]);
  const reachability = useMachineReachability(aliases);
  const entries = useMemo(() => buildMachineEntries(hosts, workspaces, layouts), [hosts, workspaces, layouts]);
  const connections = useMemo(
    () =>
      Object.fromEntries(entries.map((e) => [e.key, machineConnection(e.host, reachability)])) as Record<
        string,
        MachineConnection
      >,
    [entries, reachability],
  );

  const machineProfiles = useMemo(
    () =>
      Object.fromEntries(
        entries.flatMap((e) => {
          const profile = profiles.find((p) => p.id === assignments[e.key]);
          if (!profile) return [];
          const run = runs[e.key];
          return [[e.key, { name: profile.name, syncing: !!run && run.finishedAt === undefined, drift: driftCounts[e.key] }]];
        }),
      ),
    [entries, profiles, assignments, runs, driftCounts],
  );

  const selected = entries.find((e) => e.key === selectedKey) ?? entries[0];
  const selectedHost = hosts.find((h) => h.alias === selected.host);
  const unreachableCount = reachability.unreachable.length;
  const outOfSyncCount = Object.entries(driftCounts).filter(([key, count]) => count > 0 && key in machineProfiles).length;
  const noRemotes = hosts.length === 0;

  async function handleRemove() {
    if (!selectedHost) return;
    const ok = await confirm({
      title: `Remove ${selectedHost.alias}?`,
      description: removeMachineDescription(
        selectedHost.alias,
        selected.workspaces.map((w) => w.name),
      ),
      confirmLabel: "Remove machine",
      destructive: true,
    });
    if (!ok) return;
    const removed = await runWithToast(() => removeHost(selectedHost.alias), "Machine removed", "Couldn't remove the machine");
    if (removed) setSelectedKey("local");
  }

  const importButton = (
    <Button
      variant="ghost"
      className="gap-1.5"
      onClick={() => {
        setAdding(false);
        setImporting(true);
      }}
    >
      <Download className="size-3.5" aria-hidden="true" />
      Import from ~/.ssh/config
    </Button>
  );

  return (
    <div
      data-testid="machines-screen"
      className="@container flex h-full w-full flex-col gap-4 overflow-hidden px-8 py-6 @max-[60rem]:px-6 @max-[60rem]:py-4"
    >
      {confirmDialogJsx}
      <div className="mx-auto flex w-full max-w-[90rem] min-h-0 flex-1 flex-col gap-4">
        <BackLink onClick={onClose} />
        <PageHeader
          eyebrow="Infrastructure"
          title="Machines"
          meta={[
            plural(entries.length, "machine"),
            plural(profiles.length, "profile"),
            plural(workspaces.length, "workspace"),
            ...(outOfSyncCount > 0 ? [`${outOfSyncCount} out of sync`] : []),
            ...(unreachableCount > 0 ? [`${unreachableCount} unreachable`] : []),
          ].join(" · ")}
          actions={
            <>
              <SegmentedControl
                ariaLabel="Machines or profiles"
                value={view}
                options={VIEWS}
                labels={VIEW_LABELS}
                onChange={setView}
              />
              {!noRemotes && (
              <>
                <Button variant="outline" size="sm" onClick={() => setImporting(true)} className="gap-1.5">
                  <Download className="size-3.5" aria-hidden="true" />
                  Import
                </Button>
                <Button variant="outline" size="sm" onClick={() => setAdding(true)} className="gap-1.5">
                  <Plus className="size-3.5" aria-hidden="true" />
                  Add machine
                </Button>
              </>
              )}
            </>
          }
        />

        {view === "profiles" ? (
          <MachineProfilesView machines={entries.map((e) => ({ key: e.key, name: e.name }))} />
        ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden rounded-lg border border-border bg-card">
          <div className="flex w-80 shrink-0 flex-col border-r border-border @max-[60rem]:w-58">
            <MachineList
              entries={entries}
              connections={connections}
              profiles={machineProfiles}
              selectedKey={selected.key}
              onSelect={setSelectedKey}
              query={query}
              onQueryChange={setQuery}
              footer={noRemotes && <NoRemoteMachines onAddMachine={() => setAdding(true)} onImport={() => setImporting(true)} />}
            />
          </div>
          <MachineDetail
            entry={selected}
            hostConfig={selectedHost}
            connection={connections[selected.key]}
            layouts={layouts}
            retrying={!!selected.host && reachability.probing.includes(selected.host)}
            onRetry={() => selected.host && reachability.retry(selected.host)}
            onRemove={() => void handleRemove()}
            onOpenWorkspace={onOpenWorkspace}
            onNewWorkspace={() => onNewWorkspace(selected.host)}
          />
        </div>
        )}
      </div>

      <SshHostDialog open={adding} onOpenChange={setAdding} secondaryActions={importButton} />
      <ImportSshHostsDialog open={importing} onOpenChange={setImporting} />
    </div>
  );
}
