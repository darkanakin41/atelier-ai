import { useId, useLayoutEffect, useRef } from "react";
import { FinishedSessionRow } from "@/components/molecules/FinishedSessionRow";
import { SessionCheck } from "@/components/organisms/SessionCheck";
import { Button } from "@/components/ui/button";
import { sessionChanges, type FinishedSession, type FolderChanges } from "@/lib/finishedSessions";
import { formatRelativeTime } from "@/lib/time";

type Props = {
  // Already sorted, the latest first.
  sessions: FinishedSession[];
  byFolder: Record<string, FolderChanges>;
  compact?: boolean;
  onReview: (session: FinishedSession, root?: string) => void;
  onOpen: (session: FinishedSession) => void;
  onRetry: (session: FinishedSession) => void;
  onDismiss: (sessions: FinishedSession[]) => void;
  onSetUpCheck: (projectId: string) => void;
  /** The list went away with the keyboard focus in it. */
  onEmptied: () => void;
};

/** The agents that finished, until the user reviews or dismisses them, or sends them a new message. */
export function FinishedSessions({ sessions, byFolder, compact, onReview, onOpen, onRetry, onDismiss, onSetUpCheck, onEmptied }: Props) {
  const headingId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  // The row that holds the keyboard focus. A row that is removed sends no blur,
  // so this still names its place when the focus is lost with it.
  const focusedRow = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (focusedRow.current === null || document.activeElement !== document.body) return;
    const rows = listRef.current?.children;
    const next = rows?.[Math.min(focusedRow.current, rows.length - 1)];
    focusedRow.current = null;
    if (next) next.querySelector<HTMLElement>("[data-dismiss]")?.focus();
    else onEmptied();
  }, [sessions, onEmptied]);

  if (sessions.length === 0) return null;

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-3"
      onFocus={(e) => {
        const row = [...(listRef.current?.children ?? [])].findIndex((el) => el.contains(e.target));
        focusedRow.current = Math.max(row, 0);
      }}
      onBlur={() => {
        focusedRow.current = null;
      }}
    >
      <div className="flex min-h-8 flex-wrap items-center gap-3">
        <h2 id={headingId} className="m-0 text-[15px] leading-tight font-semibold">
          To review
        </h2>
        <span className="font-mono text-xs text-subtle-foreground">
          {sessions.length} finished, oldest {formatRelativeTime(sessions[sessions.length - 1].finishedAt)}
        </span>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => onDismiss(sessions)}>
          Dismiss all
        </Button>
      </div>
      <ul ref={listRef} className="m-0 flex list-none flex-col overflow-hidden rounded-lg border border-border bg-card p-0">
        {sessions.map((session) => (
          <FinishedSessionRow
            key={`${session.workspaceId}:${session.scrollbackId}`}
            session={session}
            changes={sessionChanges(session, byFolder)}
            check={<SessionCheck session={session} onSetUp={onSetUpCheck} onSeeOutput={(folder) => onReview(session, folder)} />}
            compact={compact}
            onReview={(root) => onReview(session, root)}
            onOpen={() => onOpen(session)}
            onRetry={() => onRetry(session)}
            onDismiss={() => onDismiss([session])}
          />
        ))}
      </ul>
    </section>
  );
}
