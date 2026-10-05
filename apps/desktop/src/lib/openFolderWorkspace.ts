import { open as openFolderDialog } from "@tauri-apps/plugin-dialog";
import { findOrCreateProjectByFolder } from "@/store/workspaces";
import { useProjects } from "@/store/projects";
import { projectLabel } from "@/lib/workspaceGroups";
import { basename } from "@/lib/basename";
import type { AgentId } from "@/lib/agents";
import type { GitWorktreeInfo } from "@/lib/gitRepoInfo";

type CreateWorkspace = (input: { name: string; folder: string; agentId: AgentId; projectId: string; remoteHost?: string }) => Promise<string>;
type AddFolder = (projectId: string, folder: string) => Promise<void>;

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

// Always returns [] today (#411/#304): `File.path` is an Electron-only,
// non-standard extension that plain Chromium/WebView2 — what this app
// actually runs — does not expose, so the dropped `File` object here never
// carries a real filesystem path. A previous version of this function
// confidently claimed otherwise and was wrong; a code-quality review caught
// it before merge. Getting a real absolute path requires Tauri's own native
// drag-drop API (`getCurrentWebview().onDragDropEvent`), which conflicts
// with `dragDropEnabled: false` in tauri.conf.json (needed for the
// file-explorer-to-terminal drag, #223, to keep working on Windows/WebView2)
// — see #411 for the unresolved tradeoff. Kept as a real (if permanently
// empty) function rather than deleted so the drop zone's UI/filtering logic
// (below) stays in place for whenever that's resolved, and so callers keep
// getting an honest empty result instead of a wrong path.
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

// A git worktree joins the project it was found from (as one more folder)
// rather than getting a project of its own, and its workspace is named after
// its branch — what tells sibling worktrees apart at a glance.
export async function createWorktreeWorkspace(
  project: { id: string; host?: string; defaultAgentId: AgentId },
  worktree: Pick<GitWorktreeInfo, "path" | "branch">,
  addFolder: AddFolder,
  createWorkspace: CreateWorkspace,
): Promise<string> {
  await addFolder(project.id, worktree.path);
  return createWorkspace({
    name: worktree.branch ?? basename(worktree.path),
    folder: worktree.path,
    agentId: project.defaultAgentId,
    remoteHost: project.host,
    projectId: project.id,
  });
}
