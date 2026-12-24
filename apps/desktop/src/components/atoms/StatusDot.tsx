import { cn } from "@/lib/utils";
import { NEEDS_YOU } from "@/lib/blockedSessionLabel";
import { statusAccentColor, type SessionStatus } from "@/lib/sessionStatus";

export type StatusDotSize = "sm" | "md";

const SIZE_CLASS: Record<StatusDotSize, string> = {
  sm: "size-1.5",
  md: "size-2",
};

/** Tones for dots that don't represent a session status (a permission-needed
 * banner, a copy-mode indicator, a dev-server notice) but still want
 * StatusDot's shared sizing/markup and color-token conventions. */
export type StatusDotTone = "pulse" | "primary" | "amber" | "muted" | "danger";

const TONE_COLOR: Record<StatusDotTone, string> = {
  pulse: "var(--pulse)",
  primary: "var(--primary)",
  amber: "var(--signal-amber)",
  muted: "var(--subtle-foreground)",
  danger: "var(--destructive)",
};

const TONE_GLOW: Record<StatusDotTone, string> = {
  pulse: "var(--pulse-glow)",
  primary: "var(--primary-glow)",
  amber: "var(--signal-amber-glow)",
  muted: "transparent",
  danger: "transparent",
};

type SizeAndClassName = { size?: StatusDotSize; className?: string; label?: string };

type Props = SizeAndClassName &
  (
    | { status: SessionStatus; exitCode?: number; tone?: never; animate?: never }
    | { tone: StatusDotTone; status?: never; animate?: boolean }
  );

export function StatusDot(props: Props) {
  const size = props.size ?? "sm";

  if ("tone" in props && props.tone) {
    const { tone, animate = false, className, label } = props;
    return (
      <span
        role="img"
        aria-label={label ?? tone}
        title={label}
        data-tone={tone}
        className={cn(
          "inline-block shrink-0 rounded-full",
          SIZE_CLASS[size],
          animate && "pulse-running",
          className,
        )}
        style={{ backgroundColor: TONE_COLOR[tone], boxShadow: `0 0 4px ${TONE_GLOW[tone]}` }}
      />
    );
  }

  const { status, exitCode, className, label } = props;
  const cleanExit = status === "exited" && exitCode === 0;
  const unknownExit = status === "exited" && exitCode === undefined;
  return (
    <span
      role="img"
      aria-label={label ?? (status === "blocked" ? NEEDS_YOU : status)}
      title={label}
      data-status={status}
      data-clean-exit={cleanExit ? "true" : undefined}
      data-unknown-exit={unknownExit ? "true" : undefined}
      className={cn(
        "inline-block shrink-0",
        SIZE_CLASS[size],
        // A steady diamond: blocked must differ from working by shape, not only
        // by hue, also under prefers-reduced-motion, which stops the pulse.
        status === "blocked" ? "rotate-45 rounded-[1px]" : "rounded-full",
        status === "working" && "pulse-running",
        status === "done"    && "bg-sky",
        status === "idle"    && "bg-subtle-foreground",
        status === "exited"  && (cleanExit ? "border border-subtle-foreground" : unknownExit ? "border border-dashed border-subtle-foreground" : "bg-destructive"),
        className,
      )}
      style={
        status === "working"
          ? { backgroundColor: statusAccentColor("working"), boxShadow: "0 0 5px var(--pulse-glow)" }
          : status === "blocked"
          ? { backgroundColor: statusAccentColor("blocked"), boxShadow: "0 0 0 2px var(--signal-amber-glow), 0 0 6px 1px var(--signal-amber-glow)" }
          : status === "done"
          ? { boxShadow: "0 0 5px var(--sky-glow)" }
          : undefined
      }
    />
  );
}
