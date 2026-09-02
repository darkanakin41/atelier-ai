import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { parseError } from "@/lib/error";
import { checkoutGitBranch, listGitBranches, type GitBranch } from "@/lib/gitBranches";
import { SCROLLABLE_LIST } from "@/lib/consoleStyles";

type Props = {
  folder: string;
  remoteHost?: string;
  /** Called after a successful checkout, so a parent showing the current branch elsewhere can refresh it. */
  onCheckedOut?: () => void;
};

export function GitBranchList({ folder, remoteHost, onCheckedOut }: Props) {
  const [branches, setBranches] = useState<GitBranch[]>([]);
  const [checkingOut, setCheckingOut] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listGitBranches(folder, remoteHost)
      .then((result) => {
        if (!cancelled) setBranches(result);
      })
      .catch(() => {
        if (!cancelled) setBranches([]);
      });
    return () => {
      cancelled = true;
    };
  }, [folder, remoteHost]);

  const handleCheckout = async (branch: GitBranch) => {
    if (branch.isCurrent || checkingOut) return;
    setCheckingOut(branch.name);
    try {
      await checkoutGitBranch(folder, branch.name, remoteHost);
      const result = await listGitBranches(folder, remoteHost);
      setBranches(result);
      onCheckedOut?.();
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setCheckingOut(null);
    }
  };

  if (branches.length === 0) {
    return <p className="font-mono text-micro text-subtle-foreground">Nothing here yet.</p>;
  }

  return (
    <ul className={cn("flex flex-col gap-0.5", SCROLLABLE_LIST)}>
      {branches.map((branch) => (
        <li key={branch.name}>
          <button
            type="button"
            disabled={branch.isCurrent || checkingOut === branch.name}
            onClick={() => handleCheckout(branch)}
            className={cn(
              "w-full truncate rounded px-1 py-0.5 text-left font-mono text-micro",
              branch.isCurrent
                ? "font-semibold text-foreground"
                : "text-subtle-foreground hover:bg-surface-2 disabled:opacity-60",
            )}
          >
            {branch.isCurrent ? "* " : ""}
            {branch.name}
          </button>
        </li>
      ))}
    </ul>
  );
}
