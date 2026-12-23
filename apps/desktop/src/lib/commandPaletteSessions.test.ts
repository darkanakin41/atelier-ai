import { describe, expect, it } from "vitest";
import { commandPaletteSessions } from "@/lib/commandPaletteSessions";
import type { SessionMruEntry } from "@/store/sessionMru";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import type { Session } from "@/lib/workspaceTypes";

const workspace = (id: string): Workspace => ({
  id, type: "workbench", name: `name-${id}`, folder: `/${id}`, agentId: "claude", projectId: "p1", createdAt: 0, sessionCount: 0,
});
const layout = (session: Partial<Session>): WorkspaceLayout => ({
  root: { id: "leaf", type: "leaf", session: { sessionId: "s1", kind: "agent", status: "idle", ...session } } as WorkspaceLayout["root"],
  activeSessionId: "s1",
});
const entry = (overrides: Partial<SessionMruEntry>): SessionMruEntry => ({
  workspaceId: "a", sessionId: "s1", workspaceName: "old name", sessionKind: "agent", sessionName: "old title", agentId: "claude", timestamp: 5, ...overrides,
});

describe("commandPaletteSessions", () => {
  it("lists a live session that was never focused, without a time", () => {
    const layouts = { b: layout({ name: "Fix flaky checkout e2e", status: "exited", exitCode: 0 }) };
    expect(commandPaletteSessions([workspace("a"), workspace("b")], layouts, [])).toEqual([
      {
        workspaceId: "b", sessionId: "s1", workspaceName: "name-b", sessionKind: "agent",
        sessionName: "Fix flaky checkout e2e", status: "exited", exitCode: 0, timestamp: undefined,
      },
    ]);
  });

  it("prefers the live title and status to the recorded ones, and lists the session once", () => {
    const rows = commandPaletteSessions([workspace("a")], { a: layout({ name: "new title", status: "blocked" }) }, [entry({})]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sessionName: "new title", workspaceName: "name-a", status: "blocked", timestamp: 5 });
  });

  it("labels unnamed sessions as their pane headers do", () => {
    const leaves = [{ sessionId: "s1", kind: "agent" }, { sessionId: "s2", kind: "agent" }, { sessionId: "s3", kind: "terminal" }];
    const root = {
      id: "split", type: "split", direction: "horizontal", sizes: [],
      children: leaves.map((session) => ({ id: session.sessionId, type: "leaf", session: { status: "idle", ...session } })),
    } as unknown as WorkspaceLayout["root"];
    const rows = commandPaletteSessions([workspace("a")], { a: { root, activeSessionId: "s1" } }, []);
    expect(rows.map((row) => row.sessionName)).toEqual(["#01", "#02", "SHELL"]);
  });

  it("keeps a recorded session that is not live, unless its workspace is gone", () => {
    const rows = commandPaletteSessions([workspace("a")], {}, [entry({}), entry({ workspaceId: "gone", sessionId: "s2" })]);
    expect(rows.map((row) => [row.sessionId, row.sessionName, row.status])).toEqual([["s1", "old title", undefined]]);
  });
});
