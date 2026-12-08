import type { Project } from "@/store/projects";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import type { Session } from "@/lib/workspaceTypes";
import type { AttentionQueueItem } from "@/lib/attentionQueue";
import { sortAttentionItems } from "@/lib/attentionQueue";
import { collectLeaves } from "@/lib/paneTree";
import { sessionLabel } from "@/lib/sessionLabel";
import { AGENTS } from "@/lib/agents";
import { sessionAgentId } from "@/lib/sessionAgent";
import { summarizeSessionStats, statsSessionId, fmtSessionCost, type SessionStats } from "@/lib/sessionStats";
import type { WorkspaceGitSummary } from "@/store/workspaceGitSummary";

type AttentionLike = {
  tool?: string;
  command?: string;
  options?: string[];
  summary: string;
  detail?: string;
  capturedAt: number;
};

type SessionWithAttention = Session & { attention?: AttentionLike };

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

  for (const ws of workspaces) {
    const layout = layouts[ws.id];
    if (!layout) continue;
    const leaves = collectLeaves(layout.root);
    leaves.forEach((leaf, index) => {
      const session = leaf.session as SessionWithAttention;
      if (session.status !== "blocked") return;
      const attention = session.attention;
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
        agentLabel: AGENTS[agentId]?.label ?? agentId,
        sessionName: sessionLabel(session, index),
        waitingMs: attention ? Math.max(0, now - attention.capturedAt) : 0,
        tool: attention?.tool,
        command: attention?.command,
        summary: attention?.summary ?? "Claude needs your input.",
        detail: attention?.detail,
        options: attention?.options,
        flagged: session.flagged,
        muted: session.muted,
        contextPercent: summary?.context?.pct,
        cost: summary ? fmtSessionCost(summary.cost) : undefined,
        diff: git && git.files > 0 ? { files: git.files, added: git.added, removed: git.removed } : undefined,
        files: git?.entries,
        transcript: extras.transcriptFor?.(session.sessionId),
      });
    });
  }

  return sortAttentionItems(items);
}
