import { useCallback, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { parseError } from "@/lib/error";
import { checkoutGitBranch, listGitBranches, type GitBranch } from "@/lib/gitBranches";
import { SCROLLABLE_LIST } from "@/lib/consoleStyles";
import { useAsyncList } from "@/lib/useAsyncList";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";

type Props = {
  folder: string;
  remoteHost?: string;
  /** Called after a successful checkout, so a parent showing the current branch elsewhere can refresh it. */
  onCheckedOut?: () => void;
};

export function GitBranchList({ folder, remoteHost, onCheckedOut }: Props) {
  const [checkingOut, setCheckingOut] = useState<string | null>(null);

  const load = useCallback(() => listGitBranches(folder, remoteHost), [folder, remoteHost]);
  const { data: branches, status, error, reload } = useAsyncList<GitBranch>(load, { deps: [folder, remoteHost] });

  const handleCheckout = async (branch: GitBranch) => {
    if (branch.isCurrent || checkingOut) return;
    setCheckingOut(branch.name);
    try {
      await checkoutGitBranch(folder, branch.name, remoteHost);
      reload();
      onCheckedOut?.();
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
    return <AsyncStatusIndicator status="error" error={error} onRetry={reload} />;
  }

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
