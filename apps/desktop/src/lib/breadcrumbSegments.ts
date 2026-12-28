import type { BreadcrumbSegment } from "@/components/molecules/Breadcrumb";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import type { Project } from "@/store/projects";
import { collectLeaves } from "@/lib/paneTree";
import { sessionLabel } from "@/lib/sessionLabel";
import { settingsTabLabel } from "@/lib/settingsTabs";

export type MainView =
  | { kind: "workspace" }
  | { kind: "dashboard" }
  | { kind: "project"; projectId: string; tab?: "settings" }
  | { kind: "settings"; tab: string }
  | { kind: "usage" }
  | { kind: "attention" }
  | { kind: "machines" }
  // Not looked up from the workspace, which goes away before the last steps can be done.
  | { kind: "finish"; workspaceId: string; folder: string; remoteHost?: string }
  // With `base`, the commit both branches share, each side counts from it.
  | { kind: "compare"; leftWorkspaceId: string; rightWorkspaceId: string; base?: string };

export function isSameMainView(a: MainView, b: MainView): boolean {
  if (a.kind === "project" && b.kind === "project") return a.projectId === b.projectId;
  if (a.kind === "settings" && b.kind === "settings") return a.tab === b.tab;
  if (a.kind === "compare" && b.kind === "compare") {
    return a.leftWorkspaceId === b.leftWorkspaceId && a.rightWorkspaceId === b.rightWorkspaceId && a.base === b.base;
  }
  if (a.kind === "finish" && b.kind === "finish") {
    return a.workspaceId === b.workspaceId && a.folder === b.folder && a.remoteHost === b.remoteHost;
  }
  return a.kind === b.kind;
}

type WorkspaceLike = Pick<Workspace, "name" | "projectId">;
type ProjectLike = Pick<Project, "id" | "name">;

export type BreadcrumbActions = {
  openProject: (projectId: string) => void;
  closeMainView: () => void;
  resetSettingsTab: () => void;
};

function projectSegment(project: ProjectLike, openProject: BreadcrumbActions["openProject"]): BreadcrumbSegment {
  return { label: project.name, onClick: () => openProject(project.id) };
}

// The toolbar breadcrumb's content depends on which screen is current:
// workspace view walks Project > Workspace > Session, Dashboard/Usage/Project
// show their own name, and Settings anchors on whatever workspace (if any)
// was active before navigating there.
export function computeBreadcrumbSegments(params: {
  mainView: MainView;
  activeWorkspace: WorkspaceLike | undefined;
  activeWorkspaceProject: ProjectLike | undefined;
  viewingProject: ProjectLike | undefined;
  activeLayout: WorkspaceLayout | undefined;
  actions: BreadcrumbActions;
}): BreadcrumbSegment[] {
  const { mainView, activeWorkspace, activeWorkspaceProject, viewingProject, activeLayout, actions } = params;

  if (mainView.kind === "project") {
    return [{ label: viewingProject?.name ?? "Project" }];
  }

  if (mainView.kind === "usage") {
    return [{ label: "Usage" }];
  }

  if (mainView.kind === "attention") {
    return [{ label: "Attention Queue" }];
  }

  if (mainView.kind === "machines") {
    return [{ label: "Machines" }];
  }

  if (mainView.kind === "finish") {
    return [
      ...(activeWorkspaceProject ? [projectSegment(activeWorkspaceProject, actions.openProject)] : []),
      ...(activeWorkspace ? [{ label: activeWorkspace.name, onClick: actions.closeMainView }] : []),
      { label: "Finish" },
    ];
  }

  if (mainView.kind === "compare") {
    return [{ label: "Compare workspaces" }];
  }

  if (mainView.kind === "dashboard") {
    return [{ label: "Home" }];
  }

  if (mainView.kind === "settings") {
    const segments: BreadcrumbSegment[] = [];
    if (activeWorkspaceProject) {
      segments.push(projectSegment(activeWorkspaceProject, actions.openProject));
    } else if (activeWorkspace) {
      segments.push({ label: activeWorkspace.name, onClick: actions.closeMainView });
    }
    segments.push({ label: "Settings", onClick: actions.resetSettingsTab });
    segments.push({ label: settingsTabLabel(mainView.tab) });
    return segments;
  }

  if (!activeWorkspace) return [];
  const segments: BreadcrumbSegment[] = [];
  if (activeWorkspaceProject) {
    segments.push(projectSegment(activeWorkspaceProject, actions.openProject));
  }
  segments.push({ label: activeWorkspace.name });
  const leaves = activeLayout ? collectLeaves(activeLayout.root) : [];
  const activeLeafIndex = leaves.findIndex((l) => l.session.sessionId === activeLayout?.activeSessionId);
  if (activeLeafIndex !== -1) {
    const activeLeaf = leaves[activeLeafIndex];
    segments.push({ label: sessionLabel(activeLeaf.session, activeLeafIndex) });
  }
  return segments;
}
