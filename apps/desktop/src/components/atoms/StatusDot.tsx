import { cn } from "@/lib/utils";
import type { SessionStatus } from "@/lib/sessionStatus";

export function StatusDot({ status }: { status: SessionStatus }) {
  return (
    <span
      aria-label={status}
      className={cn(
        "inline-block shrink-0 rounded-full size-1.5",
        (status === "working" || status === "blocked") && "pulse-running",
        status === "done"    && "bg-sky-400",
        status === "idle"    && "bg-muted-foreground/25",
        status === "exited"  && "bg-destructive/70",
      )}
      style={
        status === "working"
          ? { backgroundColor: "var(--pulse)", boxShadow: "0 0 5px var(--pulse-glow)" }
          : status === "blocked"
          ? { backgroundColor: "var(--amber)", boxShadow: "0 0 0 2px var(--amber), 0 0 6px 1px var(--amber-glow)" }
          : status === "done"
          ? { boxShadow: "0 0 5px rgb(56 189 248 / 0.6)" }
          : undefined
      }
    />
  );
}
