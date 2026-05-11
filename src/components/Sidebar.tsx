import { useState } from "react";
import { Plus, Pencil, Trash2, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useWorkspaces, type Workspace } from "@/store/workspaces";

type SidebarProps = {
  onNewWorkspace: () => void;
};

export function Sidebar({ onNewWorkspace }: SidebarProps) {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const layouts = useWorkspaces((s) => s.layouts);
  const openWorkspace = useWorkspaces((s) => s.open);

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-border bg-muted/20">
      <div className="flex items-center justify-between px-3 py-3">
        <h2 className="text-sm font-medium">Workspaces</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onNewWorkspace}
          title="New workspace (Ctrl+Shift+N)"
        >
          <Plus className="size-4" />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {workspaces.length === 0 ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">
            No workspaces yet. Click + to create one.
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {workspaces.map((ws) => (
              <WorkspaceRow
                key={ws.id}
                workspace={ws}
                active={ws.id === activeId}
                sessionCount={layouts[ws.id]?.sessions.length ?? 0}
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
  onOpen: () => void;
};

function WorkspaceRow({ workspace, active, sessionCount, onOpen }: RowProps) {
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
    if (next && next !== workspace.name) {
      await rename(workspace.id, next);
    }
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
      <li className="flex items-center gap-1 rounded-md bg-accent/40 px-2 py-1">
        <Input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") cancel();
          }}
          className="h-7 text-sm"
        />
        <Button variant="ghost" size="icon-sm" onClick={commit} title="Save">
          <Check className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={cancel} title="Cancel">
          <X className="size-3.5" />
        </Button>
      </li>
    );
  }

  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
          active
            ? "bg-accent text-accent-foreground"
            : "hover:bg-accent/50 text-foreground/80",
        )}
      >
        <span
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            running ? "bg-emerald-500" : "bg-muted-foreground/30",
          )}
          aria-label={running ? "running" : "idle"}
        />
        <span className="flex-1 truncate">{workspace.name}</span>
        {workspace.remoteHost && (
          <span className="font-mono text-[10px] text-muted-foreground/60" title={workspace.remoteHost}>
            {workspace.remoteHost}
          </span>
        )}
        {sessionCount > 1 && (
          <span className="mr-1 rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground">
            {sessionCount}
          </span>
        )}
        <span className="ml-auto hidden items-center gap-0.5 group-hover:flex">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={startEdit}
            title="Rename"
            className="size-6"
          >
            <Pencil className="size-3" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={handleDelete}
            title="Delete"
            className="size-6"
          >
            <Trash2 className="size-3" />
          </Button>
        </span>
      </button>
    </li>
  );
}
