import { StatusDot } from "@/components/atoms/StatusDot";

type StatusBarProps = {
  sessionCount: number;
  activeModel?: string;
  backendConnected: boolean;
  backendConfigured: boolean;
  blockedCount?: number;
};

export function StatusBar({ sessionCount, activeModel, backendConnected, backendConfigured, blockedCount = 0 }: StatusBarProps) {
  // The backend is optional in 1.x: a disconnected-but-unconfigured backend is
  // the normal local-only state, so present it neutrally ("Local") rather than
  // as a red failure. Red is reserved for a configured backend that's down.
  const status = backendConnected ? "done" : backendConfigured ? "exited" : "idle";
  const label = backendConnected ? "Connected" : backendConfigured ? "Disconnected" : "Local";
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
      <span className="flex items-center gap-1">
        <StatusDot status={status} />
        {label}
      </span>
    </div>
  );
}
