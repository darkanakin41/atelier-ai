import type { FinishedSession } from "@/lib/finishedSessions";

export function makeFinishedSession(overrides: Partial<FinishedSession> = {}): FinishedSession {
  return {
    workspaceId: "ws1",
    scrollbackId: "sb1",
    sessionName: "update-deps",
    workspaceName: "deps",
    projectName: "atelier-ai",
    machine: "This machine",
    finishedAt: Date.now() - 18 * 60_000,
    seen: false,
    folders: ["/src/deps"],
    sharedWith: [],
    checkSharedWith: [],
    ...overrides,
  };
}
