import { Chip } from "@/components/atoms/Chip";
import type { GitRepoInfo } from "@/lib/gitRepoInfo";
import { revealWorkspacePanelTab } from "@/lib/workspacePanelTab";
import { cn } from "@/lib/utils";

type Props = {
  info: GitRepoInfo;
  // The workspace backed by this folder and the folder itself — both
  // required for the badge to become clickable, since opening the workspace
  // needs the id and scoping the Git Panel to this folder (for a multi-root
  // workspace) needs the path.
  workspaceId?: string;
  folder?: string;
  onOpenWorkspace?: (id: string) => void;
};

/** Branch + dirty-file-count badge for a project folder that's a git repo. Silent when it isn't. */
export function GitRepoBadge({ info, workspaceId, folder, onOpenWorkspace }: Props) {
  if (!info.isRepo) return null;

  const chips = (
    <>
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
    </>
  );

  if (!workspaceId || !folder || !onOpenWorkspace || (!info.branch && info.dirtyCount === 0)) {
    return <span className="flex shrink-0 items-center gap-1">{chips}</span>;
  }

  return (
    <button
      type="button"
      onClick={() => {
        revealWorkspacePanelTab(workspaceId, "files", folder);
        onOpenWorkspace(workspaceId);
      }}
      aria-label="Open workspace and jump to the Git Panel"
      className={cn(
        "flex shrink-0 items-center gap-1 rounded-full outline-none",
        "focus-visible:ring-1 focus-visible:ring-ring",
      )}
    >
      {chips}
    </button>
  );
}
