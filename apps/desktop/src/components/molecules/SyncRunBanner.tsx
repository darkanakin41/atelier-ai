import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { plural } from "@/lib/machineList";
import { useNow } from "@/lib/useNow";
import { cn } from "@/lib/utils";

type Props = {
  machineName: string;
  profileName: string;
  state: "running" | "done" | "failed";
  current: number;
  total: number;
  failed: number;
  startedAt: number;
  canCancel: boolean;
  onCancelRemaining: () => void;
  onDismiss: () => void;
};

/** The state of a machine's sync: progress while it runs, then its outcome. */
export function SyncRunBanner({
  machineName,
  profileName,
  state,
  current,
  total,
  failed,
  startedAt,
  canCancel,
  onCancelRemaining,
  onDismiss,
}: Props) {
  const now = useNow(1000);
  const seconds = Math.max(0, Math.round((now - startedAt) / 1000));

  if (state === "running") {
    return (
      <div role="status" className="flex flex-col gap-3 rounded-lg border border-pulse/40 bg-card px-4 py-3">
        <div className="flex items-center gap-3 text-sm">
          <LoadingSpinner className="size-4 text-pulse" />
          <span className="font-medium">Syncing {machineName}</span>
          <span className="text-xs text-subtle-foreground">
            {current} of {total} · {seconds} s
          </span>
          <span className="flex-1" />
          {canCancel && (
            <Button size="sm" variant="ghost" onClick={onCancelRemaining}>
              Cancel remaining
            </Button>
          )}
        </div>
        <div
          role="progressbar"
          aria-label={`Sync progress on ${machineName}`}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={current - 1}
          className="h-1 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full origin-left rounded-full bg-pulse transition-transform"
            style={{ transform: `scaleX(${total === 0 ? 0 : (current - 1) / total})` }}
          />
        </div>
      </div>
    );
  }

  const failedRun = state === "failed";
  return (
    <div
      role={failedRun ? "alert" : "status"}
      className={cn(
        "flex items-center gap-3 rounded-lg border bg-card px-4 py-3 text-sm",
        failedRun ? "border-destructive/50" : "border-pulse/40",
      )}
    >
      {failedRun ? (
        <AlertTriangle className="size-4 shrink-0 text-destructive" aria-hidden="true" />
      ) : (
        <CheckCircle2 className="size-4 shrink-0 text-pulse" aria-hidden="true" />
      )}
      <p className="min-w-0 flex-1">
        {failedRun
          ? `Sync finished with ${plural(failed, "failure")}. ${total - failed} of ${total} done.`
          : `Sync finished. ${machineName} now matches ${profileName} for the synced items.`}
      </p>
      <Button size="sm" variant="ghost" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}
