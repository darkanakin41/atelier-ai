import { describe, expect, it } from "vitest";
import { buildAttentionQueueItems } from "./attentionQueueData";
import { makeLeaf } from "@/lib/paneTree";
import type { Session } from "@/lib/workspaceTypes";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import type { Project } from "@/store/projects";

const NOW = 1_000_000;

function session(overrides: Partial<Session> & { attention?: unknown } = {}): Session {
  return {
    sessionId: "s1",
    kind: "agent",
    status: "blocked",
    name: "Claude",
    ...overrides,
  } as Session;
}

function workspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "w1",
    name: "fix-auth",
    projectId: "p1",
    agentId: "claude",
    folder: "/repo",
    ...overrides,
  } as Workspace;
}

function layout(s: Session): WorkspaceLayout {
  return { root: makeLeaf(s), activeSessionId: s.sessionId };
}

const projects = [{ id: "p1", name: "atelier-ai" } as Project];

describe("buildAttentionQueueItems", () => {
  it("builds an item for each blocked session with attention context", () => {
    const item = buildAttentionQueueItems(
      [workspace({ remoteHost: "buildbox" })],
      {
        w1: layout(
          session({
            attention: {
              tool: "Bash",
              command: "pnpm test:e2e",
              options: ["Yes", "No"],
              summary: "Claude wants to run a Bash command",
              detail: "pnpm test:e2e",
              capturedAt: NOW - 6 * 60_000,
            },
          }),
        ),
      },
      projects,
      NOW,
    )[0];

    expect(item).toMatchObject({
      workspaceId: "w1",
      workspaceName: "fix-auth",
      projectName: "atelier-ai",
      host: "buildbox",
      agentLabel: "Claude Code",
      sessionName: "Claude",
      tool: "Bash",
      command: "pnpm test:e2e",
      summary: "Claude wants to run a Bash command",
      waitingMs: 360_000,
    });
  });

  it("excludes sessions that are not blocked", () => {
    const items = buildAttentionQueueItems(
      [workspace()],
      { w1: layout(session({ status: "working" })) },
      projects,
      NOW,
    );
    expect(items).toEqual([]);
  });

  it("falls back to a neutral summary when no attention was captured", () => {
    const item = buildAttentionQueueItems([workspace()], { w1: layout(session()) }, projects, NOW)[0];
    expect(item.summary).toBe("Claude needs your input.");
    expect(item.waitingMs).toBe(0);
  });

  it("sorts the oldest waiting session first", () => {
    const items = buildAttentionQueueItems(
      [
        workspace({ id: "w1", name: "young" }),
        workspace({ id: "w2", name: "old" }),
      ],
      {
        w1: layout(session({ sessionId: "s1", attention: { summary: "young", options: [], capturedAt: NOW - 60_000 } })),
        w2: layout(session({ sessionId: "s2", attention: { summary: "old", options: [], capturedAt: NOW - 600_000 } })),
      },
      projects,
      NOW,
    );
    expect(items.map((i) => i.workspaceName)).toEqual(["old", "young"]);
  });

  it("preserves flags and mutes from the session", () => {
    const item = buildAttentionQueueItems(
      [workspace()],
      { w1: layout(session({ flagged: true, muted: true })) },
      projects,
      NOW,
    )[0];
    expect(item.flagged).toBe(true);
    expect(item.muted).toBe(true);
  });
});
