import { invoke } from "@tauri-apps/api/core";

export const statusTransport = {
  startLocal: (id: string) => invoke<string>("status_watch_start", { id }),
  stopLocal: (id: string) => invoke("status_watch_stop", { id }).catch(() => {}),
  startRemote: (id: string, host: string, path: string) =>
    invoke("status_watch_remote_start", { id, host, path }).catch(() => {}),
  stopRemote: (id: string) => invoke("status_watch_remote_stop", { id }).catch(() => {}),
};
