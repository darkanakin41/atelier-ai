import { Channel, invoke } from "@tauri-apps/api/core";

// What the check_update / install_update commands (src-tauri/src/commands/updates.rs) exchange.
export type AvailableUpdate = { version: string; notes: string | null; installable: boolean };
export type UpdateProgress = { downloaded: number; total: number | null };

// Where a build that cannot replace itself, such as a .deb, gets the new version.
export const RELEASES_URL = "https://github.com/darkanakin41/atelier-ai/releases/latest";

export function downloadPercent({ downloaded, total }: UpdateProgress): number | undefined {
  return total ? Math.min(100, Math.floor((downloaded / total) * 100)) : undefined;
}

export function checkForUpdate(): Promise<AvailableUpdate | null> {
  return invoke<AvailableUpdate | null>("check_update");
}

// Resolves only on failure in practice: on success the app restarts into the new version.
export function installUpdate(onProgress: (progress: UpdateProgress) => void): Promise<void> {
  const progress = new Channel<UpdateProgress>();
  progress.onmessage = onProgress;
  return invoke<void>("install_update", { progress });
}
