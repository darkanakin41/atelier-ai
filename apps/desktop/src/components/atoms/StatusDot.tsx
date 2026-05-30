import { cn } from "@/lib/utils";

type Status = "running" | "waiting" | "idle" | "exited";

export function StatusDot({ status }: { status: Status }) {
  return (
    <span
      aria-label={status}
      className={cn(
        "inline-block shrink-0 rounded-full",
        status === "running" && "size-1.5 pulse-running",
        status === "waiting" && "size-1.5 pulse-running",
        status === "idle"    && "size-1.5 bg-muted-foreground/25",
        status === "exited"  && "size-1 bg-destructive/35",
      )}
      style={
        status === "running"
          ? { backgroundColor: "var(--pulse)", boxShadow: "0 0 5px var(--pulse-glow)" }
          : status === "waiting"
          ? { backgroundColor: "var(--amber)", boxShadow: "0 0 5px var(--amber-glow)" }
          : undefined
      }
    />
  );
}
