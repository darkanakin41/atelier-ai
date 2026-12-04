import type { Project } from "@/store/projects";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import type { Session } from "@/lib/workspaceTypes";
import type { AttentionQueueItem } from "@/lib/attentionQueue";
import { sortAttentionItems } from "@/lib/attentionQueue";
import { collectLeaves } from "@/lib/paneTree";
import { sessionLabel } from "@/lib/sessionLabel";
import { AGENTS } from "@/lib/agents";

type AttentionLike = {
  tool?: string;
  command?: string;
  options?: string[];
  summary: string;
  detail?: string;
  capturedAt: number;
};

type SessionWithAttention = Session & { attention?: AttentionLike };

export function buildAttentionQueueItems(
  workspaces: Workspace[],
  layouts: Record<string, WorkspaceLayout>,
  projects: Project[],
  now = Date.now(),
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
      items.push({
        workspaceId: ws.id,
        sessionId: session.sessionId,
        workspaceName: ws.name,
        projectName: projectNames.get(ws.projectId),
        host: ws.remoteHost,
        agentLabel: AGENTS[ws.agentId]?.label ?? ws.agentId,
        sessionName: sessionLabel(session, index),
        waitingMs: attention ? Math.max(0, now - attention.capturedAt) : 0,
        tool: attention?.tool,
        command: attention?.command,
        summary: attention?.summary ?? "Claude needs your input.",
        detail: attention?.detail,
        options: attention?.options,
        flagged: session.flagged,
        muted: session.muted,
      });
    });
  }

  return sortAttentionItems(items);
}
