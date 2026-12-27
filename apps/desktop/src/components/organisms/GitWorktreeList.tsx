import { useRef, useState } from "react";
import { toast } from "sonner";
import { parseError } from "@/lib/error";
import { readIgnoredFiles } from "@/lib/finishWorktree";
import type { GitWorktreeInfo } from "@/lib/gitRepoInfo";
import { createGitWorktree, removeGitWorktree } from "@/lib/gitWorktrees";
import { createWorktreeWorkspace } from "@/lib/openFolderWorkspace";
import { isSameFolderPath, repoRootOf, resolveWorktreePath, worktreePathError } from "@/lib/worktreePath";
import { useWorktreeDraft } from "@/lib/useWorktreeDraft";
import { useConfirm } from "@/lib/useConfirm";
import { SCROLLABLE_LIST } from "@/lib/consoleStyles";
import { cn } from "@/lib/utils";
import { useWorkspaces } from "@/store/workspaces";
import { useProjects } from "@/store/projects";
import { Button } from "@/components/ui/button";
import { IgnoredFilesWarning } from "@/components/molecules/IgnoredFilesWarning";
import { WorktreeFields } from "@/components/molecules/WorktreeFields";
import { ButtonWithReason } from "@/components/molecules/ButtonWithReason";

type Props = {
  folder: string;
  remoteHost?: string;
  workspaceId: string;
  worktrees: GitWorktreeInfo[];
  /** GitRepoInfo.repoPrefix: where `folder` sits inside the repo, so new worktrees land beside the repo root. */
  repoPrefix: string;
  /** Called after a successful create or remove, so the parent owning `worktrees` can re-read them. */
  onChanged?: () => void;
};

export function GitWorktreeList({ folder, remoteHost, workspaceId, worktrees, repoPrefix, onChanged }: Props) {
  const repoRoot = repoRootOf(folder, repoPrefix);
  const draft = useWorktreeDraft(repoRoot);
  const { branch, path } = draft;
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  // `opening` drives the disabled button; the ref is the actual guard, set
  // synchronously so a second click (on any row) before the re-render lands
  // can't start another open.
  const openingRef = useRef(false);
  const { confirm, confirmDialogJsx } = useConfirm();

  const pathError = worktreePathError(path.trim(), remoteHost);
  const cannotCreate = creating || !path.trim() || !branch.trim() || !!pathError;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cannotCreate) return;
    setCreating(true);
    try {
      await createGitWorktree(folder, resolveWorktreePath(repoRoot, path.trim()), branch.trim(), remoteHost);
      draft.reset();
      onChanged?.();
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setCreating(false);
    }
  };

  const handleRemove = async (worktree: GitWorktreeInfo) => {
    setRemoving(worktree.path);
    const ignored = await readIgnoredFiles(worktree.path, remoteHost).catch(() => null);
    setRemoving(null);
    const ok = await confirm({
      title: "Remove worktree?",
      description: worktree.path,
      details: <IgnoredFilesWarning ignored={ignored} />,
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
  // project and gets a fresh workspace. `launch` also starts an agent in it.
  const handleOpenAsWorkspace = async (worktree: GitWorktreeInfo, launch: boolean) => {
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
        if (launch) workspaces.addSession(existing.id);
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
      if (launch) workspaces.addSession(id);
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
        <p className="font-mono text-xs text-subtle-foreground">Nothing here yet.</p>
      ) : (
        <ul className={cn("flex flex-col gap-0.5", SCROLLABLE_LIST)}>
          {worktrees.map((worktree) => (
            <li key={worktree.path} className="flex items-center justify-between gap-2 px-1 py-0.5">
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-mono text-xs text-foreground">{worktree.path}</span>
                <span className="truncate font-mono text-xs text-subtle-foreground">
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
                  onClick={() => handleOpenAsWorkspace(worktree, false)}
                >
                  Open
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  aria-label={`Launch agent in ${worktree.path}`}
                  disabled={opening === worktree.path}
                  onClick={() => handleOpenAsWorkspace(worktree, true)}
                >
                  Launch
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
        <WorktreeFields
          branch={branch}
          path={path}
          onBranchChange={draft.setBranch}
          onPathChange={draft.setPath}
        />
        <ButtonWithReason type="submit" size="sm" disabled={cannotCreate} disabledReason={pathError}>
          Create worktree
        </ButtonWithReason>
      </form>
      {confirmDialogJsx}
    </div>
  );
}
