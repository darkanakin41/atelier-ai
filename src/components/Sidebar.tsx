import { useState } from "react";
import { Plus, Pencil, Trash2, Check, X, Server, PanelLeftClose, PanelLeftOpen, Bot, Upload, Download, Search } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { save, open as openDialog } from "@tauri-apps/plugin-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { WorkspaceAvatar } from "@/components/atoms/WorkspaceAvatar";
import { cn } from "@/lib/utils";
import { AGENTS, type AgentId } from "@/lib/agents";
import { formatRelativeTime } from "@/lib/time";
import { useWorkspaces, type Workspace } from "@/store/workspaces";

const WORKSPACE_FILE_FILTER = { name: "Atelier Workspace", extensions: ["json"] };

type SidebarProps = {
  onNewWorkspace: () => void;
  width: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
};

export function Sidebar({ onNewWorkspace, width, collapsed, onToggleCollapse }: SidebarProps) {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const layouts = useWorkspaces((s) => s.layouts);
  const openWorkspace = useWorkspaces((s) => s.open);
  const [filter, setFilter] = useState("");

  const sortedWorkspaces = [...workspaces].sort(
    (a, b) => (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt),
  );
  const q = filter.toLowerCase();
  const visibleWorkspaces = q
    ? sortedWorkspaces.filter((ws) => ws.name.toLowerCase().includes(q))
    : sortedWorkspaces;

  if (collapsed) {
    return (
      <aside
        className="flex h-full shrink-0 flex-col items-center gap-1 bg-card py-2"
        style={{ width }}
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Expand sidebar"
          className="rounded p-1.5 text-muted-foreground/50 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <PanelLeftOpen className="size-3.5" />
        </button>

        <div className="w-6 h-px bg-border my-0.5" />

        <button
          type="button"
          onClick={onNewWorkspace}
          title="New workspace (Ctrl+Shift+N)"
          className="rounded p-1.5 text-muted-foreground/50 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Plus className="size-3.5" />
        </button>

        {sortedWorkspaces.map((ws) => {
          const running = (layouts[ws.id]?.sessions.length ?? 0) > 0;
          const active = ws.id === activeId;
          return (
            <ContextMenu key={ws.id}>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  onClick={() => openWorkspace(ws.id)}
                  title={ws.name}
                  className={cn(
                    "rounded p-1 transition-colors",
                    active ? "bg-amber/10" : "hover:bg-muted/60",
                  )}
                >
                  <WorkspaceAvatar name={ws.name} running={running} />
                </button>
              </ContextMenuTrigger>
              <WorkspaceContextMenu workspace={ws} />
            </ContextMenu>
          );
        })}
      </aside>
    );
  }

  return (
    <aside className="flex h-full shrink-0 flex-col bg-card" style={{ width }}>
      {/* Wordmark */}
      <div className="flex items-center justify-between px-4 pt-4 pb-3">
        <span className="flex items-center gap-2">
          <span
            className="font-mono text-[11px] font-semibold tracking-[0.3em] uppercase"
            style={{ color: "var(--amber)" }}
          >
            ATELIER
          </span>
          {import.meta.env.DEV && (
            <span
              className="rounded px-1 font-mono text-[8px] font-semibold tracking-[0.15em] uppercase"
              style={{ background: "var(--amber-glow)", color: "var(--amber)" }}
            >
              DEV
            </span>
          )}
        </span>
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon-xs" onClick={onNewWorkspace} title="New workspace (Ctrl+Shift+N)">
            <Plus className="size-3" />
          </Button>
          <ImportWorkspaceButton />
          <Button variant="ghost" size="icon-xs" onClick={onToggleCollapse} title="Collapse sidebar">
            <PanelLeftClose className="size-3" />
          </Button>
        </div>
      </div>

      <div className="mx-3 h-px bg-border" />

      {/* Section header */}
      <div className="px-4 pt-3 pb-1">
        <span className="text-[9px] font-medium tracking-[0.2em] text-muted-foreground/50 uppercase">
          Workspaces
        </span>
      </div>

      {/* Filter — shown once there are enough workspaces to warrant it */}
      {workspaces.length > 3 && (
        <div className="px-3 pb-1">
          <div className="flex items-center gap-1.5 rounded border border-border bg-muted/20 px-2 py-1">
            <Search className="size-2.5 shrink-0 text-muted-foreground/30" />
            <input
              id="workspace-filter"
              aria-label="Filter workspaces"
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter…"
              className="min-w-0 flex-1 bg-transparent font-mono text-[10px] text-foreground outline-none placeholder:text-muted-foreground/30"
            />
          </div>
        </div>
      )}

      {/* List */}
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {workspaces.length === 0 ? (
          <p className="px-3 py-2 text-xs text-muted-foreground/50">
            No workspaces yet.
          </p>
        ) : visibleWorkspaces.length === 0 ? (
          <p className="px-3 py-2 font-mono text-[10px] text-muted-foreground/30">No matches.</p>
        ) : (
          <ul
            className="flex flex-col"
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              e.preventDefault();
              const items = Array.from(
                e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-ws-btn]"),
              );
              const idx = items.indexOf(document.activeElement as HTMLButtonElement);
              const next = e.key === "ArrowDown"
                ? items[(idx + 1) % items.length]
                : items[(idx - 1 + items.length) % items.length];
              next?.focus();
            }}
          >
            {visibleWorkspaces.map((ws, i) => (
              <WorkspaceRow
                key={ws.id}
                workspace={ws}
                active={ws.id === activeId}
                sessionCount={layouts[ws.id]?.sessions.length ?? 0}
                style={{ animationDelay: `${i * 30}ms` }}
                onOpen={() => openWorkspace(ws.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}

type RowProps = {
  workspace: Workspace;
  active: boolean;
  sessionCount: number;
  style?: React.CSSProperties;
  onOpen: () => void;
};

function WorkspaceRow({ workspace, active, sessionCount, style, onOpen }: RowProps) {
  const running = sessionCount > 0;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(workspace.name);
  const rename = useWorkspaces((s) => s.rename);
  const remove = useWorkspaces((s) => s.remove);

  function startEdit(e: React.MouseEvent) {
    e.stopPropagation();
    setDraft(workspace.name);
    setEditing(true);
  }

  async function commit() {
    const next = draft.trim();
    if (next && next !== workspace.name) await rename(workspace.id, next);
    setEditing(false);
  }

  function cancel() {
    setDraft(workspace.name);
    setEditing(false);
  }

  async function handleDelete(e: React.MouseEvent) {
    e.stopPropagation();
    await remove(workspace.id);
  }

  if (editing) {
    return (
      <li className="flex items-center gap-1 px-1 py-0.5">
        <Input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void commit();
            if (e.key === "Escape") cancel();
          }}
          className="h-6 text-xs"
        />
        <Button variant="ghost" size="icon-xs" onClick={() => void commit()} title="Save">
          <Check className="size-3" />
        </Button>
        <Button variant="ghost" size="icon-xs" onClick={cancel} title="Cancel">
          <X className="size-3" />
        </Button>
      </li>
    );
  }

  return (
    <li className="animate-slide-up" style={style}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            onClick={onOpen}
            data-ws-btn
            className={cn(
              "flex w-full items-center gap-2 border-l-2 px-3 py-2 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              active
                ? "border-l-amber bg-amber/5 text-foreground"
                : "border-l-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
            style={active ? { borderLeftColor: "var(--amber)" } : undefined}
          >
            <WorkspaceAvatar name={workspace.name} running={running} />

            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-mono text-[13px]">{workspace.name}</span>
              <span className="truncate font-mono text-[8px] text-muted-foreground/30">
                {AGENTS[workspace.agentId]?.label ?? workspace.agentId}
                {workspace.lastOpenedAt ? ` · ${formatRelativeTime(workspace.lastOpenedAt)}` : ""}
              </span>
            </div>

            {workspace.remoteHost && (
              <span title={workspace.remoteHost}>
                <Server className="size-2.5 text-muted-foreground/40" />
              </span>
            )}

            {sessionCount > 1 && (
              <span
                className="rounded px-1 font-mono text-[9px]"
                style={{ background: "var(--amber-glow)", color: "var(--amber)" }}
              >
                {sessionCount}
              </span>
            )}
          </button>
        </ContextMenuTrigger>
        <WorkspaceContextMenu
          workspace={workspace}
          onRename={startEdit}
          onDelete={handleDelete}
        />
      </ContextMenu>
    </li>
  );
}

type ContextMenuProps = {
  workspace: Workspace;
  onRename?: (e: React.MouseEvent) => void;
  onDelete?: (e: React.MouseEvent) => void;
};

function WorkspaceContextMenu({ workspace, onRename, onDelete }: ContextMenuProps) {
  const updateAgent = useWorkspaces((s) => s.updateAgent);

  async function handleExport() {
    const exportObj = {
      version: 1,
      name: workspace.name,
      folder: workspace.folder,
      agentId: workspace.agentId,
      remoteHost: workspace.remoteHost ?? null,
      env: workspace.env ?? {},
    };
    const path = await save({
      defaultPath: `${workspace.name}.atelier.json`,
      filters: [WORKSPACE_FILE_FILTER],
    });
    if (!path) return;
    await invoke("write_text_file", { path, content: JSON.stringify(exportObj, null, 2) });
  }

  return (
    <ContextMenuContent>
      {onRename && (
        <ContextMenuItem onClick={onRename}>
          <Pencil className="size-3" />
          Rename
        </ContextMenuItem>
      )}

      <ContextMenuSub>
        <ContextMenuSubTrigger>
          <Bot className="size-3" />
          Agent
        </ContextMenuSubTrigger>
        <ContextMenuSubContent>
          {Object.entries(AGENTS).map(([id, def]) => (
            <ContextMenuItem
              key={id}
              onClick={() => void updateAgent(workspace.id, id as AgentId)}
            >
              {id === workspace.agentId && <Check className="size-3" />}
              <span className={id !== workspace.agentId ? "pl-[15px]" : ""}>{def.label}</span>
            </ContextMenuItem>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>

      <ContextMenuItem onClick={() => void handleExport()}>
        <Download className="size-3" />
        Export…
      </ContextMenuItem>

      {onDelete && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem
            onClick={onDelete}
            className="text-destructive focus:text-destructive"
          >
            <Trash2 className="size-3" />
            Delete
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  );
}

function ImportWorkspaceButton() {
  const create = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);

  async function handleImport() {
    const path = await openDialog({ filters: [WORKSPACE_FILE_FILTER] });
    if (!path || typeof path !== "string") return;
    const raw = await invoke<string>("local_read_file", { path });
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      console.error("Failed to parse workspace file", path);
      return;
    }
    if (
      typeof data !== "object" ||
      data === null ||
      (data as Record<string, unknown>).version !== 1 ||
      typeof (data as Record<string, unknown>).name !== "string" ||
      typeof (data as Record<string, unknown>).folder !== "string"
    ) {
      console.error("Invalid workspace file", data);
      return;
    }
    const { name, folder, agentId, remoteHost, env } = data as {
      name: string;
      folder: string;
      agentId: AgentId;
      remoteHost?: string | null;
      env?: Record<string, string> | null;
    };
    const id = await create({
      name,
      folder,
      agentId,
      remoteHost: remoteHost ?? undefined,
      env: env ?? undefined,
    });
    openWorkspace(id);
  }

  return (
    <Button variant="ghost" size="icon-xs" onClick={() => void handleImport()} title="Import workspace">
      <Upload className="size-3" />
    </Button>
  );
}
