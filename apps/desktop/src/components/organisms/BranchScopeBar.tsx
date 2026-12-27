import { BranchBasePicker } from "@/components/organisms/BranchBasePicker";
import type { BranchReview } from "@/lib/branchReview";
import { plural } from "@/lib/machineList";

type Props = { review: BranchReview; onBaseChosen: () => void };

function committedText({ commits }: { commits: number }, uncommitted: BranchReview["uncommitted"]): string {
  const committed = plural(commits, "commit");
  if (uncommitted === null) return `${committed}, uncommitted files not known`;
  return uncommitted.size > 0 ? `${committed}, ${plural(uncommitted.size, "file")} not committed` : committed;
}

/** Says what the Branch scope shows: a wrong base would show the wrong changes, so it is always named. */
export function BranchScopeBar({ review: { folder, remoteHost, base, uncommitted }, onBaseChosen }: Props) {
  if (!base?.base) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className="min-w-0 break-words">
          Everything on <strong className="font-mono font-semibold">{base.branch ?? "this commit"}</strong> since it left
        </span>
        <BranchBasePicker folder={folder} remoteHost={remoteHost} current={base} onChosen={onBaseChosen} />
      </div>
      {base.commit && (
        <span role="status" className="ml-auto font-mono text-subtle-foreground">
          {committedText(base, uncommitted)}
        </span>
      )}
    </div>
  );
}
