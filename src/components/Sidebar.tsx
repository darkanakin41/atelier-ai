import { useState } from "react";
import { Plus, Pencil, Trash2, Check, X, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { WorkspaceAvatar } from "@/components/atoms/WorkspaceAvatar";
import { cn } from "@/lib/utils";
import { useWorkspaces, type Workspace } from "@/store/workspaces";

type SidebarProps = {
  onNewWorkspace: () => void;
  width: number;
};

export function Sidebar({ onNewWorkspace, width }: SidebarProps) {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const layouts = useWorkspaces((s) => s.layouts);
  const openWorkspace = useWorkspaces((s) => s.open);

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
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={onNewWorkspace}
          title="New workspace (Ctrl+Shift+N)"
        >
          <Plus className="size-3" />
        </Button>
      </div>

      <div className="mx-3 h-px bg-border" />

      {/* Section header */}
      <div className="px-4 pt-3 pb-1">
        <span className="text-[9px] font-medium tracking-[0.2em] text-muted-foreground/50 uppercase">
          Workspaces
        </span>
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {workspaces.length === 0 ? (
          <p className="px-3 py-2 text-xs text-muted-foreground/50">
            No workspaces yet.
          </p>
        ) : (
          <ul className="flex flex-col">
            {workspaces.map((ws, i) => (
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
  const rename = useWorkspaces((s) => s.rename);
  const remove = useWorkspaces((s) => s.remove);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(workspace.name);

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
            if (e.key === "Enter") commit();
            if (e.key === "Escape") cancel();
          }}
          className="h-6 text-xs"
        />
        <Button variant="ghost" size="icon-xs" onClick={commit} title="Save">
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
            className={cn(
              "flex w-full items-center gap-2 border-l-2 px-3 py-2 text-left text-[13px] transition-colors",
              active
                ? "border-l-amber bg-amber/5 text-foreground"
                : "border-l-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
            style={active ? { borderLeftColor: "var(--amber)" } : undefined}
          >
            <WorkspaceAvatar name={workspace.name} running={running} />

            <span className="flex-1 truncate font-mono">{workspace.name}</span>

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
        <ContextMenuContent>
          <ContextMenuItem onClick={startEdit}>
            <Pencil className="size-3" />
            Rename
          </ContextMenuItem>
          <ContextMenuItem
            onClick={handleDelete}
            className="text-destructive focus:text-destructive"
          >
            <Trash2 className="size-3" />
            Delete
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </li>
  );
}
