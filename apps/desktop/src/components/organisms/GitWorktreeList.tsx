import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { parseError } from "@/lib/error";
import type { GitWorktreeInfo } from "@/lib/gitRepoInfo";
import { createGitWorktree, removeGitWorktree } from "@/lib/gitWorktrees";
import { createWorktreeWorkspace } from "@/lib/openFolderWorkspace";
import { deriveWorktreePath, isSameFolderPath } from "@/lib/worktreePath";
import { useConfirm } from "@/lib/useConfirm";
import { SCROLLABLE_LIST } from "@/lib/consoleStyles";
import { cn } from "@/lib/utils";
import { useWorkspaces } from "@/store/workspaces";
import { useProjects } from "@/store/projects";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  folder: string;
  remoteHost?: string;
  workspaceId: string;
  worktrees: GitWorktreeInfo[];
  /** Called after a successful create or remove, so the parent owning `worktrees` can re-read them. */
  onChanged?: () => void;
};

export function GitWorktreeList({ folder, remoteHost, workspaceId, worktrees, onChanged }: Props) {
  const [branch, setBranch] = useState("");
  // null = follow the branch name; a string = the user's own edit, kept as-is.
  const [pathOverride, setPathOverride] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  // `opening` drives the disabled button; the ref is the actual guard, set
  // synchronously so a second click (on any row) before the re-render lands
  // can't start another open.
  const openingRef = useRef(false);
  const { confirm, confirmDialogJsx } = useConfirm();
  const pathInputId = useId();
  const branchInputId = useId();
  const path = pathOverride ?? deriveWorktreePath(folder, branch);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating || !path.trim() || !branch.trim()) return;
    setCreating(true);
    try {
      await createGitWorktree(folder, path.trim(), branch.trim(), remoteHost);
      setBranch("");
      setPathOverride(null);
      onChanged?.();
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setCreating(false);
    }
  };

  const handleRemove = async (worktree: GitWorktreeInfo) => {
    const ok = await confirm({
      title: "Remove worktree?",
      description: worktree.path,
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;
    setRemoving(worktree.path);
    try {
      await removeGitWorktree(folder, worktree.path, remoteHost);
      onChanged?.();
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setRemoving(null);
    }
  };

  // Reuses a workspace already open on this folder (same host) rather than
  // stacking up duplicates; otherwise the worktree joins this workspace's
  // project and gets a fresh workspace with a session started in it.
  const handleOpenAsWorkspace = async (worktree: GitWorktreeInfo) => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(worktree.path);
    try {
      const workspaces = useWorkspaces.getState();
      const existing = workspaces.workspaces.find(
        (w) => isSameFolderPath(w.folder, worktree.path) && w.remoteHost === remoteHost,
      );
      if (existing) {
        workspaces.open(existing.id);
        return;
      }
      const projectId = workspaces.workspaces.find((w) => w.id === workspaceId)?.projectId;
      const project = useProjects.getState().projects.find((p) => p.id === projectId);
      if (!project) {
        toast.error("Couldn't find this workspace's project");
        return;
      }
      const id = await createWorktreeWorkspace(project, worktree, useProjects.getState().addFolder, workspaces.create);
      workspaces.open(id);
      workspaces.addSession(id);
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      openingRef.current = false;
      setOpening(null);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {worktrees.length === 0 ? (
        <p className="font-mono text-micro text-subtle-foreground">Nothing here yet.</p>
      ) : (
        <ul className={cn("flex flex-col gap-0.5", SCROLLABLE_LIST)}>
          {worktrees.map((worktree) => (
            <li key={worktree.path} className="flex items-center justify-between gap-2 px-1 py-0.5">
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-mono text-micro text-foreground">{worktree.path}</span>
                <span className="truncate font-mono text-micro text-subtle-foreground">
                  {worktree.branch ?? "(detached)"}
                  {worktree.isMain && " · main worktree"}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  aria-label={`Open ${worktree.path} as workspace`}
                  disabled={opening === worktree.path}
                  onClick={() => handleOpenAsWorkspace(worktree)}
                >
                  Open
                </Button>
                {!worktree.isMain && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="xs"
                    disabled={removing === worktree.path}
                    onClick={() => handleRemove(worktree)}
                  >
                    Remove
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={handleCreate} className="flex flex-col gap-1.5">
        <div className="flex flex-col gap-1">
          <Label htmlFor={branchInputId} className="font-mono text-micro text-subtle-foreground">
            Branch
          </Label>
          <Input
            id={branchInputId}
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            placeholder="feature/my-branch"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={pathInputId} className="font-mono text-micro text-subtle-foreground">
            Path
          </Label>
          <Input
            id={pathInputId}
            value={path}
            onChange={(e) => setPathOverride(e.target.value)}
            placeholder="../my-worktree"
          />
        </div>
        <Button type="submit" size="sm" disabled={creating || !path.trim() || !branch.trim()}>
          Create worktree
        </Button>
      </form>
      {confirmDialogJsx}
    </div>
  );
}
