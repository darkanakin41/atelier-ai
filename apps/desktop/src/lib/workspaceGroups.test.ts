import { describe, it, expect } from "vitest";
import { groupWorkspaces, projectLabel } from "@/lib/workspaceGroups";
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

  it("renders a group for a project with zero workspaces", () => {
    const project = makeProject({ id: "p1", name: "Atelier" });
    const { groups } = groupWorkspaces([], [project], idle);
    expect(groups).toEqual([{ kind: "project", key: "p1", label: "Atelier", host: undefined, workspaces: [] }]);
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
    expect(groups).toEqual([{ kind: "project", key: "p1", label: "Atelier", host: undefined, workspaces: [ws] }]);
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

  it("sorts groups alphabetically by project name", () => {
    const zeta = makeProject({ id: "z", name: "Zeta" });
    const alpha = makeProject({ id: "a", name: "Alpha" });
    const wsZ = makeWs({ id: "wz", projectId: "z" });
    const wsA = makeWs({ id: "wa", projectId: "a" });
    const { groups } = groupWorkspaces([wsZ, wsA], [zeta, alpha], idle);
    expect(groups.map((g) => g.label)).toEqual(["Alpha", "Zeta"]);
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
