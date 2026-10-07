import { describe, it, expect } from "vitest";
import { mruWorkspaceOrder, sidebarWorkspaceOrder } from "@/lib/workspaceOrder";
import type { Workspace } from "@/store/workspaces";
import type { Project } from "@/store/projects";

const ws = (id: string, over: Partial<Workspace> = {}) =>
  ({ id, name: id, projectId: "p", folder: `/${id}`, agentId: "claude", ...over }) as Workspace;
const project = (id: string, name: string) => ({ id, name }) as Project;

describe("sidebarWorkspaceOrder", () => {
  const projects = [project("pb", "Beta"), project("pa", "Alpha")];
  const workspaces = [
    ws("b1", { projectId: "pb" }),
    ws("a1", { projectId: "pa" }),
    ws("pinned", { projectId: "pb", pinned: true }),
  ];

  it("lists pinned workspaces first, then project groups alphabetically", () => {
    expect(sidebarWorkspaceOrder(workspaces, projects, {}, []).map((w) => w.id)).toEqual(["pinned", "a1", "b1"]);
  });

  it("skips collapsed groups but keeps pinned workspaces", () => {
    expect(sidebarWorkspaceOrder(workspaces, projects, {}, ["pb"]).map((w) => w.id)).toEqual(["pinned", "a1"]);
  });
});

describe("mruWorkspaceOrder", () => {
  const workspaces = [ws("old", { lastOpenedAt: 1 }), ws("never"), ws("new", { lastOpenedAt: 3 }), ws("mid", { lastOpenedAt: 2 })];

  it("sorts by most recently opened, never-opened last", () => {
    expect(mruWorkspaceOrder(workspaces, undefined)).toEqual(["new", "mid", "old", "never"]);
  });

  it("puts the active workspace first", () => {
    expect(mruWorkspaceOrder(workspaces, "old")).toEqual(["old", "new", "mid", "never"]);
  });

  it("ignores an unknown active id", () => {
    expect(mruWorkspaceOrder(workspaces, "gone")).toEqual(["new", "mid", "old", "never"]);
  });
});
