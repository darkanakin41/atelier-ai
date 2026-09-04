import { invoke } from "@tauri-apps/api/core";

export function remoteLs(host: string, path: string): Promise<string[]> {
  return invoke<string[]>("remote_ls", { host, path });
}
