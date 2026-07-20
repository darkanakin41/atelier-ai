import { useEffect } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/atoms/StatusDot";
import { formatRelativeTime } from "@/lib/time";
import { useActivityDigest } from "@/store/activityDigest";
import { useWorkspaces } from "@/store/workspaces";
import { collectLeaves } from "@/lib/paneTree";
import type { ActivityDigestEntry, ActivityCategory } from "@atelier/shared";
import type { SessionStatus } from "@/lib/sessionStatus";

const CATEGORY_STATUS: Record<ActivityCategory, SessionStatus> = {
  finished: "done",
  errored: "exited",
  awaitingInput: "blocked",
};

const CATEGORY_LABEL: Record<ActivityCategory, string> = {
  finished: "Finished",
  errored: "Errored",
  awaitingInput: "Awaiting input",
};

export function ActivityDigestPanel() {
  const entries = useActivityDigest((s) => s.entries);
  const dismissed = useActivityDigest((s) => s.dismissed);
  const fetchDigest = useActivityDigest((s) => s.fetch);
  const dismiss = useActivityDigest((s) => s.dismiss);
  const workspaces = useWorkspaces((s) => s.workspaces);

  useEffect(() => {
    void fetchDigest();
  }, [fetchDigest]);

  if (dismissed || entries.length === 0) return null;

  // Entries can name a workspace/session that only exists on another
  // machine — neither may be resolvable in this machine's local store. Jump
  // only as far as what's actually there rather than opening a workspace
  // that no-ops or pointing the active-pane pointer at a session that isn't
  // in the local layout.
  function onJump(entry: ActivityDigestEntry) {
    const { workspaces: allWorkspaces, layouts, open, focusSession } = useWorkspaces.getState();
    if (!allWorkspaces.some((w) => w.id === entry.workspaceId)) return;
    open(entry.workspaceId);
    const sessionIsLocal = collectLeaves(layouts[entry.workspaceId]?.root ?? null).some(
      (l) => l.session.sessionId === entry.sessionId,
    );
    if (sessionIsLocal) focusSession(entry.workspaceId, entry.sessionId);
    dismiss();
  }

  return (
    <div
      role="region"
      aria-label="Session activity digest"
      className="absolute right-3 top-3 z-[90] w-80 rounded-lg border border-border bg-card/95 shadow-lg backdrop-blur-sm"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <span className="text-xs font-semibold tracking-wide text-foreground/80">While you were away</span>
        <Button
          variant="ghost"
          size="icon-sm"
          title="Dismiss"
          aria-label="Dismiss activity digest"
          onClick={dismiss}
        >
          <X className="size-3.5" />
        </Button>
      </div>
      <div className="flex max-h-72 flex-col gap-0.5 overflow-y-auto p-1.5">
        {entries.map((entry) => {
          const workspaceName =
            workspaces.find((w) => w.id === entry.workspaceId)?.name ?? entry.workspaceName;
          const ts = entry.category === "awaitingInput" ? entry.lastEventAt : entry.exitedAt;
          return (
            <button
              key={entry.sessionId}
              type="button"
              onClick={() => onJump(entry)}
              className="flex items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent"
            >
              <StatusDot status={CATEGORY_STATUS[entry.category]} className="mt-1.5" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-foreground">
                  {workspaceName}
                  {entry.machineName ? ` — ${entry.machineName}` : ""}
                </span>
                <span className="text-[10px] text-muted-foreground">
                  {CATEGORY_LABEL[entry.category]}
                  {ts ? ` · ${formatRelativeTime(new Date(ts).getTime())}` : ""}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
