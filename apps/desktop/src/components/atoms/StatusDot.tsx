import { cn } from "@/lib/utils";
import type { SessionStatus } from "@/lib/sessionStatus";

export function StatusDot({ status }: { status: SessionStatus }) {
  return (
    <span
      aria-label={status}
      className={cn(
        "inline-block shrink-0 rounded-full",
        (status === "working" || status === "blocked") && "size-1.5 pulse-running",
        status === "done"    && "size-1.5 bg-sky-400",
        status === "idle"    && "size-1.5 bg-muted-foreground/25",
        status === "exited"  && "size-1 bg-destructive/35",
      )}
      style={
        status === "working"
          ? { backgroundColor: "var(--pulse)", boxShadow: "0 0 5px var(--pulse-glow)" }
          : status === "blocked"
          ? { backgroundColor: "var(--amber)", boxShadow: "0 0 5px var(--amber-glow)" }
          : status === "done"
          ? { boxShadow: "0 0 5px rgb(56 189 248 / 0.6)" }
          : undefined
      }
    />
  );
}
