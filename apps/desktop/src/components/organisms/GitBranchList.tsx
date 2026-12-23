import { useCallback, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { parseError } from "@/lib/error";
import { checkoutGitBranch, listGitBranches, type GitBranch } from "@/lib/gitBranches";
import { SCROLLABLE_LIST } from "@/lib/consoleStyles";
import { createWorkspaceFromDraft } from "@/lib/openFolderWorkspace";
import type { GitCheckout } from "@/lib/runningAgents";
import { useAsyncList } from "@/lib/useAsyncList";
import { useWorkingAgentsConfirm } from "@/lib/useWorkingAgentsConfirm";
import { deriveWorktreePath, repoRootOf } from "@/lib/worktreePath";
import { useWorkspaces } from "@/store/workspaces";
import { Button } from "@/components/ui/button";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";

type Props = GitCheckout & {
  workspaceId: string;
  /** Called after a successful checkout or a new worktree, so a parent showing the current branch or the worktrees can refresh them. */
  onChanged?: () => void;
};

export function GitBranchList({ workspaceId, onChanged, ...checkout }: Props) {
  const { folder, remoteHost, repoPrefix, worktrees } = checkout;
  const [selected, setSelected] = useState<string | null>(null);
  const [checkingOut, setCheckingOut] = useState<string | null>(null);

  const load = useCallback(() => listGitBranches(folder, remoteHost), [folder, remoteHost]);
  const { data: branches, status, error, reload } = useAsyncList<GitBranch>(load, { deps: [folder, remoteHost] });
  const { confirmIfAgentsWork, confirmDialogJsx } = useWorkingAgentsConfirm(checkout);

  const openInWorktree = async (branch: string, repoRoot: string, path: string) => {
    const { workspaces, create, open } = useWorkspaces.getState();
    const workspace = workspaces.find((w) => w.id === workspaceId);
    if (!workspace) return;
    setCheckingOut(branch);
    try {
      const { agentId, projectId } = workspace;
      open(await createWorkspaceFromDraft({ folder, remoteHost, agentId, projectId, worktree: { branch, path, repoRoot } }, create));
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setCheckingOut(null);
      onChanged?.();
    }
  };

  const handleCheckout = async (branch: GitBranch) => {
    if (branch.isCurrent || checkingOut) return;
    const repoRoot = repoRootOf(folder, repoPrefix);
    const worktreePath = deriveWorktreePath(repoRoot, branch.name);
    const hasWorktree = worktrees.some((w) => w.branch === branch.name);
    const ok = await confirmIfAgentsWork({
      title: `Check out ${branch.name}?`,
      description: "Switching branches changes the files under them.",
      confirmLabel: "Check out anyway",
      // The worktree flow only knows local branches: it would start a remote one from HEAD.
      alternative:
        branch.isRemote || hasWorktree || !worktreePath
          ? undefined
          : { label: "Open in a worktree", onSelect: () => void openInWorktree(branch.name, repoRoot, worktreePath) },
    });
    if (!ok) return;
    setCheckingOut(branch.name);
    try {
      await checkoutGitBranch(folder, branch.name, remoteHost);
      reload();
      onChanged?.();
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setCheckingOut(null);
    }
  };

  if (status === "loading") {
    return <AsyncStatusIndicator status="loading" />;
  }

  if (status === "error") {
    return <AsyncStatusIndicator status="error" error={error} onRetry={reload} subject="branches" />;
  }

  if (branches.length === 0) {
    return <p className="font-mono text-xs text-subtle-foreground">Nothing here yet.</p>;
  }

  return (
    <>
      <ul className={cn("flex flex-col gap-0.5", SCROLLABLE_LIST)}>
        {branches.map((branch) => (
          <li
            key={branch.name}
            className={cn("flex items-center gap-1 rounded", !branch.isCurrent && "hover:bg-surface-2", selected === branch.name && "bg-surface-2")}
          >
            <button
              type="button"
              disabled={branch.isCurrent}
              aria-pressed={selected === branch.name}
              onClick={() => setSelected(branch.name)}
              className={cn(
                "min-w-0 flex-1 truncate rounded px-1 py-0.5 text-left font-mono text-xs focus-ring",
                branch.isCurrent ? "font-semibold text-foreground" : "text-subtle-foreground",
              )}
            >
              {branch.isCurrent ? "* " : ""}
              {branch.name}
            </button>
            {selected === branch.name && !branch.isCurrent && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={checkingOut !== null}
                onClick={() => void handleCheckout(branch)}
                title={`Check out ${branch.name}`}
              >
                {checkingOut === branch.name ? "Checking out…" : "Check out"}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {confirmDialogJsx}
    </>
  );
}
