import { invoke } from "@tauri-apps/api/core";
import { isNotFoundError } from "@/lib/error";

// Multi-root context synthesis only activates with 2+ secondary folders — a
// lone secondary folder is stored but doesn't trigger it (see Workspace.folders).
export function isMultiRoot(folders?: string[]): boolean {
  return (folders?.length ?? 0) > 1;
}

async function readClaudeMd(folder: string): Promise<string> {
  try {
    return await invoke<string>("local_read_file", { path: `${folder}/CLAUDE.md` });
  } catch (e) {
    if (isNotFoundError(e)) return "";
    throw e;
  }
}

// Synthesizes the merged launch context for a multi-root workspace by reading
// each root's CLAUDE.md and concatenating them, headed by their source
// folder. A missing CLAUDE.md in any root is skipped silently (not an error).
// With no secondary folders, this matches ClaudeMdEditor's existing
// single-folder read: the primary folder's raw content, or "" if it too is
// missing — no header added, since there's nothing to disambiguate.
export async function buildMultiRootContext(folder: string, folders?: string[]): Promise<string> {
  if (!folders || folders.length === 0) {
    return (await readClaudeMd(folder)).trim();
  }
  const sections: string[] = [];
  for (const root of [folder, ...folders]) {
    const content = (await readClaudeMd(root)).trim();
    if (!content) continue;
    sections.push(`## Context from ${root}\n\n${content}`);
  }
  return sections.join("\n\n");
}
