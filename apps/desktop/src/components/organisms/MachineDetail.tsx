import { useEffect, useRef, useState } from "react";
import { MoreHorizontal, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Chip } from "@/components/atoms/Chip";
import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { MachineOverviewTab } from "@/components/organisms/MachineOverviewTab";
import { MachineConnectionTab } from "@/components/organisms/MachineConnectionTab";
import { MachineAgentsTab } from "@/components/organisms/MachineAgentsTab";
import { MachineAccountsTab } from "@/components/organisms/MachineAccountsTab";
import { MachineConnectorsTab } from "@/components/organisms/MachineConnectorsTab";
import { MachineDefaultsTab } from "@/components/organisms/MachineDefaultsTab";
import { MachineDriftCard } from "@/components/organisms/MachineDriftCard";
import { MachineSyncRunCard } from "@/components/organisms/MachineSyncRunCard";
import { SyncReviewDialog } from "@/components/organisms/SyncReviewDialog";
import { ProfileSelect } from "@/components/molecules/ProfileSelect";
import { SyncRunBanner } from "@/components/molecules/SyncRunBanner";
import { detectMachineAgents } from "@/lib/machineAgents";
import { connectionDisplay, plural, type MachineConnection, type MachineEntry } from "@/lib/machineList";
import { ruleLabel } from "@/lib/machineProfiles";
import { connectorRows } from "@/lib/connectorRows";
import { connectorFromInstalled, secretNames } from "@/lib/connectors";
import { removeConnector } from "@/lib/connectorIpc";
import { parseError } from "@/lib/error";
import { driftSteps, reviewNote, updateStep, type DriftItem, type SyncStep } from "@/lib/profileDrift";
import { useConfirm } from "@/lib/useConfirm";
import { useMachineConnectors } from "@/lib/useMachineConnectors";
import { useMachineDrift } from "@/lib/useMachineDrift";
import { useAccountDirs } from "@/store/claudeAccounts";
import type { AgentId } from "@/lib/agents";
import { useMachineQuery } from "@/lib/useMachineQuery";
import { useMachineProfiles } from "@/store/machineProfiles";
import { syncSummary, useMachineSync } from "@/store/machineSync";
import type { PaneNode } from "@/lib/workspaceTypes";
import type { RegisteredSshHost } from "@/store/sshHosts";

const MACHINE_TABS = [
  { id: "overview", label: "Overview" },
  { id: "connection", label: "Connection" },
  { id: "agents", label: "Agents" },
  { id: "accounts", label: "Accounts" },
  { id: "connectors", label: "Connectors" },
  { id: "defaults", label: "Defaults" },
] as const;

type MachineTabId = (typeof MACHINE_TABS)[number]["id"];

type Note = { key: string; title: string; detail: string };

type Review = { id: number; steps: SyncStep[]; notes: Note[] };

type ExtraItem = Extract<DriftItem, { kind: "extra" | "connector-extra" }>;

const CONNECTOR_KINDS: DriftItem["kind"][] = ["connector", "connector-sign-in", "connector-extra"];

function isConnectorItem(item: DriftItem): boolean {
  return CONNECTOR_KINDS.includes(item.kind);
}

type QueryStatus = "loading" | "ready" | "error";

