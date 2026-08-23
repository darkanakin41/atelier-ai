import { open as openFolderDialog } from "@tauri-apps/plugin-dialog";
import { findOrCreateProjectByFolder } from "@/store/workspaces";
import { useProjects } from "@/store/projects";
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
  const [id] = await openFoldersAsWorkspaces([folder], defaultAgentId, createWorkspace);
  return id;
}

// Reads the absolute filesystem paths of the folders dropped on the window
// (drag-and-drop entry, #304) — WebView2/Chromium annotate each dropped
// filesystem entry's File object with a non-standard `path`, still readable
// here because dragDropEnabled stays false (see tauri.conf.json) so Tauri
// never intercepts the drop and the browser's own drag-and-drop event fires
// instead. Entries the Chromium Entries API positively identifies as a
// regular file (not a directory) are dropped — a stray file dragged
// alongside a folder would otherwise become a workspace whose cwd isn't a
// directory. Reads `dataTransfer.items` (not `.files`) and pairs each
// `webkitGetAsEntry()` with that same item's own `getAsFile()`, rather than
// correlating separate `items`/`files` lists by index — `items` can also
// contain non-file entries (e.g. a dragged `text/uri-list`), which would
// otherwise misalign the two lists. The Entries API is best-effort (a
// `webkitGetAsEntry` miss, e.g. in a test environment, trusts the path
// instead of rejecting it).
export function extractDroppedFolderPaths(dataTransfer: DataTransfer): string[] {
  return Array.from(dataTransfer.items ?? [])
    .filter((item) => item.kind === "file")
    .map((item) => {
      const entry = item.webkitGetAsEntry?.();
      if (entry && !entry.isDirectory) return undefined;
      return (item.getAsFile?.() as (File & { path?: string }) | null)?.path;
    })
    .filter((path): path is string => !!path);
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
