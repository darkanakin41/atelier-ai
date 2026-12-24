import { StatusDot } from "@/components/atoms/StatusDot";
import { LiveSessionActivity } from "@/components/molecules/LiveSessionActivity";
import { LiveSessionCommand } from "@/components/molecules/LiveSessionCommand";
import { LiveSessionUsage } from "@/components/molecules/LiveSessionUsage";
import { LiveSessionActions } from "@/components/molecules/LiveSessionActions";
import { cn } from "@/lib/utils";
import { fmtDuration } from "@/lib/sessionStats";
import { LIVE_STATUS_LABEL, LIVE_STATUS_TEXT_CLASS, type LiveSession } from "@/lib/liveSessions";
import { SUBTLE_ON_TINT_CLASS } from "@/lib/subtleOnTint";
import type { KeyboardEvent } from "react";

// Shared by the two table rows of a blocked session, which read as one.
const BLOCKED_ROW_CLASSES =
  "bg-signal-amber/[0.07] hover:bg-signal-amber/[0.11] [&>td:first-child]:shadow-[inset_2px_0_0_var(--signal-amber)]";

type Props = {
  session: LiveSession;
  columns: number;
  compact?: boolean;
  muted?: boolean;
  onOpen: () => void;
  onAnswer: () => void;
  onInterrupt: () => void;
  onKill: () => void;
};

/** One live session in the Live table: click or Enter focuses it, A / I / X act on it. */
export function LiveSessionRow({ session, columns, compact, muted, onOpen, onAnswer, onInterrupt, onKill }: Props) {
  const { status } = session;
  const quiet = muted || status === "idle";

  function onKeyDown(e: KeyboardEvent<HTMLTableRowElement>) {
    if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
    const key = e.key.toLowerCase();
    if (key === "enter") onOpen();
    else if (key === "a" && status === "blocked") onAnswer();
    else if (key === "i" && status === "working") onInterrupt();
    else if (key === "x" && status !== "blocked") onKill();
    else return;
    e.preventDefault();
    // The queue that A opens listens on the window, and would take the same A as its own.
    e.stopPropagation();
  }

  const name = (
    <>
      <span className={cn("flex min-w-0 items-center gap-2 font-mono text-sm font-medium", quiet && "text-muted-foreground")}>
        {compact && <StatusDot status={status} size="md" label={LIVE_STATUS_LABEL[status]} />}
        <span className="truncate">{session.sessionName}</span>
      </span>
      <span className={cn("block truncate font-mono text-xs text-subtle-foreground", compact && "pl-4")}>
        {session.workspaceName} · {session.projectName}
      </span>
    </>
  );

  const attention = status === "blocked" ? session.attention : undefined;

  return (
    <>
      <tr
        tabIndex={0}
        aria-label={`${session.sessionName}, ${LIVE_STATUS_LABEL[status]}, ${session.workspaceName} on ${session.machine}`}
        title={compact ? `${session.agentLabel} · ${session.accountLabel}` : undefined}
        data-status={status}
        onClick={onOpen}
        onKeyDown={onKeyDown}
        className={cn(
          "group cursor-pointer border-t border-border/60 outline-none transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          status === "blocked"
            ? cn(SUBTLE_ON_TINT_CLASS, BLOCKED_ROW_CLASSES)
            : "hover:bg-accent focus-within:bg-accent",
        )}
      >
        {!compact && (
          <td className="px-3 py-2 align-middle">
            <span className={cn("inline-flex items-center gap-2 font-mono text-xs whitespace-nowrap", LIVE_STATUS_TEXT_CLASS[status])}>
              <StatusDot status={status} size="md" label={LIVE_STATUS_LABEL[status]} />
              {LIVE_STATUS_LABEL[status]}
            </span>
          </td>
        )}
        <td className="overflow-hidden px-3 py-2 align-middle">{name}</td>
        <td className="overflow-hidden px-3 py-2 align-middle">
          <LiveSessionActivity session={session} />
        </td>
        <td className="overflow-hidden px-3 py-2 align-middle">
          <span className="block truncate font-mono text-xs text-muted-foreground">{session.machine}</span>
        </td>
        {!compact && (
          <>
            <td className="overflow-hidden px-3 py-2 align-middle">
              <span className="block truncate font-mono text-xs text-muted-foreground">{session.agentLabel}</span>
              <span className="block truncate font-mono text-xs text-subtle-foreground">{session.accountLabel}</span>
            </td>
            <td className="px-3 py-2 align-middle font-mono text-xs tabular-nums whitespace-nowrap text-muted-foreground">
              {session.runMs !== null ? fmtDuration(session.runMs) : "—"}
            </td>
          </>
        )}
        <td className="overflow-hidden px-3 py-2 align-middle">
          <LiveSessionUsage usage={session.usage} />
        </td>
        <td className="px-3 py-2 text-right align-middle">
          <LiveSessionActions
            status={status}
            sessionName={session.sessionName}
            compact={compact}
            onAnswer={onAnswer}
            onInterrupt={onInterrupt}
            onKill={onKill}
          />
        </td>
      </tr>
      {attention && (attention.command || !attention.complete) && (
        // The row above is the keyboard target for both.
        <tr
          onClick={() => {
            if (!window.getSelection()?.toString()) onOpen();
          }}
          className={cn("cursor-pointer transition-colors", BLOCKED_ROW_CLASSES)}
        >
          <td colSpan={columns} className={cn("px-3 pb-3", !compact && "pl-[7.5rem]")}>
            <LiveSessionCommand attention={attention} />
          </td>
        </tr>
      )}
    </>
  );
}
