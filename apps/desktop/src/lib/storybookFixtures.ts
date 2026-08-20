import type { Workspace } from "@/store/workspaces";

export function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws-1",
    type: "workbench",
    name: "atelier-ai",
    folder: "/home/user/atelier-ai",
    agentId: "claude",
    projectId: "p1",
    createdAt: 1000,
    sessionCount: 0,
    ...overrides,
  };
}
