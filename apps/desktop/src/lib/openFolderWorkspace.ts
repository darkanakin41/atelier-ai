import { open as openFolderDialog } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { findOrCreateProjectByFolder } from "@/store/workspaces";
import { useProjects } from "@/store/projects";
import { projectLabel } from "@/lib/workspaceGroups";
import type { AgentId } from "@/lib/agents";

// Shared by the first-run Dashboard and the sidebar's empty state so the two
// entry points read as the same action.
export const OPEN_FOLDER_LABEL = "Open a folder…";

type CreateWorkspace = (input: {
  name: string;
  folder: string;
  agentId: AgentId;
  projectId: string;
  remoteHost?: string;
}) => Promise<string>;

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
  const [id] = await openFoldersAsWorkspaces([folder], defaultAgentId, createWorkspace);
  return id;
}

// Remote counterpart of openFolderAsWorkspace: the folder was already picked
// on `remoteHost` (via RemoteFolderPicker), so there's no dialog to open.
export async function openRemoteFolderAsWorkspace(
  folder: string,
  remoteHost: string,
  agentId: AgentId,
  createWorkspace: CreateWorkspace,
): Promise<string> {
  const projectId = await findOrCreateProjectByFolder(folder, agentId, remoteHost);
  return createWorkspace({ name: projectLabel(folder), folder, agentId, projectId, remoteHost });
}

export async function launchRemoteFolderAsWorkspace(
  folder: string,
  remoteHost: string,
  agentId: AgentId,
  createWorkspace: CreateWorkspace,
  launch: (workspaceId: string) => void,
): Promise<void> {
  try {
    launch(await openRemoteFolderAsWorkspace(folder, remoteHost, agentId, createWorkspace));
  } catch {
    toast.error(`Couldn't open the folder on ${remoteHost}`);
  }
}

// Thrown by openFoldersAsWorkspaces when creation fails partway through —
// carries the workspace ids that *did* get created (and persisted) before
// the failure, so the caller can still open them instead of stranding the
// user with silently-created, silently-orphaned workspaces.
export class OpenFoldersError extends Error {
  constructor(
    public readonly createdIds: string[],
    public readonly reason: unknown,
  ) {
    super("Failed to open one or more dropped folders");
  }
}

// Creates one workspace per dropped folder, all inside a single project —
// the first folder finds-or-creates the project (same rule as a single
// folder drop/open), every following folder joins that same project instead
// of getting one of its own. Returns the created workspace ids in the same
// order as `folders`.
export async function openFoldersAsWorkspaces(
  folders: string[],
  defaultAgentId: AgentId,
  createWorkspace: CreateWorkspace,
): Promise<string[]> {
  if (folders.length === 0) return [];
  const [first, ...rest] = folders;
  let projectId: string;
  try {
    projectId = await findOrCreateProjectByFolder(first, defaultAgentId);
    // If addFolder fails partway through `rest`, the project may already
    // persist the folders that succeeded before this one — accepted here,
    // same as the folder-picker path: a local-store write failing partway
    // through is rare enough not to warrant a compensating rollback.
    for (const folder of rest) {
      await useProjects.getState().addFolder(projectId, folder);
    }
  } catch (err) {
    throw new OpenFoldersError([], err);
  }
  const ids: string[] = [];
  for (const folder of folders) {
    try {
      ids.push(await createWorkspace({ name: projectLabel(folder), folder, agentId: defaultAgentId, projectId }));
    } catch (err) {
      throw new OpenFoldersError(ids, err);
    }
  }
  return ids;
}
