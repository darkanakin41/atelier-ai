import type { Workspace, WorkspaceLayout, WorkspaceSnapshot } from "@/store/workspaces";
import type { Project } from "@/store/projects";
import { AGENTS } from "@/lib/agents";
import { hasLiveAgentSession, machineLabel } from "@/lib/liveSessions";

export type ResumeKind = "workspace" | "project" | "closed";
export type ResumeFilter = "all" | ResumeKind;

export const RESUME_FILTERS: readonly ResumeFilter[] = ["all", "workspace", "project", "closed"];

export type ResumeItem = {
  key: string;
  kind: ResumeKind;
  id: string;
  name: string;
  projectName?: string;
  machine: string;
  detail: string;
  lastAt: number;
};

type ResumeSources = {
  workspaces: Workspace[];
  layouts: Record<string, WorkspaceLayout>;
  projects: Project[];
  history: WorkspaceSnapshot[];
};

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

// A project is as recent as its most recently opened workspace, and never older
// than its own creation, so a new empty project does not sink below old ones.
export function projectLastActivity(project: Project, workspaces: Workspace[]): number {
  return workspaces
    .filter((ws) => ws.projectId === project.id)
    .reduce((latest, ws) => Math.max(latest, ws.lastOpenedAt ?? 0), project.createdAt);
}

// Workspaces without a live session, every project, and closed workspaces,
// most recent first. A workspace with a live session belongs to Live instead.
export function buildResumeItems({ workspaces, layouts, projects, history }: ResumeSources): ResumeItem[] {
  const projectNameById = new Map(projects.map((p) => [p.id, p.name]));
  const workspaceIds = new Set(workspaces.map((ws) => ws.id));

  const workspaceItems: ResumeItem[] = workspaces
    .filter((ws) => !hasLiveAgentSession(ws.id, layouts))
    .map((ws) => ({
      key: `workspace:${ws.id}`,
      kind: "workspace",
      id: ws.id,
      name: ws.name,
      projectName: projectNameById.get(ws.projectId),
      machine: machineLabel(ws.remoteHost),
      detail: AGENTS[ws.agentId].label,
      lastAt: ws.lastOpenedAt ?? ws.createdAt,
    }));

  const projectItems: ResumeItem[] = projects.map((project) => ({
    key: `project:${project.id}`,
    kind: "project",
    id: project.id,
    name: project.name,
    machine: machineLabel(project.host),
    detail: plural(workspaces.filter((ws) => ws.projectId === project.id).length, "workspace"),
    lastAt: projectLastActivity(project, workspaces),
  }));

  const closedItems: ResumeItem[] = history
    .filter((snapshot) => !workspaceIds.has(snapshot.id))
    .map((snapshot) => ({
      key: `closed:${snapshot.id}`,
      kind: "closed",
      id: snapshot.id,
      name: snapshot.name,
      projectName: snapshot.projectId ? projectNameById.get(snapshot.projectId) : undefined,
      machine: machineLabel(snapshot.remoteHost),
      detail: AGENTS[snapshot.agentId].label,
      lastAt: snapshot.lastOpenedAt,
    }));

  return [...workspaceItems, ...projectItems, ...closedItems].sort((a, b) => b.lastAt - a.lastAt);
}

export function filterResumeItems(items: ResumeItem[], filter: ResumeFilter, query: string): ResumeItem[] {
  const needle = query.trim().toLowerCase();
  return items.filter((item) => {
    if (filter !== "all" && item.kind !== filter) return false;
    if (!needle) return true;
    return [item.name, item.projectName ?? "", item.machine].some((field) => field.toLowerCase().includes(needle));
  });
}
