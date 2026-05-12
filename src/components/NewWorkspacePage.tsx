import { useState, useEffect } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { Folder, Monitor, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RemoteFolderPicker } from "@/components/RemoteFolderPicker";
import { StatusDot } from "@/components/atoms/StatusDot";
import { AGENTS, type AgentId, type SshHost } from "@/lib/agents";
import { useWorkspaces, type WorkspaceSnapshot } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { cn } from "@/lib/utils";

const LOCAL = "__local__";

function basename(path: string): string {
  const normalized = path.replace(/[/\\]+$/, "");
  const parts = normalized.split(/[/\\]/);
  return parts[parts.length - 1] ?? "";
}

export function NewWorkspacePage() {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const history = useWorkspaces((s) => s.history);
  const layouts = useWorkspaces((s) => s.layouts);
  const create = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);

  const defaultAgentId = useSettings((s) => s.defaultAgentId);

  const [sshHosts, setSshHosts] = useState<SshHost[]>([]);
  const [machine, setMachine] = useState<string>(LOCAL);
  const [folder, setFolder] = useState<string>("");
  const [name, setName] = useState<string>("");
  const [agentId, setAgentId] = useState<AgentId>(defaultAgentId);
  const [nameTouched, setNameTouched] = useState(false);

  useEffect(() => {
    invoke<SshHost[]>("read_ssh_hosts")
      .then(setSshHosts)
      .catch(() => setSshHosts([]));
  }, []);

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

  function handleMachineChange(value: string) {
    setMachine(value);
    setFolder("");
    if (!nameTouched) setName("");
  }

  async function submit() {
    if (!folder || !name.trim()) return;
    const remoteHost = isRemote ? machine : undefined;
    const id = await create({ name: name.trim(), folder, agentId, remoteHost });
    openWorkspace(id);
  }

  const liveIds = new Set(workspaces.map((w) => w.id));

  return (
    <div className="flex h-full w-full items-stretch bg-background bg-grid">
      {/* ── Form panel ─────────────────────────────────────────────── */}
      <div className="flex flex-1 flex-col items-center justify-center px-12 py-10">
        <div className="w-full max-w-xs">
          {/* Section label */}
          <p
            className="mb-1 font-mono text-[10px] font-medium tracking-[0.25em] uppercase"
            style={{ color: "var(--amber-dim)" }}
          >
            New workspace
          </p>
          <h2 className="mb-7 text-xl font-semibold tracking-tight">
            Configure &amp; launch
          </h2>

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

            {/* Name */}
            <FormRow label="NAME">
              <Input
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
                  {Object.entries(AGENTS).map(([id, def]) => (
                    <SelectItem key={id} value={id}>
                      {def.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormRow>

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
                background: "var(--amber-glow)",
                borderColor: "var(--amber-dim)",
                color: "var(--amber)",
              }}
            >
              LAUNCH
            </button>
          </div>
        </div>
      </div>

      {/* ── Divider ─────────────────────────────────────────────────── */}
      <div className="w-px shrink-0 bg-border" />

      {/* ── Recent panel ────────────────────────────────────────────── */}
      <div className="flex w-68 shrink-0 flex-col overflow-hidden">
        <div className="px-5 pt-6 pb-3">
          <p
            className="font-mono text-[9px] font-medium tracking-[0.25em] uppercase"
            style={{ color: "var(--amber-dim)" }}
          >
            Recent
          </p>
        </div>

        <div className="mx-4 h-px bg-border" />

        <ul className="flex-1 overflow-y-auto py-2">
          {history.length === 0 ? (
            <li className="px-5 py-3 text-xs text-muted-foreground/40">
              No history yet.
            </li>
          ) : (
            history.map((snap, i) => {
              const exists = liveIds.has(snap.id);
              return (
                <RecentCard
                  key={snap.id}
                  snapshot={snap}
                  exists={exists}
                  running={!!layouts[snap.id]}
                  index={i}
                  onOpen={() => {
                    if (exists) {
                      openWorkspace(snap.id);
                    } else {
                      create({
                        name: snap.name,
                        folder: snap.folder,
                        agentId: snap.agentId,
                        remoteHost: snap.remoteHost,
                      }).then(openWorkspace);
                    }
                  }}
                />
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}

/* ── Sub-components ──────────────────────────────────────────────────── */

function FormRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
        {label}
      </Label>
      {children}
    </div>
  );
}

type RecentCardProps = {
  snapshot: WorkspaceSnapshot;
  exists: boolean;
  running: boolean;
  index: number;
  onOpen: () => void;
};

function RecentCard({ snapshot, exists, running, index, onOpen }: RecentCardProps) {
  return (
    <li
      className="animate-slide-up"
      style={{ animationDelay: `${index * 35}ms` }}
    >
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "group relative flex w-full flex-col border-l-2 px-4 py-2.5 text-left transition-colors",
          "hover:bg-muted/40",
          running
            ? "border-l-transparent hover:border-l-current"
            : "border-l-transparent",
          !exists && "opacity-50",
        )}
        style={running ? { borderLeftColor: "var(--pulse)" } : undefined}
      >
        <div className="flex items-center gap-2">
          <StatusDot status={running ? "running" : exists ? "idle" : "exited"} />
          <span className={cn(
            "flex-1 truncate font-mono text-xs font-medium",
            !exists && "line-through decoration-muted-foreground/40",
          )}>
            {snapshot.name}
          </span>
          {snapshot.remoteHost && (
            <span title={snapshot.remoteHost}>
              <Server className="size-2.5 text-muted-foreground/35" />
            </span>
          )}
        </div>
        <span className="mt-0.5 truncate pl-3.5 font-mono text-[10px] text-muted-foreground/40">
          {snapshot.folder}
        </span>
      </button>
    </li>
  );
}
