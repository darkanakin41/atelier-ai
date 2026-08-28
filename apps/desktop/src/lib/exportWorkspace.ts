import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import type { Workspace } from "@/store/workspaces";
import type { ConfirmOptions } from "@/lib/useConfirm";

const WORKSPACE_FILE_FILTER = { name: "Atelier Workspace", extensions: ["json"] };

// Shared by WorkspaceContextMenu and the command palette's workspace actions
// — prompts for a save path and writes the workspace as a portable .json.
// `includeEnv` is decided by the caller (see confirmAndExportWorkspace below)
// — env vars commonly hold secrets, so this never includes them silently.
export async function exportWorkspace(workspace: Workspace, includeEnv: boolean): Promise<void> {
  const exportObj = {
    version: 1,
    name: workspace.name,
    folder: workspace.folder,
    agentId: workspace.agentId,
    remoteHost: workspace.remoteHost ?? null,
    env: includeEnv ? (workspace.env ?? {}) : {},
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

// Env vars commonly hold secrets (API keys, tokens) that would otherwise be
// written to the exported file in plaintext with no indication to the user
// (#406) — gate inclusion behind an explicit confirm, defaulting to
// excluded, rather than exporting them silently. Skips the prompt entirely
// when there's nothing to protect. Shared by both trigger sites
// (WorkspaceContextMenu, CommandPalette) so the confirm copy and the
// secure-by-default behavior can't drift between them.
export async function confirmAndExportWorkspace(
  workspace: Workspace,
  confirm: (options: ConfirmOptions) => Promise<boolean>,
): Promise<void> {
  const hasEnv = Object.keys(workspace.env ?? {}).length > 0;
  const includeEnv = hasEnv
    ? await confirm({
        title: "Include environment variables?",
        description:
          "This workspace has environment variables configured — they may include API keys or tokens, and will be stored in plaintext in the exported file if included.",
        confirmLabel: "Include",
        cancelLabel: "Exclude",
      })
    : false;
  await exportWorkspace(workspace, includeEnv);
}
