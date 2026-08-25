import { cn } from "@/lib/utils";
import { Chip } from "@/components/atoms/Chip";

type StatusBarProps = {
  sessionCount: number;
  activeModel?: string;
  activeIdentity?: string;
  blockedCount?: number;
  // Visually hides the bar (and removes it from the a11y tree) while an
  // overlay covers the workspace, without unmounting it — unmounting would
  // change the flex column's child count and reflow/resize the terminal
  // area (and its live PTYs) mounted behind the overlay (#370).
  hidden?: boolean;
};

export function StatusBar({ sessionCount, activeModel, activeIdentity, blockedCount = 0, hidden = false }: StatusBarProps) {
  const modelLabel = activeModel ? `model: ${activeModel}` : null;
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
      {blockedCount > 0 && (
        <Chip tone="warning" variant="filled" size="md">
          {blockedCount} need{blockedCount === 1 ? "s" : ""} you
        </Chip>
      )}
      <span className="flex-1 text-center truncate" title={modelLabel ?? undefined}>
        {modelLabel}
      </span>
    </div>
  );
}
