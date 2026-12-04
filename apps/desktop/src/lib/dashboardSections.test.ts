import { describe, it, expect } from "vitest";
import {
  collectBlockedRows,
  collectRunningWorkspaces,
  collectRecentWorkspaces,
  formatWaitingMs,
  sortProjectsByActivity,
} from "./dashboardSections";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import type { Project } from "@/store/projects";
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

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: "p1",
    name: "My project",
    folders: [],
    defaultAgentId: "claude",
    createdAt: 500,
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
      attention: { options: [], summary: "", capturedAt: 200_000 },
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

describe("collectRecentWorkspaces", () => {
  it("keeps only workspaces with no live pane, most-recently-opened first, capped to the limit", () => {
    const running = makeWorkspace({ id: "ws1", lastOpenedAt: 500 });
    const recentIdle = makeWorkspace({ id: "ws2", lastOpenedAt: 300 });
    const olderIdle = makeWorkspace({ id: "ws3", lastOpenedAt: 100 });
    const layouts: Record<string, WorkspaceLayout> = {
      ws1: { root: leaf(makeSession({ sessionId: "s1" })), activeSessionId: "s1" },
      ws2: { root: null, activeSessionId: "" },
      ws3: { root: null, activeSessionId: "" },
    };

    const rows = collectRecentWorkspaces([running, recentIdle, olderIdle], layouts, 1);

    expect(rows.map((w) => w.id)).toEqual(["ws2"]);
  });

  it("treats a missing layout as no live pane", () => {
    const ws = makeWorkspace({ id: "ws1" });
    expect(collectRecentWorkspaces([ws], {}, 5).map((w) => w.id)).toEqual(["ws1"]);
  });

  it("includes a workspace whose only pane has exited", () => {
    const ws = makeWorkspace({ id: "ws1" });
    const layouts: Record<string, WorkspaceLayout> = {
      ws1: { root: leaf(makeSession({ sessionId: "s1", status: "exited" })), activeSessionId: "s1" },
    };

    expect(collectRecentWorkspaces([ws], layouts, 5).map((w) => w.id)).toEqual(["ws1"]);
  });

  it("excludes a blocked workspace", () => {
    const ws = makeWorkspace({ id: "ws1" });
    const layouts: Record<string, WorkspaceLayout> = {
      ws1: { root: leaf(makeSession({ sessionId: "s1", status: "blocked" })), activeSessionId: "s1" },
    };

    expect(collectRecentWorkspaces([ws], layouts, 5)).toEqual([]);
  });
});

describe("sortProjectsByActivity", () => {
  it("sorts by the most recent lastOpenedAt among a project's workspaces", () => {
    const p1 = makeProject({ id: "p1", createdAt: 1 });
    const p2 = makeProject({ id: "p2", createdAt: 2 });
    const ws1 = makeWorkspace({ id: "ws1", projectId: "p1", lastOpenedAt: 50 });
    const ws2 = makeWorkspace({ id: "ws2", projectId: "p2", lastOpenedAt: 900 });

    expect(sortProjectsByActivity([p1, p2], [ws1, ws2]).map((p) => p.id)).toEqual(["p2", "p1"]);
  });

  it("falls back to the project's own createdAt when it has no workspaces", () => {
    const older = makeProject({ id: "p1", createdAt: 10 });
    const newer = makeProject({ id: "p2", createdAt: 20 });

    expect(sortProjectsByActivity([older, newer], []).map((p) => p.id)).toEqual(["p2", "p1"]);
  });

  it("ranks a freshly created project with never-opened workspaces by its createdAt, not below an old empty project", () => {
    const freshWithWorkspaces = makeProject({ id: "p1", createdAt: 999 });
    const oldEmpty = makeProject({ id: "p2", createdAt: 1 });
    const neverOpened = makeWorkspace({ id: "ws1", projectId: "p1" });

    expect(sortProjectsByActivity([freshWithWorkspaces, oldEmpty], [neverOpened]).map((p) => p.id)).toEqual([
      "p1",
      "p2",
    ]);
  });

  it("prefers a workspace's real lastOpenedAt over the project's createdAt when it's more recent", () => {
    const p1 = makeProject({ id: "p1", createdAt: 1 });
    const p2 = makeProject({ id: "p2", createdAt: 999 });
    const openedRecently = makeWorkspace({ id: "ws1", projectId: "p1", lastOpenedAt: 5000 });

    expect(sortProjectsByActivity([p1, p2], [openedRecently]).map((p) => p.id)).toEqual(["p1", "p2"]);
  });
});

describe("formatWaitingMs", () => {
  it("uses a compact 'm'/'h'/'d' label", () => {
    expect(formatWaitingMs(30_000)).toBe("<1m");
    expect(formatWaitingMs(6 * 60_000)).toBe("6m");
    expect(formatWaitingMs(2 * 60 * 60_000)).toBe("2h");
    expect(formatWaitingMs(3 * 24 * 60 * 60_000)).toBe("3d");
  });
});
