import { cn } from "@/lib/utils";
import { Chip } from "@/components/atoms/Chip";
import { StatusBarSessionStats } from "@/components/atoms/StatusBarSessionStats";
import type { SessionStats } from "@/lib/sessionStats";

type StatusBarProps = {
  sessionCount: number;
  activeModel?: string;
  activeIdentity?: string;
  // The focused pane's transcript stats (see store/sessionStats.ts); absent
  // for non-Claude panes or before the first turn.
  sessionStats?: SessionStats | null;
  sessionWorking?: boolean;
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
  hidden = false,
  version,
  onOpenChangelog,
}: StatusBarProps) {
  const modelLabel = activeModel ? `model: ${activeModel}` : null;
  return (
    <div
      className={cn(
        "h-5 flex items-center px-3 gap-4 border-t border-border/50 bg-surface-1 text-xs font-mono text-muted-foreground shrink-0 select-none",
        hidden && "invisible",
      )}
      aria-hidden={hidden}
    >
      <span>{sessionCount} session{sessionCount !== 1 ? "s" : ""}</span>
      {activeIdentity && (
        <Chip tone="info" variant="outline">
          {activeIdentity}
        </Chip>
      )}
      <span className="flex-1 text-center truncate" title={modelLabel ?? undefined}>
        {modelLabel}
      </span>
      {sessionStats && <StatusBarSessionStats stats={sessionStats} working={sessionWorking} />}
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
