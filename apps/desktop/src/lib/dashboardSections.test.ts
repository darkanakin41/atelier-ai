import { describe, it, expect } from "vitest";
import { collectBlockedRows, collectRunningWorkspaces } from "./dashboardSections";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import type { Session } from "@/lib/workspaceTypes";

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws1",
    type: "workbench",
    name: "My workspace",
    folder: "/root/a",
    agentId: "claude",
    projectId: "p1",
    createdAt: 1000,
    sessionCount: 0,
    ...overrides,
  };
}

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    sessionId: "s1",
    kind: "agent",
    status: "working",
    ...overrides,
  };
}

function leaf(session: Session) {
  return { id: session.sessionId, type: "leaf" as const, session };
}

describe("collectBlockedRows", () => {
  it("returns a row for every blocked session, in workspace/leaf order", () => {
    const ws1 = makeWorkspace({ id: "ws1", name: "Alpha", projectId: "p1" });
    const ws2 = makeWorkspace({ id: "ws2", name: "Beta", projectId: "p2" });
    const blockedSession = makeSession({ sessionId: "s1", status: "blocked", name: "Fix bug" });
    const workingSession = makeSession({ sessionId: "s2", status: "working" });
    const layouts: Record<string, WorkspaceLayout> = {
      ws1: { root: leaf(blockedSession), activeSessionId: "s1" },
      ws2: { root: leaf(workingSession), activeSessionId: "s2" },
    };
    const projectNameById = new Map([
      ["p1", "Project One"],
      ["p2", "Project Two"],
    ]);

    const rows = collectBlockedRows([ws1, ws2], layouts, projectNameById);

    expect(rows).toEqual([
      {
        workspaceId: "ws1",
        sessionId: "s1",
        workspaceName: "Alpha",
        projectName: "Project One",
        sessionName: "Fix bug",
        host: undefined,
        attention: undefined,
        waitingMs: 0,
      },
    ]);
  });

  it("falls back to 'Session' when the pane has no name, and 'Unknown project' when the project is gone", () => {
    const ws = makeWorkspace({ id: "ws1", name: "Alpha", projectId: "missing" });
    const blocked = makeSession({ sessionId: "s1", status: "blocked" });
    const layouts: Record<string, WorkspaceLayout> = { ws1: { root: leaf(blocked), activeSessionId: "s1" } };

    const rows = collectBlockedRows([ws], layouts, new Map());

    expect(rows).toEqual([
      {
        workspaceId: "ws1",
        sessionId: "s1",
        workspaceName: "Alpha",
        projectName: "Unknown project",
        sessionName: "Session",
        host: undefined,
        attention: undefined,
        waitingMs: 0,
      },
    ]);
  });

  it("carries the host, live attention, and the waiting time since it was captured", () => {
    const ws = makeWorkspace({ id: "ws1", name: "Alpha", remoteHost: "prod" });
    const attention = {
      id: "prompt-1",
      complete: true,
      tool: "Bash",
      command: "pnpm test",
      options: ["Yes", "No"],
      summary: "Run the test suite?",
      capturedAt: 10_000,
    };
    const blocked = makeSession({ sessionId: "s1", status: "blocked", name: "Fix bug", attention });
    const layouts: Record<string, WorkspaceLayout> = { ws1: { root: leaf(blocked), activeSessionId: "s1" } };

    const rows = collectBlockedRows([ws], layouts, new Map([["p1", "Project One"]]), 70_000);

    expect(rows).toEqual([
      {
        workspaceId: "ws1",
        sessionId: "s1",
        workspaceName: "Alpha",
        projectName: "Project One",
        sessionName: "Fix bug",
        host: "prod",
        attention,
        waitingMs: 60_000,
      },
    ]);
  });

  it("never reports a negative waiting time if capturedAt is in the future", () => {
    const ws = makeWorkspace({ id: "ws1" });
    const blocked = makeSession({
      sessionId: "s1",
      status: "blocked",
      attention: { id: "prompt-1", complete: true, options: [], summary: "", capturedAt: 200_000 },
    });
    const layouts: Record<string, WorkspaceLayout> = { ws1: { root: leaf(blocked), activeSessionId: "s1" } };

    expect(collectBlockedRows([ws], layouts, new Map(), 100_000)[0].waitingMs).toBe(0);
  });

  it("returns no rows when nothing is blocked or a workspace has no layout", () => {
    const ws = makeWorkspace({ id: "ws1" });
    expect(collectBlockedRows([ws], {}, new Map())).toEqual([]);
  });
});

describe("collectRunningWorkspaces", () => {
  it("keeps only workspaces with at least one non-exited pane, most-recent first", () => {
    const older = makeWorkspace({ id: "ws1", lastOpenedAt: 100 });
    const newer = makeWorkspace({ id: "ws2", lastOpenedAt: 200 });
    const idle = makeWorkspace({ id: "ws3", lastOpenedAt: 300 });
    const layouts: Record<string, WorkspaceLayout> = {
      ws1: { root: leaf(makeSession({ sessionId: "s1" })), activeSessionId: "s1" },
      ws2: { root: leaf(makeSession({ sessionId: "s2" })), activeSessionId: "s2" },
      ws3: { root: null, activeSessionId: "" },
    };

    const rows = collectRunningWorkspaces([older, newer, idle], layouts);

    expect(rows.map((r) => r.workspace.id)).toEqual(["ws2", "ws1"]);
    expect(rows.every((r) => r.sessionCount === 1 && r.status === "working")).toBe(true);
  });

  it("treats a workspace with no lastOpenedAt as least recent", () => {
    const undated = makeWorkspace({ id: "ws1" });
    const dated = makeWorkspace({ id: "ws2", lastOpenedAt: 10 });
    const layouts: Record<string, WorkspaceLayout> = {
      ws1: { root: leaf(makeSession({ sessionId: "s1" })), activeSessionId: "s1" },
      ws2: { root: leaf(makeSession({ sessionId: "s2" })), activeSessionId: "s2" },
    };

    const rows = collectRunningWorkspaces([undated, dated], layouts);

    expect(rows.map((r) => r.workspace.id)).toEqual(["ws2", "ws1"]);
  });

  it("excludes a workspace whose only pane has exited", () => {
    const ws = makeWorkspace({ id: "ws1" });
    const layouts: Record<string, WorkspaceLayout> = {
      ws1: { root: leaf(makeSession({ sessionId: "s1", status: "exited" })), activeSessionId: "s1" },
    };

    expect(collectRunningWorkspaces([ws], layouts)).toEqual([]);
  });

  it("excludes a blocked workspace, since 'Needs you' already surfaces it", () => {
    const ws = makeWorkspace({ id: "ws1" });
    const layouts: Record<string, WorkspaceLayout> = {
      ws1: { root: leaf(makeSession({ sessionId: "s1", status: "blocked" })), activeSessionId: "s1" },
    };

    expect(collectRunningWorkspaces([ws], layouts)).toEqual([]);
  });

  it("counts only the non-exited leaves in sessionCount", () => {
    const ws = makeWorkspace({ id: "ws1" });
    const layouts: Record<string, WorkspaceLayout> = {
      ws1: {
        root: {
          id: "split1",
          type: "split",
          direction: "horizontal",
          children: [leaf(makeSession({ sessionId: "s1", status: "working" })), leaf(makeSession({ sessionId: "s2", status: "exited" }))],
          sizes: [0.5, 0.5],
        },
        activeSessionId: "s1",
      },
    };

    const rows = collectRunningWorkspaces([ws], layouts);

    expect(rows).toEqual([{ workspace: ws, sessionCount: 1, status: "working" }]);
  });
});
