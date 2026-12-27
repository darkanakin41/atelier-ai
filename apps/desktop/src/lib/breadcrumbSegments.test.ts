import { describe, expect, it, vi } from "vitest";
import { computeBreadcrumbSegments, isSameMainView, type MainView } from "@/lib/breadcrumbSegments";
import { makeLeaf } from "@/lib/paneTree";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

const WORKSPACE = { name: "Atelier", projectId: "p1" };
const PROJECT = { id: "p1", name: "Acme" };

function actions() {
  return { openProject: vi.fn(), closeMainView: vi.fn(), resetSettingsTab: vi.fn() };
}

describe("computeBreadcrumbSegments", () => {
  it("project view: renders the viewed project's name as the only, current segment", () => {
    const mainView: MainView = { kind: "project", projectId: "p1" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: undefined,
      activeWorkspaceProject: undefined,
      viewingProject: PROJECT,
      activeLayout: undefined,
      actions: actions(),
    });
    expect(segments).toEqual([{ label: "Acme" }]);
  });

  it("project view: falls back to 'Project' when the project can't be found", () => {
    const mainView: MainView = { kind: "project", projectId: "missing" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: undefined,
      activeWorkspaceProject: undefined,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: actions(),
    });
    expect(segments).toEqual([{ label: "Project" }]);
  });

  it("usage view: renders 'Usage' as the only, current segment", () => {
    const mainView: MainView = { kind: "usage" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: WORKSPACE,
      activeWorkspaceProject: PROJECT,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: actions(),
    });
    expect(segments).toEqual([{ label: "Usage" }]);
  });

  it("dashboard view: renders 'Home' rather than the workspace still mounted behind it", () => {
    const mainView: MainView = { kind: "dashboard" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: WORKSPACE,
      activeWorkspaceProject: PROJECT,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: actions(),
    });
    expect(segments).toEqual([{ label: "Home" }]);
  });

  it("compare view: renders 'Compare workspaces' as the only, current segment", () => {
    const mainView: MainView = { kind: "compare", leftWorkspaceId: "w1", rightWorkspaceId: "w2" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: WORKSPACE,
      activeWorkspaceProject: PROJECT,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: actions(),
    });
    expect(segments).toEqual([{ label: "Compare workspaces" }]);
  });

  it("machines view: renders 'Machines' as the only, current segment", () => {
    const mainView: MainView = { kind: "machines" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: WORKSPACE,
      activeWorkspaceProject: PROJECT,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: actions(),
    });
    expect(segments).toEqual([{ label: "Machines" }]);
  });

  it("attention view: renders 'Attention Queue' as the only, current segment", () => {
    const mainView: MainView = { kind: "attention" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: WORKSPACE,
      activeWorkspaceProject: PROJECT,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: actions(),
    });
    expect(segments).toEqual([{ label: "Attention Queue" }]);
  });

  it("settings view: prefixes with the active workspace's project when one exists", () => {
    const act = actions();
    const mainView: MainView = { kind: "settings", tab: "notifications" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: WORKSPACE,
      activeWorkspaceProject: PROJECT,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: act,
    });
    expect(segments.map((s) => s.label)).toEqual(["Acme", "Settings", "Notifications"]);
    segments[0].onClick?.();
    expect(act.openProject).toHaveBeenCalledWith("p1");
  });

  it("settings view: falls back to the workspace name when it has no project", () => {
    const act = actions();
    const mainView: MainView = { kind: "settings", tab: "general" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: WORKSPACE,
      activeWorkspaceProject: undefined,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: act,
    });
    expect(segments.map((s) => s.label)).toEqual(["Atelier", "Settings", "General"]);
    segments[0].onClick?.();
    expect(act.closeMainView).toHaveBeenCalledTimes(1);
  });

  it("settings view: omits the leading segment when there's no active workspace", () => {
    const mainView: MainView = { kind: "settings", tab: "about" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: undefined,
      activeWorkspaceProject: undefined,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: actions(),
    });
    expect(segments.map((s) => s.label)).toEqual(["Settings", "About"]);
  });

  it("settings view: falls back to the raw tab id for an unknown tab", () => {
    const mainView: MainView = { kind: "settings", tab: "madeUpTab" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: undefined,
      activeWorkspaceProject: undefined,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: actions(),
    });
    expect(segments.map((s) => s.label)).toEqual(["Settings", "madeUpTab"]);
  });

  it("settings view: clicking Settings resets the tab", () => {
    const act = actions();
    const mainView: MainView = { kind: "settings", tab: "usage" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: undefined,
      activeWorkspaceProject: undefined,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: act,
    });
    segments[0].onClick?.();
    expect(act.resetSettingsTab).toHaveBeenCalledTimes(1);
  });

  it("workspace view: returns no segments when there is no active workspace", () => {
    const mainView: MainView = { kind: "workspace" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: undefined,
      activeWorkspaceProject: undefined,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: actions(),
    });
    expect(segments).toEqual([]);
  });

  it("workspace view: Project > Workspace when there's no active session", () => {
    const mainView: MainView = { kind: "workspace" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: WORKSPACE,
      activeWorkspaceProject: PROJECT,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: actions(),
    });
    expect(segments.map((s) => s.label)).toEqual(["Acme", "Atelier"]);
  });

  it("workspace view: omits the project segment when the workspace has none", () => {
    const mainView: MainView = { kind: "workspace" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: WORKSPACE,
      activeWorkspaceProject: undefined,
      viewingProject: undefined,
      activeLayout: undefined,
      actions: actions(),
    });
    expect(segments.map((s) => s.label)).toEqual(["Atelier"]);
  });

  it("workspace view: appends the active session's label", () => {
    const leaf = makeLeaf({ sessionId: "s1", kind: "agent", status: "working" });
    const layout: WorkspaceLayout = { root: leaf, activeSessionId: "s1" };
    const mainView: MainView = { kind: "workspace" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: WORKSPACE,
      activeWorkspaceProject: PROJECT,
      viewingProject: undefined,
      activeLayout: layout,
      actions: actions(),
    });
    expect(segments.map((s) => s.label)).toEqual(["Acme", "Atelier", "#01"]);
  });

  it("workspace view: does not append a status suffix for a blocked active session", () => {
    const leaf = makeLeaf({ sessionId: "s1", kind: "agent", status: "blocked", name: "Refactor" });
    const layout: WorkspaceLayout = { root: leaf, activeSessionId: "s1" };
    const mainView: MainView = { kind: "workspace" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: WORKSPACE,
      activeWorkspaceProject: undefined,
      viewingProject: undefined,
      activeLayout: layout,
      actions: actions(),
    });
    expect(segments.map((s) => s.label)).toEqual(["Atelier", "Refactor"]);
  });

  it("workspace view: ignores a layout whose active session id doesn't match any leaf", () => {
    const leaf = makeLeaf({ sessionId: "s1", kind: "agent", status: "working" });
    const layout: WorkspaceLayout = { root: leaf, activeSessionId: "missing" };
    const mainView: MainView = { kind: "workspace" };
    const segments = computeBreadcrumbSegments({
      mainView,
      activeWorkspace: WORKSPACE,
      activeWorkspaceProject: undefined,
      viewingProject: undefined,
      activeLayout: layout,
      actions: actions(),
    });
    expect(segments.map((s) => s.label)).toEqual(["Atelier"]);
  });
});

