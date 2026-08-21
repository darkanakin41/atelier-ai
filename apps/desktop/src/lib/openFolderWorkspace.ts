import { open as openFolderDialog } from "@tauri-apps/plugin-dialog";
import { findOrCreateProjectByFolder } from "@/store/workspaces";
import { projectLabel } from "@/lib/workspaceGroups";
import type { AgentId } from "@/lib/agents";

type CreateWorkspace = (input: { name: string; folder: string; agentId: AgentId; projectId: string }) => Promise<string>;

// Opens the native folder picker and, on a selection, finds-or-creates the
// matching project and a workspace for that folder — the first-run "just
// open a folder" path, as opposed to the dashboard's named-project form.
// Returns the new workspace id, or undefined if the picker was cancelled.
export async function openFolderAsWorkspace(
  defaultAgentId: AgentId,
  createWorkspace: CreateWorkspace,
): Promise<string | undefined> {
  const folder = await openFolderDialog({ directory: true, multiple: false });
  if (typeof folder !== "string") return undefined;
  const projectId = await findOrCreateProjectByFolder(folder, defaultAgentId);
  return createWorkspace({ name: projectLabel(folder), folder, agentId: defaultAgentId, projectId });
}
