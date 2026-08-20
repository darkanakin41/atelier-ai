type StatusBarProps = {
  sessionCount: number;
  activeModel?: string;
  blockedCount?: number;
};

export function StatusBar({ sessionCount, activeModel, blockedCount = 0 }: StatusBarProps) {
  return (
    <div className="h-5 flex items-center px-3 gap-4 border-t border-border/50 bg-card/80 text-[10px] font-mono text-muted-foreground/60 shrink-0 select-none">
      <span>{sessionCount} session{sessionCount !== 1 ? "s" : ""}</span>
      {blockedCount > 0 && (
        <span className="rounded bg-signal-amber-glow px-1 font-semibold text-signal-amber">
          {blockedCount} need{blockedCount === 1 ? "s" : ""} you
        </span>
      )}
      <span className="flex-1 text-center truncate">
        {activeModel ? `model: ${activeModel.slice(0, 24)}` : null}
      </span>
    </div>
  );
}
