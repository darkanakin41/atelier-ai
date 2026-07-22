import { invoke } from "@tauri-apps/api/core";
import { subscribeById } from "./tauriEventSubscription";

type StatusPayload = { id: string; event: string; toolName?: string; toolTarget?: string };

/** Optional tool-call detail carried by the "tool" event and, when the Rust
 * side has it, a "blocked" event — see status_watch.rs's StatusEvent. */
export type StatusEventDetail = { toolName?: string; toolTarget?: string };

export const statusTransport = {
  startLocal: (id: string) => invoke<string>("status_watch_start", { id }),
  stopLocal: (id: string) => invoke("status_watch_stop", { id }).catch(() => {}),
  startRemote: (id: string, host: string, path: string) =>
    invoke("status_watch_remote_start", { id, host, path }).catch(() => {}),
  stopRemote: (id: string) => invoke("status_watch_remote_stop", { id }).catch(() => {}),
  onStatus: (id: string, cb: (event: string, detail: StatusEventDetail) => void): (() => void) =>
    subscribeById<StatusPayload>("status-event", id, (p) =>
      cb(p.event, { toolName: p.toolName, toolTarget: p.toolTarget }),
    ),
};
