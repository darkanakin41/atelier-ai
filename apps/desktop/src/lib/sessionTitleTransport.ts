import { invoke } from "@tauri-apps/api/core";
import { subscribeById } from "./tauriEventSubscription";

type SessionTitlePayload = { id: string; title: string };

export const sessionTitleTransport = {
  start: (id: string, cwd: string) =>
    invoke("session_title_watch_start", { id, cwd }).catch(() => {}),
  stop: (id: string) => invoke("session_title_watch_stop", { id }).catch(() => {}),
  onTitle: (id: string, cb: (title: string) => void): (() => void) =>
    subscribeById<SessionTitlePayload>("session-title", id, (p) => cb(p.title)),
};
