import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type StatusPayload = { id: string; event: string };

export const statusTransport = {
  startLocal: (id: string) => invoke<string>("status_watch_start", { id }),
  stopLocal: (id: string) => invoke("status_watch_stop", { id }).catch(() => {}),
  startRemote: (id: string, host: string, path: string) =>
    invoke("status_watch_remote_start", { id, host, path }).catch(() => {}),
  stopRemote: (id: string) => invoke("status_watch_remote_stop", { id }).catch(() => {}),
  onStatus: (id: string, cb: (event: string) => void): (() => void) => {
    let off: (() => void) | undefined;
    let cancelled = false;
    listen<StatusPayload>("status-event", (e) => { if (e.payload.id === id) cb(e.payload.event); })
      .then((fn) => { if (cancelled) fn(); else off = fn; });
    return () => { cancelled = true; off?.(); };
  },
};
