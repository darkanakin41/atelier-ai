import { Chip } from "@/components/atoms/Chip";

type StatusBarProps = {
  sessionCount: number;
  activeModel?: string;
  activeIdentity?: string;
  blockedCount?: number;
};

export function StatusBar({ sessionCount, activeModel, activeIdentity, blockedCount = 0 }: StatusBarProps) {
  const modelLabel = activeModel ? `model: ${activeModel}` : null;
  return (
    <div className="h-5 flex items-center px-3 gap-4 border-t border-border/50 bg-surface-1 text-micro font-mono text-muted-foreground shrink-0 select-none">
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
