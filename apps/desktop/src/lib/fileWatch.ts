import { invoke } from "@tauri-apps/api/core";

export function startFileWatch(id: string, path: string): Promise<void> {
  return invoke("start_file_watch", { id, path });
}

export function stopFileWatch(id: string): Promise<void> {
  return invoke("stop_file_watch", { id });
}
