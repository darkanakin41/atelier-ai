import { cn } from "@/lib/utils";
import { Chip } from "@/components/atoms/Chip";
import { contextTone, statsBreakdownText, statusBarStatsParts, type SessionStats } from "@/lib/sessionStats";
import { useSessionStatsSummary } from "@/lib/useSessionStatsSummary";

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
};

export function StatusBar({ sessionCount, activeModel, activeIdentity, sessionStats, sessionWorking = false, hidden = false }: StatusBarProps) {
  const modelLabel = activeModel ? `model: ${activeModel}` : null;
  const summary = useSessionStatsSummary(sessionStats, sessionWorking);
  return (
    <div
      className={cn(
        "h-5 flex items-center px-3 gap-4 border-t border-border/50 bg-surface-1 text-micro font-mono text-muted-foreground shrink-0 select-none",
        hidden && "invisible",
      )}
      aria-hidden={hidden}
    >
      <span>{sessionCount} session{sessionCount !== 1 ? "s" : ""}</span>
      {activeIdentity && (
        <Chip tone="info" variant="outline" size="md">
          {activeIdentity}
        </Chip>
      )}
      <span className="flex-1 text-center truncate" title={modelLabel ?? undefined}>
        {modelLabel}
      </span>
      {summary && (
        <Chip
          data-testid="status-bar-session-stats"
          tone={summary.context ? contextTone(summary.context.pct) : "neutral"}
          variant="text"
          className="tabular-nums"
          title={statsBreakdownText(summary, "\n")}
        >
          {statusBarStatsParts(summary).join(" · ")}
        </Chip>
      )}
    </div>
  );
}
