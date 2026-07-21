import { invoke } from "@tauri-apps/api/core";
import { subscribeById } from "./tauriEventSubscription";

export type ContextTurn = { role: string; text: string };
export type ContextSnapshot = { turns: ContextTurn[]; files: string[] };

type ContextChangedPayload = { id: string };

export const sessionContextTransport = {
  start: (id: string, cwd: string, claudeSessionId: string) =>
    invoke("context_watch_start", { id, cwd, claudeSessionId }).catch(() => {}),
  stop: (id: string) => invoke("context_watch_stop", { id }).catch(() => {}),
  read: (cwd: string, claudeSessionId: string) =>
    invoke<ContextSnapshot>("read_session_context", { cwd, claudeSessionId }),
  onChanged: (id: string, cb: () => void): (() => void) =>
    subscribeById<ContextChangedPayload>("context-changed", id, () => cb()),
};
