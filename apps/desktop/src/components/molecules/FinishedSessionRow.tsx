import { FinishedSessionChanges } from "@/components/molecules/FinishedSessionChanges";
import { Button } from "@/components/ui/button";
import type { FinishedSession, SessionChanges } from "@/lib/finishedSessions";
import { formatRelativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";

type Props = {
  session: FinishedSession;
  changes: SessionChanges;
  compact?: boolean;
  onReview: (root?: string) => void;
  onOpen: () => void;
  onRetry: () => void;
  onDismiss: () => void;
};

/** One finished agent on Home: what it changed, and Review or Dismiss. */
export function FinishedSessionRow({ session, changes, compact, onReview, onOpen, onRetry, onDismiss }: Props) {
  const { sessionName, machine } = session;
  const when = formatRelativeTime(session.finishedAt);

  let action = { label: "Review", run: () => onReview() };
  if (changes.status === "failed") action = { label: "Try again", run: onRetry };
  else if (changes.status === "ready") {
    const { root } = changes;
    action = root === undefined ? { label: "Open", run: onOpen } : { label: "Review", run: () => onReview(root) };
  }

  return (
    <li
      className={cn(
        "grid min-h-10 items-center gap-3 border-t border-border/60 px-3 py-2 first:border-t-0",
        compact
          ? "grid-cols-[minmax(0,1fr)_minmax(0,1fr)_9.5rem]"
          : "grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7.25rem_5rem_9.5rem]",
      )}
    >
      <div className="min-w-0">
        <span className="block truncate font-mono text-sm font-medium">{sessionName}</span>
        <span className="block truncate font-mono text-xs text-subtle-foreground">
          {[session.workspaceName, session.projectName].filter(Boolean).join(" · ")}
        </span>
        {compact && (
          <span className="block truncate font-mono text-xs text-subtle-foreground">
            {machine} · {when}
          </span>
        )}
      </div>
      <div className="min-w-0 text-xs text-muted-foreground">
        <span className="block">
          <FinishedSessionChanges changes={changes} sharedWith={session.sharedWith} />
        </span>
        {session.seen && <span className="block text-subtle-foreground">Seen, not reviewed</span>}
      </div>
      {!compact && (
        <>
          <span className="truncate font-mono text-xs text-muted-foreground">{machine}</span>
          <span className="truncate font-mono text-xs text-subtle-foreground">{when}</span>
        </>
      )}
      <div className="flex items-center justify-end gap-1">
        <Button size="xs" variant="outline" onClick={action.run} aria-label={`${action.label} ${sessionName}`}>
          {action.label}
        </Button>
        <Button size="xs" variant="ghost" data-dismiss onClick={onDismiss} aria-label={`Dismiss ${sessionName}`}>
          Dismiss
        </Button>
      </div>
    </li>
  );
}