// The drift is only known once both reads are in.
function combinedStatus(a: QueryStatus, b: QueryStatus): QueryStatus {
  if (a === "error" || b === "error") return "error";
  return a === "loading" || b === "loading" ? "loading" : "ready";
}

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
  const [review, setReview] = useState<Review | null>(null);
  const agents = useMachineQuery(entry.host, detectMachineAgents);
  const accountDirs = useAccountDirs(entry.host);
  const connectors = useMachineConnectors(entry.host, accountDirs);
  const drift = useMachineDrift(entry.host, agents.data, connectors.data);
  const profiles = useMachineProfiles((s) => s.profiles);
  const catalog = useMachineProfiles((s) => s.connectors);
  const assign = useMachineProfiles((s) => s.assign);
  const saveProfile = useMachineProfiles((s) => s.saveProfile);
  const saveConnector = useMachineProfiles((s) => s.saveConnector);
  const { confirm, confirmDialogJsx } = useConfirm();
  const run = useMachineSync((s) => s.runs[drift.hostKey]);
  const startSync = useMachineSync((s) => s.start);
  const retryFailed = useMachineSync((s) => s.retryFailed);
  const cancelRemaining = useMachineSync((s) => s.cancelRemaining);
  const dismissRun = useMachineSync((s) => s.dismiss);
  const status = connectionDisplay(connection);
  const unreachable = connection.state === "unreachable";
  const subtitle = [entry.address, agents.data?.os].filter(Boolean).join(" · ");
  const { profile, platform, items, steps, hostKey } = drift;
  const summary = run ? syncSummary(run) : undefined;
  const syncing = summary?.state === "running";

  const reloadAgents = agents.reload;
  const reloadConnectors = connectors.reload;
  const handledFinish = useRef(run?.finishedAt);
  const reviewSeq = useRef(0);
  useEffect(() => {
    if (run?.finishedAt === undefined || run.finishedAt === handledFinish.current) return;
    handledFinish.current = run.finishedAt;
    reloadAgents();
    reloadConnectors();
  }, [run?.finishedAt, reloadAgents, reloadConnectors]);

  function recheck() {
    reloadAgents();
    reloadConnectors();
  }

  function openReview(reviewSteps: SyncStep[], notes: Note[] = []) {
    reviewSeq.current += 1;
    if (reviewSteps.length > 0) setReview({ id: reviewSeq.current, steps: reviewSteps, notes });
  }

  function notesFor(list: DriftItem[]): Note[] {
    return list.map((item) => reviewNote(item, entry.name)).filter((n) => n !== null);
  }

  function confirmSync(chosen: SyncStep[]) {
    setReview(null);
    if (profile) void startSync(hostKey, entry.host, profile.name, chosen);
  }

  async function addToProfile(item: ExtraItem) {
    if (!profile) return;
    try {
      if (item.kind === "extra") {
        await saveProfile({ ...profile, agents: [...profile.agents, { agentId: item.agentId, rule: { kind: "latest" } }] });
        return;
      }
      const { name } = item.installed;
      // A hand-installed server joins the catalog as it is, without its values.
      if (!item.inCatalog) await saveConnector(connectorFromInstalled(item.installed));
      await saveProfile({ ...profile, connectors: [...profile.connectors, { name }] });
    } catch {
      toast.error("Couldn't update the profile");
    }
  }

  async function removeFromMachine(item: Extract<DriftItem, { kind: "connector-extra" }>) {
    const { name } = item.installed;
    const ok = await confirm({
      title: `Remove ${name} from ${entry.name}?`,
      description: `Atelier runs claude mcp remove ${name} --scope user in ${plural(item.configDirs.length, "Claude account")} on ${entry.name}. It also deletes the sign-in Claude Code stored for it. The connector stays in the catalog.`,
      confirmLabel: "Remove connector",
      destructive: true,
    });
    if (!ok) return;
    try {
      const outcome = await removeConnector(entry.host, name, item.configDirs);
      if (outcome.exitCode === 0) toast.success(`Removed ${name} from ${entry.name}`);
      else toast.error(`Couldn't remove ${name}: ${outcome.output.split("\n").pop() || `exit ${outcome.exitCode ?? "unknown"}`}`);
    } catch (err) {
      toast.error(`Couldn't remove ${name}: ${parseError(err)}`);
    }
    reloadConnectors();
  }

  const updatable = (profile?.agents ?? [])
    .filter((a) => a.rule.kind !== "pinned" && updateStep(a.agentId, a.rule, platform) !== null)
    .map((a) => a.agentId);

  function update(agentId: AgentId) {
    const rule = profile?.agents.find((a) => a.agentId === agentId)?.rule;
    const step = rule && updateStep(agentId, rule, platform);
    if (step) openReview([step]);
  }

  function syncButton() {
    if (unreachable || !profile) return null;
    if (syncing) {
      return (
        <Button size="sm" variant="secondary" disabled className="gap-1.5">
          <RefreshCw className="size-3.5 animate-spin" aria-hidden="true" />
          Syncing…
        </Button>
      );
    }
    if (summary?.state === "failed") {
      return (
        <Button size="sm" className="gap-1.5" onClick={() => void retryFailed(hostKey, entry.host)}>
          <RefreshCw className="size-3.5" aria-hidden="true" />
          Retry {plural(summary.failed, "item")}
        </Button>
      );
    }
    if (steps.length === 0) return null;
    return (
      <Button size="sm" className="gap-1.5" onClick={() => openReview(steps, notesFor(items))}>
        <RefreshCw className="size-3.5" aria-hidden="true" />
        Sync {plural(steps.length, "item")}
      </Button>
    );
  }

  const driftStatus = combinedStatus(agents.status, connectors.status);
  const agentDrift = items.filter((i) => !isConnectorItem(i)).length;
  const connectorDrift = items.filter(isConnectorItem).length;
  const badges: Partial<Record<MachineTabId, number>> = { agents: agentDrift, connectors: connectorDrift };

  const profileSection =
    run && summary ? (
      <>
        <SyncRunBanner
          machineName={entry.name}
          profileName={run.profileName}
          state={summary.state}
          current={summary.current}
          total={summary.total}
          failed={summary.failed}
          startedAt={run.startedAt}
          canCancel={run.steps.some((s) => s.status === "queued")}
          onCancelRemaining={() => cancelRemaining(hostKey)}
          onDismiss={() => dismissRun(hostKey)}
        />
        <MachineSyncRunCard run={run} onRetry={(stepId) => void retryFailed(hostKey, entry.host, stepId)} />
      </>
    ) : (
      !unreachable && (
        <MachineDriftCard
          machineName={entry.name}
          profileName={profile?.name}
          status={driftStatus}
          items={items}
          syncBusy={syncing}
          onSyncItem={(item) => openReview(driftSteps([item], platform))}
          onAddToProfile={(item) => void addToProfile(item)}
          onRecheck={recheck}
        />
      )
    );

  function retry() {
    onRetry();
    recheck();
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {confirmDialogJsx}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-4 @max-[60rem]:px-4 @max-[60rem]:py-3">
        <div className="flex min-w-48 flex-1 items-center gap-3">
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
          <ProfileSelect
            id={`machine-profile-${entry.key}`}
            profiles={profiles}
            value={profile?.id}
            disabled={syncing}
            onChange={(id) => void assign(hostKey, id ?? null)}
          />
          {syncButton()}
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
              <DropdownMenuItem onSelect={recheck}>Check agents and connectors again</DropdownMenuItem>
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
            <TabsTrigger key={id} value={id} className="flex-none gap-1.5 px-3 after:bg-primary @max-[60rem]:px-2">
              {label}
              {(badges[id] ?? 0) > 0 && (
                <Chip tone="info" variant="outline" className="min-h-0 px-1.5 py-0 font-mono" aria-label={`${badges[id]} differ`}>
                  {badges[id]}
                </Chip>
              )}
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
              profileSection={profileSection}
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
              profile={
                profile && {
                  rules: Object.fromEntries(profile.agents.map((a) => [a.agentId, ruleLabel(a.rule)])),
                  updatable,
                  busy: syncing,
                  onUpdate: update,
                }
              }
            />
          </TabsContent>
          <TabsContent value="accounts">
            <MachineAccountsTab host={entry.host} machineName={entry.name} />
          </TabsContent>
          <TabsContent value="connectors">
            <MachineConnectorsTab
              machineName={entry.name}
              status={connectors.status}
              error={connectors.error}
              accounts={connectors.data ?? []}
              rows={connectorRows(profile, catalog, items, connectors.data ?? [])}
              secrets={Object.fromEntries(catalog.map((c) => [c.name, secretNames(c)]))}
              hasProfile={!!profile}
              busy={syncing}
              onRecheck={reloadConnectors}
              onSync={(item) => openReview(driftSteps([item], platform))}
              onAddToProfile={(item) => void addToProfile(item)}
              onRemove={(item) => void removeFromMachine(item)}
            />
          </TabsContent>
          <TabsContent value="defaults">
            <MachineDefaultsTab key={entry.key} host={hostConfig} />
          </TabsContent>
        </div>
      </Tabs>

      {review && profile && (
        <SyncReviewDialog
          key={review.id}
          open
          onOpenChange={(open) => !open && setReview(null)}
          machineName={entry.name}
          host={entry.host}
          profileName={profile.name}
          steps={review.steps}
          notes={review.notes}
          liveSessions={entry.liveSessions}
          onConfirm={confirmSync}
        />
      )}
    </div>
  );
}
