type StatusBarProps = {
  sessionCount: number;
  activeModel?: string;
  backendConnected: boolean;
};

export function StatusBar({ sessionCount, activeModel, backendConnected }: StatusBarProps) {
  return (
    <div className="h-5 flex items-center px-3 gap-4 border-t border-border/50 bg-card/80 text-[10px] font-mono text-muted-foreground/60 shrink-0 select-none">
      <span>{sessionCount} session{sessionCount !== 1 ? "s" : ""}</span>
      <span className="flex-1 text-center truncate">
        {activeModel ? `model: ${activeModel.slice(0, 24)}` : null}
      </span>
      <span className="flex items-center gap-1">
        <span
          className="size-1.5 rounded-full"
          style={{ backgroundColor: backendConnected ? "var(--color-green-500, #22c55e)" : "var(--color-red-500, #ef4444)" }}
        />
        {backendConnected ? "Connected" : "Disconnected"}
      </span>
    </div>
  );
}
