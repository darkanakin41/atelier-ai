import { GitCompare } from "lucide-react";
import { cn } from "@/lib/utils";
import { Chip } from "@/components/atoms/Chip";
import { StatusBarSessionStats } from "@/components/atoms/StatusBarSessionStats";
import { UsageWarningBadge } from "@/components/molecules/UsageWarningBadge";
import { formatAdded, type DiffStat } from "@/lib/gitDiff";
import type { UsageIndicator } from "@/lib/useUsageWarning";
import type { SessionStats } from "@/lib/sessionStats";

export type StatusBarChanges = DiffStat & { files: number };

type StatusBarProps = {
  sessionCount: number;
  activeModel?: string;
  activeIdentity?: string;
  // The focused pane's transcript stats (see store/sessionStats.ts); absent
  // for non-Claude panes or before the first turn.
  sessionStats?: SessionStats | null;
  sessionWorking?: boolean;
  // Rich context for the active workspace — all optional so the bar still
  // renders in the no-workspace fallback.
  workspaceName?: string;
  changes?: StatusBarChanges;
  onOpenChanges?: () => void;
  cwd?: string;
  blockedCount?: number;
  onOpenAttention?: () => void;
  usageWarning?: UsageIndicator;
  onOpenUsage?: () => void;
  // Visually hides the bar (and removes it from the a11y tree) while an
  // overlay covers the workspace, without unmounting it — unmounting would
  // change the flex column's child count and reflow/resize the terminal
  // area (and its live PTYs) mounted behind the overlay (#370).
  hidden?: boolean;
  version?: string;
  onOpenChangelog?: () => void;
};

export function StatusBar({
  sessionCount,
  activeModel,
  activeIdentity,
  sessionStats,
  sessionWorking = false,
  workspaceName,
  changes,
  onOpenChanges,
  cwd,
  blockedCount = 0,
  onOpenAttention,
  usageWarning,
  onOpenUsage,
  hidden = false,
  version,
  onOpenChangelog,
}: StatusBarProps) {
  const modelLabel = activeModel ? `model: ${activeModel}` : null;
  const changesLabel = changes && changes.files > 0
    ? `${changes.files} change${changes.files === 1 ? "" : "s"}`
    : null;

  return (
    <div
      className={cn(
        "flex h-6 items-center gap-3 border-t border-border/50 bg-surface-1 px-3 font-mono text-xs text-muted-foreground select-none",
        hidden && "invisible",
      )}
      aria-hidden={hidden}
    >
      <span className="shrink-0">
        {sessionCount} session{sessionCount !== 1 ? "s" : ""}
      </span>
      {workspaceName && (
        <span className="min-w-0 max-w-[18ch] truncate text-foreground" title={workspaceName}>
          {workspaceName}
        </span>
      )}
      {activeIdentity && (
        <Chip tone="info" variant="outline" className="shrink-0">
          {activeIdentity}
        </Chip>
      )}
      {changesLabel && (
        <button
          type="button"
          onClick={onOpenChanges}
          disabled={!onOpenChanges}
          title={`${changesLabel} · ${formatAdded(changes!)} −${changes!.removed}`}
          className="flex shrink-0 items-center gap-1 rounded px-1 transition-colors hover:bg-surface-2 hover:text-foreground focus-ring disabled:hover:bg-transparent"
        >
          <GitCompare className="size-3" aria-hidden="true" />
          <span>{changesLabel}</span>
          <span className="text-pulse">{formatAdded(changes!)}</span>
          <span className="text-destructive">−{changes!.removed}</span>
        </button>
      )}
      {blockedCount > 0 && (
        <button
          type="button"
          onClick={onOpenAttention}
          disabled={!onOpenAttention}
          className="shrink-0 font-semibold text-signal-amber transition-colors hover:underline focus-ring disabled:hover:no-underline"
        >
          {blockedCount} blocked
        </button>
      )}
      {cwd && (
        <span className="min-w-0 flex-1 truncate text-subtle-foreground" title={cwd}>
          {cwd}
        </span>
      )}
      <span className="min-w-0 shrink-0 truncate text-center" title={modelLabel ?? undefined}>
        {modelLabel}
      </span>
      {!cwd && <span className="flex-1" aria-hidden="true" />}
      {sessionStats && <StatusBarSessionStats stats={sessionStats} working={sessionWorking} />}
      {usageWarning && <UsageWarningBadge indicator={usageWarning} onClick={onOpenUsage} />}
      {version && (
        <button
          type="button"
          onClick={onOpenChangelog}
          title="Open the changelog"
          className="text-subtle-foreground hover:text-foreground hover:underline"
        >
          v{version}
        </button>
      )}
    </div>
  );
}
