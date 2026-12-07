import { describe, it, expect } from "vitest";
import { groupRollup, groupWorkspaces, projectLabel } from "@/lib/workspaceGroups";
import type { Workspace } from "@/store/workspaces";
import type { Project } from "@/store/projects";

function makeWs(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: crypto.randomUUID(),
    type: "workbench",
    name: "Session",
    folder: "/home/user/project",
    agentId: "claude",
    projectId: "p1",
    createdAt: 0,
    sessionCount: 0,
    ...overrides,
  };
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: "p1",
    name: "Atelier",
    folders: [],
    defaultAgentId: "claude",
    createdAt: 0,
    ...overrides,
  };
}

const idle = () => "idle" as const;

describe("groupWorkspaces", () => {
  it("excludes pinned workspaces from groups and returns them separately, alphabetically sorted", () => {
    const a = makeWs({ id: "a", name: "Bravo", pinned: true });
    const b = makeWs({ id: "b", name: "Alpha", pinned: true });
    const { pinned, groups } = groupWorkspaces([a, b], [], idle);
    expect(pinned.map((w) => w.id)).toEqual(["b", "a"]);
    expect(groups).toEqual([]);
  });

  it("does not render a group for a project with zero workspaces", () => {
    const empty = makeProject({ id: "p1", name: "Empty" });
    const active = makeProject({ id: "p2", name: "Active" });
    const { groups } = groupWorkspaces([makeWs({ projectId: "p2" })], [empty, active], idle);
    expect(groups.map((g) => g.key)).toEqual(["p2"]);
  });

  it("renders a group for an empty project again once a workspace is added to it", () => {
    const project = makeProject({ id: "p1", name: "Atelier" });
    expect(groupWorkspaces([], [project], idle).groups).toEqual([]);
    const ws = makeWs({ projectId: "p1" });
    expect(groupWorkspaces([ws], [project], idle).groups.map((g) => g.key)).toEqual(["p1"]);
  });

  it("does not render an empty group for a project whose only workspaces are pinned", () => {
    const project = makeProject({ id: "p1", name: "Atelier" });
    const ws = makeWs({ projectId: "p1", pinned: true });
    const { pinned, groups } = groupWorkspaces([ws], [project], idle);
    expect(pinned).toEqual([ws]);
    expect(groups).toEqual([]);
  });

  it("groups workspaces by their project id, labeled by the project's name", () => {
    const project = makeProject({ id: "p1", name: "Atelier" });
    const ws = makeWs({ projectId: "p1" });
    const { groups } = groupWorkspaces([ws], [project], idle);
    expect(groups).toEqual([{ kind: "project", key: "p1", label: "Atelier", host: undefined, workspaces: [ws], blockedCount: 0, workingCount: 0 }]);
  });

  it("surfaces the project's host on the group", () => {
    const project = makeProject({ id: "p1", name: "Remote", host: "myhost" });
    const ws = makeWs({ projectId: "p1" });
    const { groups } = groupWorkspaces([ws], [project], idle);
    expect(groups[0].host).toBe("myhost");
  });

  it('labels a workspace whose project no longer exists as "Unknown project"', () => {
    const ws = makeWs({ projectId: "missing" });
    const { groups } = groupWorkspaces([ws], [], idle);
    expect(groups[0].label).toBe("Unknown project");
  });

  it("sorts quiet groups alphabetically by project name", () => {
    const zeta = makeProject({ id: "z", name: "Zeta" });
    const alpha = makeProject({ id: "a", name: "Alpha" });
    const wsZ = makeWs({ id: "wz", projectId: "z" });
    const wsA = makeWs({ id: "wa", projectId: "a" });
    const { groups } = groupWorkspaces([wsZ, wsA], [zeta, alpha], idle);
    expect(groups.map((g) => g.label)).toEqual(["Alpha", "Zeta"]);
  });

  it("orders projects by attention, then recency, then name", () => {
    const blocked = makeProject({ id: "blocked", name: "Zulu" });
    const running = makeProject({ id: "running", name: "Yankee" });
    const older = makeProject({ id: "older", name: "Alpha" });
    const newer = makeProject({ id: "newer", name: "Bravo" });
    const statusOf = (ws: Workspace) =>
      ws.id === "blocked" ? ("blocked" as const) : ws.id === "running" ? ("working" as const) : ("idle" as const);
    const { groups } = groupWorkspaces(
      [
        makeWs({ id: "blocked", projectId: "blocked" }),
        makeWs({ id: "running", projectId: "running" }),
        makeWs({ id: "older", projectId: "older", lastOpenedAt: 100 }),
        makeWs({ id: "newer", projectId: "newer", lastOpenedAt: 200 }),
      ],
      [blocked, running, older, newer],
      statusOf,
    );
    expect(groups.map((g) => g.label)).toEqual(["Zulu", "Yankee", "Bravo", "Alpha"]);
  });

  it("rolls up blocked and working counts per group", () => {
    const project = makeProject({ id: "p1" });
    const statusOf = (ws: Workspace) => (ws.id === "b" ? ("blocked" as const) : ws.id === "r" ? ("working" as const) : ("idle" as const));
    const { groups } = groupWorkspaces(
      [makeWs({ id: "b", projectId: "p1" }), makeWs({ id: "r", projectId: "p1" }), makeWs({ id: "i", projectId: "p1" })],
      [project],
      statusOf,
      (ws) => (ws.id === "b" ? 2 : 0),
    );
    expect(groups[0].blockedCount).toBe(2);
    expect(groups[0].workingCount).toBe(1);
    expect(groupRollup(groups[0])).toBe("2 blocked · 1 running");
  });

  it("emits an empty rollup for a quiet group", () => {
    expect(groupRollup({ blockedCount: 0, workingCount: 0 })).toBe("");
  });

  it("groups multiple workspaces under the same project together", () => {
    const project = makeProject({ id: "p1", name: "Atelier" });
    const ws1 = makeWs({ id: "w1", projectId: "p1" });
    const ws2 = makeWs({ id: "w2", projectId: "p1" });
    const { groups } = groupWorkspaces([ws1, ws2], [project], idle);
    expect(groups).toHaveLength(1);
    expect(groups[0].workspaces.map((w) => w.id).sort()).toEqual(["w1", "w2"]);
  });
});

describe("projectLabel", () => {
  it("derives the label from the folder's last path segment, for both / and \\ separators", () => {
    expect(projectLabel("/home/me/atelier-ai")).toBe("atelier-ai");
    expect(projectLabel("C:\\Users\\me\\atelier-ai")).toBe("atelier-ai");
  });

  it("strips a trailing separator", () => {
    expect(projectLabel("/home/me/atelier-ai/")).toBe("atelier-ai");
  });

  it('falls back to "Other" for an empty folder', () => {
    expect(projectLabel("")).toBe("Other");
  });
});
