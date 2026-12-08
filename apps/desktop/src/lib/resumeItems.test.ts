import { describe, it, expect } from "vitest";
import { buildResumeItems, filterResumeItems, projectLastActivity } from "./resumeItems";
import { makeResumeItem } from "./liveSessionFixtures";
import type { Workspace, WorkspaceLayout, WorkspaceSnapshot } from "@/store/workspaces";
import type { Project } from "@/store/projects";
import type { Session } from "@/lib/workspaceTypes";

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws1",
    type: "workbench",
    name: "api-gateway",
    folder: "/src/api",
    agentId: "claude",
    projectId: "p1",
    createdAt: 100,
    sessionCount: 0,
    ...overrides,
  };
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return { id: "p1", name: "cistern", folders: [], defaultAgentId: "claude", createdAt: 50, ...overrides };
}

function makeSnapshot(overrides: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot {
  return { id: "old", type: "workbench", name: "pr-733-review", folder: "/src/vigil", agentId: "claude", projectId: "p1", lastOpenedAt: 300, ...overrides };
}

function liveLayout(session: Partial<Session> = {}): WorkspaceLayout {
  return { root: { id: "s1", type: "leaf", session: { sessionId: "s1", kind: "agent", status: "working", ...session } }, activeSessionId: "s1" };
}

describe("projectLastActivity", () => {
  it("takes the latest workspace open, or the project's creation when later or alone", () => {
    const project = makeProject({ createdAt: 50 });
    expect(projectLastActivity(project, [])).toBe(50);
    expect(projectLastActivity(project, [makeWorkspace({ lastOpenedAt: 400 }), makeWorkspace({ id: "w2", lastOpenedAt: 200 })])).toBe(400);
    expect(projectLastActivity(project, [makeWorkspace({ lastOpenedAt: undefined }), makeWorkspace({ id: "x", projectId: "other", lastOpenedAt: 900 })])).toBe(50);
  });
});

describe("buildResumeItems", () => {
  it("merges idle workspaces, every project and closed workspaces, most recent first", () => {
    const items = buildResumeItems({
      workspaces: [
        makeWorkspace({ id: "idle", name: "idle-ws", lastOpenedAt: 500 }),
        makeWorkspace({ id: "live", name: "live-ws", lastOpenedAt: 900 }),
        makeWorkspace({ id: "never", name: "never-opened", createdAt: 120, remoteHost: "forge" }),
      ],
      layouts: { live: liveLayout(), idle: liveLayout({ status: "exited" }) },
      projects: [makeProject(), makeProject({ id: "empty", name: "scratch", host: "forge", createdAt: 700 })],
      history: [
        makeSnapshot({ id: "old", lastOpenedAt: 300 }),
        makeSnapshot({ id: "idle", name: "still exists", lastOpenedAt: 999 }),
        makeSnapshot({ id: "orphan", name: "orphan", projectId: undefined, agentId: "opencode", remoteHost: "nas", lastOpenedAt: 10 }),
      ],
    });

    expect(items.map((i) => i.key)).toEqual([
      "project:p1",
      "project:empty",
      "workspace:idle",
      "closed:old",
      "workspace:never",
      "closed:orphan",
    ]);
    expect(items.find((i) => i.key === "project:p1")).toMatchObject({ detail: "3 workspaces", lastAt: 900, machine: "This machine" });
    expect(items.find((i) => i.key === "project:empty")).toMatchObject({ detail: "0 workspaces", machine: "forge", name: "scratch" });
    expect(items.find((i) => i.key === "workspace:idle")).toMatchObject({ name: "idle-ws", projectName: "cistern", detail: "Claude Code" });
    expect(items.find((i) => i.key === "workspace:never")).toMatchObject({ lastAt: 120, machine: "forge" });
    expect(items.find((i) => i.key === "closed:old")).toMatchObject({ kind: "closed", projectName: "cistern" });
    expect(items.find((i) => i.key === "closed:orphan")).toMatchObject({ projectName: undefined, machine: "nas", detail: "OpenCode" });
  });

  it("says 1 workspace in the singular", () => {
    const items = buildResumeItems({ workspaces: [makeWorkspace()], layouts: {}, projects: [makeProject()], history: [] });
    expect(items.find((i) => i.kind === "project")?.detail).toBe("1 workspace");
  });
});

describe("filterResumeItems", () => {
  const items = [
    makeResumeItem({ id: "a", name: "api-gateway", projectName: "cistern", machine: "forge" }),
    makeResumeItem({ id: "b", kind: "project", name: "Foundry", projectName: undefined, machine: "This machine" }),
    makeResumeItem({ id: "c", kind: "closed", name: "pr-733", projectName: "vigil", machine: "studio-mac" }),
  ];

  it("keeps everything for All and an empty query", () => {
    expect(filterResumeItems(items, "all", "  ")).toEqual(items);
  });

  it("keeps one kind", () => {
    expect(filterResumeItems(items, "closed", "").map((i) => i.id)).toEqual(["c"]);
  });

  it("matches name, project and machine, ignoring case", () => {
    expect(filterResumeItems(items, "all", "FOUND").map((i) => i.id)).toEqual(["b"]);
    expect(filterResumeItems(items, "all", "vigil").map((i) => i.id)).toEqual(["c"]);
    expect(filterResumeItems(items, "all", "forge").map((i) => i.id)).toEqual(["a"]);
    expect(filterResumeItems(items, "workspace", "vigil")).toEqual([]);
  });
});
