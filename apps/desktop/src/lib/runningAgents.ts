import { collectLeaves } from "@/lib/paneTree";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

// Quitting or restarting the app terminates these, so both ask first.
export function hasRunningAgents(layouts: Record<string, WorkspaceLayout>): boolean {
  return Object.values(layouts).some((l) =>
    collectLeaves(l.root).some((leaf) => leaf.session.status === "working" || leaf.session.status === "blocked"),
  );
}
