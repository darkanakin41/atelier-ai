import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { parseError } from "@/lib/error";
import { readGitRepoInfo, type GitWorktreeInfo } from "@/lib/gitRepoInfo";
import { createGitWorktree, removeGitWorktree } from "@/lib/gitWorktrees";
import { useConfirm } from "@/lib/useConfirm";
import { SCROLLABLE_LIST } from "@/lib/consoleStyles";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  folder: string;
  remoteHost?: string;
  /** Called after a successful create or remove, so a parent showing the worktree count elsewhere can refresh it. */
  onChanged?: () => void;
};

export function GitWorktreeList({ folder, remoteHost, onChanged }: Props) {
  const [worktrees, setWorktrees] = useState<GitWorktreeInfo[]>([]);
  const [path, setPath] = useState("");
  const [branch, setBranch] = useState("");
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const { confirm, confirmDialogJsx } = useConfirm();
  const pathInputId = useId();
  const branchInputId = useId();

  useEffect(() => {
    let cancelled = false;
    setWorktrees([]);
    readGitRepoInfo(folder, remoteHost)
      .then((info) => {
        if (!cancelled) setWorktrees(info.worktrees);
      })
      .catch(() => {
        if (!cancelled) setWorktrees([]);
      });
    return () => {
      cancelled = true;
    };
  }, [folder, remoteHost]);

  const loadWorktrees = () => {
    readGitRepoInfo(folder, remoteHost)
      .then((info) => setWorktrees(info.worktrees))
      .catch(() => setWorktrees([]));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating || !path.trim() || !branch.trim()) return;
    setCreating(true);
    try {
      await createGitWorktree(folder, path.trim(), branch.trim(), remoteHost);
      setPath("");
      setBranch("");
      loadWorktrees();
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
      loadWorktrees();
      onChanged?.();
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setRemoving(null);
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
                </span>
              </div>
              <Button
                type="button"
                variant="destructive"
                size="xs"
                disabled={removing === worktree.path}
                onClick={() => handleRemove(worktree)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={handleCreate} className="flex flex-col gap-1.5">
        <div className="flex flex-col gap-1">
          <Label htmlFor={pathInputId} className="font-mono text-micro text-subtle-foreground">
            Path
          </Label>
          <Input
            id={pathInputId}
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="../my-worktree"
          />
        </div>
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
        <Button type="submit" size="sm" disabled={creating || !path.trim() || !branch.trim()}>
          Create worktree
        </Button>
      </form>
      {confirmDialogJsx}
    </div>
  );
}
