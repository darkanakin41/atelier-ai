import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import type { Workspace } from "@/store/workspaces";

const WORKSPACE_FILE_FILTER = { name: "Atelier Workspace", extensions: ["json"] };

// Shared by WorkspaceContextMenu and the command palette's workspace actions
// — prompts for a save path and writes the workspace as a portable .json.
export async function exportWorkspace(workspace: Workspace): Promise<void> {
  const exportObj = {
    version: 1,
    name: workspace.name,
    folder: workspace.folder,
    agentId: workspace.agentId,
    remoteHost: workspace.remoteHost ?? null,
    env: workspace.env ?? {},
    setup: workspace.setup ?? null,
    run: workspace.run ?? null,
  };
  const path = await save({
    defaultPath: `${workspace.name}.atelier.json`,
    filters: [WORKSPACE_FILE_FILTER],
  });
  if (!path) return;
  await invoke("write_text_file", { path, content: JSON.stringify(exportObj, null, 2) });
}
