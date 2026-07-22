import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { Folder, Monitor, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RemoteFolderPicker } from "@/components/RemoteFolderPicker";
import { FormRow } from "@/components/molecules/FormRow";
import { SecondaryFoldersField } from "@/components/molecules/SecondaryFoldersField";
import { RecentCard } from "@/components/molecules/RecentCard";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { BoardDraftPanel } from "@/components/organisms/BoardDraftPanel";
import { type AgentId, type SshHost, type LaunchOptions } from "@/lib/agents";
import { AgentPicker } from "@/components/molecules/AgentPicker";
import { LaunchControls } from "@/components/molecules/LaunchControls";
import { FirstRunHint } from "@/components/molecules/FirstRunHint";
import { useAsyncList } from "@/lib/useAsyncList";
import { useWorkspaces } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { basename } from "@/lib/basename";
import { cn } from "@/lib/utils";

const LOCAL = "__local__";

export function NewWorkspacePage({ onOpenSettings }: { onOpenSettings: () => void }) {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const history = useWorkspaces((s) => s.history);
  const layouts = useWorkspaces((s) => s.layouts);
  const create = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);
  const removeHistoryEntry = useWorkspaces((s) => s.removeHistoryEntry);
  const clearHistory = useWorkspaces((s) => s.clearHistory);

  const defaultAgentId = useSettings((s) => s.defaultAgentId);
  const defaultLaunchOptions = useSettings((s) => s.defaultLaunchOptions);
  const [launchDefaults, setLaunchDefaults] = useState<LaunchOptions>(defaultLaunchOptions ?? {});
  const [showLaunch, setShowLaunch] = useState(false);

  const { data: sshHosts, status: sshHostsStatus, reload: reloadSshHosts } = useAsyncList<SshHost>(() =>
    invoke<SshHost[]>("read_ssh_hosts"),
  );
  const [machine, setMachine] = useState<string>(LOCAL);
  const [folder, setFolder] = useState<string>("");
  const [secondaryFolders, setSecondaryFolders] = useState<string[]>([]);
  const [name, setName] = useState<string>("");
  const [agentId, setAgentId] = useState<AgentId>(defaultAgentId);
  const [nameTouched, setNameTouched] = useState(false);

  const [tab, setTab] = useState("workbench");

  const isRemote = machine !== LOCAL;

  function handleFolderChange(path: string) {
    setFolder(path);
    if (!nameTouched) setName(basename(path));
  }

  async function pickLocalFolder() {
    const result = await open({ directory: true, multiple: false });
    if (typeof result !== "string") return;
    handleFolderChange(result);
  }

  async function addSecondaryFolder() {
    const result = await open({ directory: true, multiple: false });
    if (typeof result !== "string") return;
    setSecondaryFolders((fs) => [...fs, result]);
  }

  function removeSecondaryFolder(index: number) {
    setSecondaryFolders((fs) => fs.filter((_, i) => i !== index));
  }

  function handleMachineChange(value: string) {
    setMachine(value);
    setFolder("");
    setSecondaryFolders([]);
    if (!nameTouched) setName("");
  }

  async function submit() {
    if (!folder || !name.trim()) return;
    const remoteHost = isRemote ? machine : undefined;
    const folders = secondaryFolders.length > 0 ? secondaryFolders : undefined;
    const id = await create({ name: name.trim(), folder, folders, agentId, remoteHost, launchDefaults });
    openWorkspace(id);
  }

  const liveIds = new Set(workspaces.map((w) => w.id));
  const workspaceById = new Map(workspaces.map((w) => [w.id, w]));
  const isFirstRun = workspaces.length === 0 && history.length === 0;

  return (
    <div className="flex h-full w-full items-stretch bg-background bg-grid">
      {/* ── Form panel ─────────────────────────────────────────────── */}
      <div className="flex min-w-0 flex-1 flex-col px-12 py-10">
        {/* Section label */}
        <p
          className="mb-1 font-mono text-[10px] font-medium tracking-[0.25em] uppercase"
          style={{ color: "var(--primary-dim)" }}
        >
          New workspace
        </p>
        <h2 className="mb-5 text-xl font-semibold tracking-tight">
          Configure &amp; launch
        </h2>

        <FirstRunHint show={isFirstRun} onOpenSettings={onOpenSettings} />

        <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
          <TabsList>
            <TabsTrigger value="workbench">Workbench</TabsTrigger>
            <TabsTrigger value="board">Board</TabsTrigger>
          </TabsList>

          <TabsContent value="workbench" className="flex justify-center">
            <div className="mt-5 w-full max-w-xs">
              <div className="flex flex-col gap-4">
                {/* Machine */}
                <FormRow label="MACHINE">
                  <Select value={machine} onValueChange={handleMachineChange}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={LOCAL}>
                        <span className="flex items-center gap-2">
                          <Monitor className="size-3.5" />
                          This machine
                        </span>
                      </SelectItem>
                      {sshHosts.map((h) => (
                        <SelectItem key={h.alias} value={h.alias}>
                          <span className="flex items-center gap-2">
                            <Server className="size-3.5" />
                            {h.alias}
                            {h.hostname && (
                              <span className="text-muted-foreground">({h.hostname})</span>
                            )}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {sshHostsStatus === "error" && (
                    <ErrorBanner
                      message="Failed to load remote machines — only this machine is available."
                      onDismiss={reloadSshHosts}
                    />
                  )}
                </FormRow>

                {/* Folder */}
                <FormRow label="FOLDER">
                  {isRemote ? (
                    <RemoteFolderPicker
                      host={machine}
                      value={folder}
                      onChange={handleFolderChange}
                    />
                  ) : (
                    <Button
                      variant="outline"
                      onClick={pickLocalFolder}
                      className="w-full justify-start gap-2"
                    >
                      <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                      {folder ? (
                        <span className="truncate font-mono text-xs">{folder}</span>
                      ) : (
                        <span className="text-muted-foreground">Pick folder…</span>
                      )}
                    </Button>
                  )}
                </FormRow>

                {/* Secondary folders — local-only; a multi-root workspace gets a
                    synthesized combined CLAUDE.md context on launch (see
                    lib/multiRootContext.ts). Not offered for remote/SSH machines. */}
                {!isRemote && (
                  <FormRow label="SECONDARY FOLDERS">
                    <SecondaryFoldersField
                      folders={secondaryFolders}
                      onAdd={() => void addSecondaryFolder()}
                      onRemove={removeSecondaryFolder}
                    />
                  </FormRow>
                )}

                {/* Name */}
                <FormRow label="NAME" htmlFor="workspace-name">
                  <Input
                    id="workspace-name"
                    value={name}
                    onChange={(e) => { setName(e.target.value); setNameTouched(true); }}
                    onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
                    placeholder="Workspace name"
                  />
                </FormRow>

                {/* Agent */}
                <FormRow label="AGENT">
                  <Select value={agentId} onValueChange={(v) => setAgentId(v as AgentId)}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <AgentPicker selectedId={agentId} />
                    </SelectContent>
                  </Select>
                </FormRow>

                <button
                  type="button"
                  onClick={() => setShowLaunch((v) => !v)}
                  className="text-left font-mono text-[10px] tracking-[0.2em] text-muted-foreground/60 uppercase hover:text-muted-foreground"
                >
                  {showLaunch ? "▾" : "▸"} Launch defaults (optional)
                </button>
                {showLaunch && <LaunchControls agentId={agentId} value={launchDefaults} onChange={setLaunchDefaults} />}

                <button
                  type="button"
                  disabled={!folder || !name.trim()}
                  onClick={submit}
                  className={cn(
                    "mt-2 h-9 w-full rounded border font-mono text-xs font-semibold tracking-widest uppercase transition-all",
                    "disabled:opacity-30 disabled:cursor-not-allowed",
                    "enabled:hover:brightness-110 enabled:active:translate-y-px",
                  )}
                  style={{
                    background: "var(--primary-glow)",
                    borderColor: "var(--primary-dim)",
                    color: "var(--primary)",
                  }}
                >
                  LAUNCH
                </button>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="board" className="flex min-h-0 flex-1 flex-col">
            <BoardDraftPanel />
          </TabsContent>
        </Tabs>
      </div>

      {/* ── Divider ─────────────────────────────────────────────────── */}
      <div className="w-px shrink-0 bg-border" />

      {/* ── Recent panel ────────────────────────────────────────────── */}
      <div className="flex w-68 shrink-0 flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 pt-6 pb-3">
          <p
            className="font-mono text-[9px] font-medium tracking-[0.25em] uppercase"
            style={{ color: "var(--primary-dim)" }}
          >
            Recent
          </p>
          {history.length > 0 && (
            <button
              type="button"
              onClick={clearHistory}
              className="font-mono text-[9px] tracking-[0.1em] text-muted-foreground/40 uppercase hover:text-foreground"
            >
              Clear
            </button>
          )}
        </div>

        <div className="mx-4 h-px bg-border" />

        <ul className="flex-1 overflow-y-auto py-2">
          {history.length === 0 ? (
            <li className="px-5 py-3 text-xs text-muted-foreground/40">
              No history yet.
            </li>
          ) : (
            history
              .filter((snap) => !(snap.type === "board" && !liveIds.has(snap.id)))
              .map((snap, i) => {
              const exists = liveIds.has(snap.id);
              return (
                <RecentCard
                  key={snap.id}
                  snapshot={snap}
                  exists={exists}
                  running={!!layouts[snap.id]}
                  pinned={workspaceById.get(snap.id)?.pinned}
                  index={i}
                  onOpen={() => {
                    if (exists) {
                      openWorkspace(snap.id);
                    } else if (snap.type !== "board") {
                      create({
                        name: snap.name,
                        folder: snap.folder,
                        agentId: snap.agentId,
                        remoteHost: snap.remoteHost,
                      }).then(openWorkspace);
                    }
                  }}
                  onDismiss={() => removeHistoryEntry(snap.id)}
                />
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
