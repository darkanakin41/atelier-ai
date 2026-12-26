/** Every root of a workspace, the primary one first. */
export function workspaceRoots({ folder, folders = [] }: { folder: string; folders?: string[] }): string[] {
  return [...new Set([folder, ...folders])];
}
