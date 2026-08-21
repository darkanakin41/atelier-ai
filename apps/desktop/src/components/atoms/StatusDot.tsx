import { cn } from "@/lib/utils";
import { statusAccentColor, type SessionStatus } from "@/lib/sessionStatus";

export function StatusDot({ status, className }: { status: SessionStatus; className?: string }) {
  return (
    <span
      aria-label={status}
      className={cn(
        "inline-block shrink-0 rounded-full size-1.5",
        className,
        (status === "working" || status === "blocked") && "pulse-running",
        status === "done"    && "bg-sky",
        status === "idle"    && "bg-subtle-foreground",
        status === "exited"  && "bg-destructive",
      )}
      style={
        status === "working"
          ? { backgroundColor: statusAccentColor("working"), boxShadow: "0 0 5px var(--pulse-glow)" }
          : status === "blocked"
          ? { backgroundColor: statusAccentColor("blocked"), boxShadow: "0 0 0 2px var(--primary), 0 0 6px 1px var(--primary-glow)" }
          : status === "done"
          ? { boxShadow: "0 0 5px var(--sky-glow)" }
          : undefined
      }
    />
  );
}
