/** Every root of a workspace, the primary one first. */
export function workspaceRoots({ folder, folders = [] }: { folder: string; folders?: string[] }): string[] {
  return [...new Set([folder, ...folders])];
}

/** The root that the panel shows, from the one stored per workspace. */
export function activeWorkspaceRoot(workspace: { id: string; folder: string; folders?: string[] }, storedRoots: Record<string, string>): string {
  const stored = storedRoots[workspace.id];
  return workspaceRoots(workspace).includes(stored) ? stored : workspace.folder;
}
