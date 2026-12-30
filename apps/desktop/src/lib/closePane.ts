import { toast } from "sonner";
import { AGENTS } from "@/lib/agents";
import { findProfile, hostKeyFor } from "@/lib/claudeProfiles";
import { focusActivePane, focusPaneOnceUncovered } from "@/lib/paneFocusRegistry";
import { findLeaf } from "@/lib/paneTree";
import { forgetSessionStats, readSessionStats } from "@/lib/sessionStats";
import { withShortcut } from "@/lib/shortcuts";
import type { Session } from "@/lib/workspaceTypes";
import { useAnnouncer } from "@/store/announcer";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import {
  closedPaneToastId,
  discardClosedPane,
  useClosedPanes,
  type ClosedPane,
  type ReopenedConversation,
} from "@/store/closedPanes";
import { useSessionStats } from "@/store/sessionStats";
import { useWorkspaces } from "@/store/workspaces";

const TOAST_MS = 8_000;

// Without a session id of Atelier's own, a pane starts a new conversation: the
// newest one in the folder can belong to another pane, or to no pane at all.
export function startsNewConversation({ agentId, blueprint: { root } }: ClosedPane): boolean {
  return !!agentId && (!AGENTS[agentId]?.capabilities.sessionResume || (root?.type === "leaf" && !!root.agentSessionStarted));
}

async function conversationOf(closed: ClosedPane): Promise<ReopenedConversation> {
  const leaf = closed.blueprint.root;
  const resume = closed.agentId && AGENTS[closed.agentId]?.capabilities.sessionResume;
  if (startsNewConversation(closed)) return { claudeSessionId: crypto.randomUUID() };
  if (!resume || leaf?.type !== "leaf" || !leaf.claudeSessionId) return {};
  if (leaf.claudeSessionStarted || resume.assignFlag === resume.resumeFlag) return { claudeSessionStarted: true };

  // The flag waits for the end of the first turn, but Claude Code refuses to start
  // with an id that already has a transcript.
  const host = useWorkspaces.getState().workspaces.find((w) => w.id === closed.workspaceId)?.remoteHost;
  const profiles = useClaudeAccounts.getState().profiles[hostKeyFor(host)] ?? [];
  const configDir = findProfile(profiles, leaf.launchOptions?.accountId)?.configDir;
  try {
    const read = await readSessionStats(leaf.claudeSessionId, host, undefined, configDir);
    if (read.kind === "missing") return {};
    void forgetSessionStats(leaf.claudeSessionId).catch(() => {});
    if (read.kind === "fresh" && read.stats.lastPromptAt) return { claudeSessionStarted: true };
  } catch {
    // Unknown, so the id cannot be used again.
  }
  return { claudeSessionId: crypto.randomUUID() };
}

function whatIsKept(session: Session, conversation: ReopenedConversation): string {
  if (session.kind === "terminal") return "Its output is kept. Reopen starts a new shell.";
  const kept = conversation.claudeSessionStarted;
  const turnStopped =
    session.status === "blocked" ||
    (session.status === "working" && !session.doneHeldByShell && (kept || session.claudeSessionStarted));
  return [
    kept ? "Its conversation is kept." : "Reopen starts a new conversation.",
    ...(turnStopped ? ["Its current turn was stopped."] : []),
  ].join(" ");
}

async function offerReopen(closed: ClosedPane, session: Session) {
  const conversation = await conversationOf(closed);
  if (useClosedPanes.getState().panes[0]?.id !== closed.id) return;
  toast(`Closed ${closed.label}`, {
    id: closedPaneToastId(closed.id),
    description: whatIsKept(session, conversation),
    duration: TOAST_MS,
    action: {
      label: withShortcut("Reopen", "reopen-pane"),
      onClick: () => {
        // The toaster gives focus back to where it was when it loses it: let that
        // happen before the reopened pane takes it.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        void reopenPane(closed.id);
      },
    },
  });
}

/** Closes a pane for the user, who can reopen it if it is an agent or a terminal. */
export function closePane(workspaceId: string, sessionId: string): void {
  const session = findLeaf(useWorkspaces.getState().layouts[workspaceId]?.root ?? null, sessionId)?.session;
  if (!session) return;
  useWorkspaces.getState().closeSession(workspaceId, sessionId);
  if (session.claudeSessionId) useSessionStats.getState().forget(session.claudeSessionId);

  const [closed, previous] = useClosedPanes.getState().panes;
  if (closed?.id === sessionId) {
    if (previous) toast.dismiss(closedPaneToastId(previous.id));
    void offerReopen(closed, session);
  } else {
    useAnnouncer.getState().announce("Session closed");
  }

  // Later: the dialog or the palette it was closed from still holds the focus.
  setTimeout(() => {
    const { activeId, layouts } = useWorkspaces.getState();
    if (activeId === workspaceId) focusActivePane(layouts[workspaceId]?.activeSessionId);
  });
}

export async function reopenPane(id: string): Promise<void> {
  const closed = useClosedPanes.getState().take(id);
  if (!closed) return;
  const conversation = await conversationOf(closed);
  const sessionId = useWorkspaces.getState().reopenSession(closed, conversation);
  // Its workspace was deleted in the meantime.
  if (!sessionId) return discardClosedPane(closed);
  setTimeout(() => focusPaneOnceUncovered(sessionId));
}

/** False when there is nothing to reopen. */
export function reopenLastClosedPane(): boolean {
  const last = useClosedPanes.getState().panes[0];
  if (last) void reopenPane(last.id);
  return !!last;
}