describe("isSameMainView", () => {
  it("treats two views of the same parameterless kind as the same", () => {
    expect(isSameMainView({ kind: "dashboard" }, { kind: "dashboard" })).toBe(true);
  });

  it("treats different kinds as different", () => {
    expect(isSameMainView({ kind: "dashboard" }, { kind: "usage" })).toBe(false);
    expect(isSameMainView({ kind: "project", projectId: "p1" }, { kind: "workspace" })).toBe(false);
  });

  it("compares project views by project id", () => {
    expect(isSameMainView({ kind: "project", projectId: "p1" }, { kind: "project", projectId: "p1" })).toBe(true);
    expect(isSameMainView({ kind: "project", projectId: "p1" }, { kind: "project", projectId: "p2" })).toBe(false);
  });

  it("compares settings views by tab", () => {
    expect(isSameMainView({ kind: "settings", tab: "general" }, { kind: "settings", tab: "general" })).toBe(true);
    expect(isSameMainView({ kind: "settings", tab: "general" }, { kind: "settings", tab: "machines" })).toBe(false);
  });
});

it("tells a comparison from a shared commit from an ordinary one", () => {
  const ordinary: MainView = { kind: "compare", leftWorkspaceId: "w1", rightWorkspaceId: "w2" };
  expect(isSameMainView(ordinary, { ...ordinary, base: undefined })).toBe(true);
  expect(isSameMainView(ordinary, { ...ordinary, base: "abc" })).toBe(false);
});

describe("finish view", () => {
  const view: MainView = { kind: "finish", workspaceId: "w1", folder: "/wt" };

  it("sits under its project and its workspace", () => {
    const params = { mainView: view, viewingProject: undefined, activeLayout: undefined, actions: actions() };
    const labels = (segments: { label: string }[]) => segments.map((segment) => segment.label);
    expect(labels(computeBreadcrumbSegments({ ...params, activeWorkspace: WORKSPACE, activeWorkspaceProject: PROJECT }))).toEqual([PROJECT.name, WORKSPACE.name, "Finish"]);
    expect(labels(computeBreadcrumbSegments({ ...params, activeWorkspace: undefined, activeWorkspaceProject: undefined }))).toEqual(["Finish"]);
  });

  it("is another view for another folder or machine", () => {
    expect(isSameMainView(view, { ...view })).toBe(true);
    expect(isSameMainView(view, { ...view, folder: "/other" })).toBe(false);
    expect(isSameMainView(view, { ...view, remoteHost: "box" })).toBe(false);
  });
});
