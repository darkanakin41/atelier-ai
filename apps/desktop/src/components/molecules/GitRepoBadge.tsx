import { Chip } from "@/components/atoms/Chip";
import type { GitRepoInfo } from "@/lib/gitRepoInfo";

/** Branch + dirty-file-count badge for a project folder that's a git repo. Silent when it isn't. */
export function GitRepoBadge({ info }: { info: GitRepoInfo }) {
  if (!info.isRepo) return null;

  return (
    <span className="flex shrink-0 items-center gap-1">
      {info.branch && (
        <Chip tone="muted" variant="outline" size="2xs" className="font-mono" title={`Branch: ${info.branch}`}>
          {info.branch}
        </Chip>
      )}
      {info.dirtyCount > 0 && (
        <Chip
          tone="warning"
          variant="outline"
          size="2xs"
          className="font-mono"
          title={`${info.dirtyCount} uncommitted file${info.dirtyCount === 1 ? "" : "s"}`}
        >
          {info.dirtyCount}
        </Chip>
      )}
    </span>
  );
}
