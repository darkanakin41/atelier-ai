import type { Project } from "@/store/projects";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import type { AttentionQueueItem } from "@/lib/attentionQueue";
import { sortAttentionItems } from "@/lib/attentionQueue";
import { collectLeaves } from "@/lib/paneTree";
import { sessionLabel } from "@/lib/sessionLabel";
import { agentLabel } from "@/lib/agents";
import { sessionAgentId } from "@/lib/sessionAgent";
import { summarizeSessionStats, statsSessionId, fmtSessionCost, type SessionStats } from "@/lib/sessionStats";
import type { WorkspaceGitSummary } from "@/store/workspaceGitSummary";

const PROMPT_NOT_CAPTURED = "Prompt not captured";

type AttentionExtras = {
  statsById?: Record<string, SessionStats | null>;
  gitByWorkspace?: Record<string, WorkspaceGitSummary>;
  transcriptFor?: (sessionId: string) => string[] | undefined;
};

export function buildAttentionQueueItems(
  workspaces: Workspace[],
  layouts: Record<string, WorkspaceLayout>,
  projects: Project[],
  now = Date.now(),
  extras: AttentionExtras = {},
): AttentionQueueItem[] {
  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const items: AttentionQueueItem[] = [];
  // `now` can be older than the newest prompts. Counted from it, their waits would
  // all be 0 and their order lost.
  const newest = Object.values(layouts)
    .flatMap((layout) => collectLeaves(layout.root))
    .map(({ session }) => (session.status === "blocked" ? session.attention?.capturedAt ?? 0 : 0));
  const waitUntil = Math.max(now, ...newest);

  for (const ws of workspaces) {
    const layout = layouts[ws.id];
    if (!layout) continue;
    const leaves = collectLeaves(layout.root);
    leaves.forEach((leaf, index) => {
      const { session } = leaf;
      if (session.status !== "blocked") return;
      const attention = session.attention?.stale ? undefined : session.attention;
      const agentId = sessionAgentId(session, ws.agentId);
      const statsId = statsSessionId(session, agentId);
      const stats = statsId ? extras.statsById?.[statsId] : null;
      const summary = stats ? summarizeSessionStats(stats, now, false) : null;
      const git = extras.gitByWorkspace?.[ws.id];
      items.push({
        workspaceId: ws.id,
        sessionId: session.sessionId,
        workspaceName: ws.name,
        projectName: projectNames.get(ws.projectId),
        host: ws.remoteHost,
        agentLabel: agentLabel(agentId),
        sessionName: sessionLabel(session, index),
        waitingMs: session.attention ? waitUntil - session.attention.capturedAt : 0,
        promptId: attention?.id,
        complete: attention?.complete,
        tool: attention?.tool,
        command: attention?.command,
        summary: attention?.summary ?? PROMPT_NOT_CAPTURED,
        detail: attention?.detail,
        options: attention?.options,
        flagged: session.flagged,
        muted: session.muted,
        contextPercent: summary?.context?.pct,
        cost: summary ? fmtSessionCost(summary.cost) : undefined,
        diff: git && git.files > 0 ? { files: git.files, added: git.added, removed: git.removed, atLeast: git.atLeast } : undefined,
        files: git?.entries,
        transcript: extras.transcriptFor?.(session.sessionId),
      });
    });
  }

  return sortAttentionItems(items);
}
