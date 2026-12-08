import { BackgroundActivityBadge } from "@/components/atoms/BackgroundActivityBadge";
import { ScheduledBadge } from "@/components/atoms/ScheduledBadge";
import { fmtDuration } from "@/lib/sessionStats";
import type { LiveSession } from "@/lib/liveSessions";

type Activity = Pick<
  LiveSession,
  "status" | "attention" | "waitingMs" | "turnMs" | "lastTurnMs" | "background" | "scheduled"
>;

type Props = { session: Activity };

function restingLine({ status, turnMs, lastTurnMs }: Activity): { text: string; sub?: string } {
  if (status === "working") return { text: turnMs !== null ? `turn ${fmtDuration(turnMs)}` : "Working" };
  if (status === "done") {
    return { text: "Finished", sub: lastTurnMs !== null ? `last turn ${fmtDuration(lastTurnMs)}` : undefined };
  }
  return { text: "Waiting for a prompt" };
}

/** What a live session is doing now: the pending request, or its turn timing. */
export function LiveSessionActivity({ session }: Props) {
  const { status, attention, waitingMs, background, scheduled } = session;

  if (status === "blocked") {
    const tool = attention?.tool;
    const subject = attention?.command;
    return (
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="m-0 line-clamp-2 text-sm break-words text-signal-amber">
          {tool ? `Allow ${tool}` : (attention?.summary ?? "Waiting for your answer")}
          {subject && (
            <>
              {" "}
              <code className="rounded-sm bg-surface-2 px-1 font-mono text-xs text-foreground">{subject}</code>
            </>
          )}
        </p>
        {waitingMs !== null && (
          <span className="font-mono text-xs tabular-nums text-signal-amber">waiting {fmtDuration(waitingMs)}</span>
        )}
      </div>
    );
  }

  const line = restingLine(session);
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate font-mono text-xs tabular-nums text-muted-foreground">{line.text}</span>
      {(line.sub || background.length > 0 || scheduled) && (
        <span className="flex min-w-0 items-center gap-2 font-mono text-xs text-subtle-foreground">
          {line.sub && <span className="truncate">{line.sub}</span>}
          <BackgroundActivityBadge sources={background} />
          <ScheduledBadge scheduled={scheduled} />
        </span>
      )}
    </div>
  );
}
