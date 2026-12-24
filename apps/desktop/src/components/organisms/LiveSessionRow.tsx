import { StatusDot } from "@/components/atoms/StatusDot";
import { LiveSessionActivity } from "@/components/molecules/LiveSessionActivity";
import { LiveSessionUsage } from "@/components/molecules/LiveSessionUsage";
import { LiveSessionActions } from "@/components/molecules/LiveSessionActions";
import { cn } from "@/lib/utils";
import { fmtDuration } from "@/lib/sessionStats";
import { LIVE_STATUS_LABEL, type LiveSession } from "@/lib/liveSessions";
import type { KeyboardEvent } from "react";

const STATUS_TEXT: Record<LiveSession["status"], string> = {
  blocked: "text-signal-amber",
  working: "text-pulse",
  done: "text-sky",
  idle: "text-subtle-foreground",
};

type Props = {
  session: LiveSession;
  compact?: boolean;
  muted?: boolean;
  onOpen: () => void;
  onAnswer: () => void;
  onInterrupt: () => void;
  onKill: () => void;
};

/** One live session in the Live table: click or Enter focuses it, A / I / X act on it. */
export function LiveSessionRow({ session, compact, muted, onOpen, onAnswer, onInterrupt, onKill }: Props) {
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

  const command = status === "blocked" ? session.attention?.command : undefined;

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
            ? "[--subtle-foreground:var(--muted-foreground)] bg-signal-amber/[0.07] hover:bg-signal-amber/[0.11] [&>td:first-child]:shadow-[inset_2px_0_0_var(--signal-amber)]"
            : "hover:bg-accent focus-within:bg-accent",
        )}
      >
        {!compact && (
          <td className="px-3 py-2 align-middle">
            <span className={cn("inline-flex items-center gap-2 font-mono text-xs whitespace-nowrap", STATUS_TEXT[status])}>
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
      {command && (
        <tr className="bg-signal-amber/[0.07] [&>td:first-child]:shadow-[inset_2px_0_0_var(--signal-amber)]">
          <td colSpan={compact ? 5 : 8} className={cn("px-3 pb-3", !compact && "pl-[7.5rem]")}>
            <code className="line-clamp-6 font-mono text-xs break-all whitespace-pre-wrap text-foreground">{command}</code>
          </td>
        </tr>
      )}
    </>
  );
}
