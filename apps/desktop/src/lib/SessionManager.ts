import { invoke, Channel } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type SessionStartParams = {
  id: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  rows: number;
  cols: number;
};

export interface PtyTransport {
  /** Start a session; raw output bytes are delivered to `onData` over a per-session channel. */
  start(params: SessionStartParams, onData: (bytes: Uint8Array) => void): Promise<void>;
  write(id: string, data: string): void;
  resize(id: string, rows: number, cols: number): void;
  kill(id: string): void;
  /** Subscribe to exit for all sessions. Returns unsubscribe fn. */
  onExit(handler: (id: string, code: number | null) => void): () => void;
  /** Subscribe to live-cwd updates (OSC 7) for all sessions. Returns unsubscribe fn. */
  onCwd(handler: (id: string, cwd: string) => void): () => void;
  /** Subscribe to the shell-ready marker (OSC 777) for all sessions. Returns unsubscribe fn. */
  onReady(handler: (id: string) => void): () => void;
}

type PtyExitPayload = { id: string; exit_code: number | null };
type PtyCwdPayload = { id: string; cwd: string };
type PtyReadyPayload = { id: string };

// Shared by every id-scoped Tauri event subscription below: listen() resolves
// asynchronously, so a caller that unsubscribes before it resolves must still
// have that unlisten fn called once it arrives — `cancelled` covers that race.
function subscribeEvent<T>(event: string, handler: (payload: T) => void): () => void {
  let cancelled = false;
  let unlisten: (() => void) | undefined;
  listen<T>(event, (e) => handler(e.payload)).then((fn) => {
    if (cancelled) fn();
    else unlisten = fn;
  });
  return () => { cancelled = true; unlisten?.(); };
}

class TauriPtyTransport implements PtyTransport {
  async start(params: SessionStartParams, onData: (bytes: Uint8Array) => void): Promise<void> {
    const channel = new Channel<ArrayBuffer>();
    channel.onmessage = (message) => onData(new Uint8Array(message));
    await invoke("pty_start", { args: params, onData: channel });
  }

  write(id: string, data: string): void {
    invoke("pty_write", { id, data }).catch((err) => {
      console.warn("[pty_write]", err);
    });
  }

  resize(id: string, rows: number, cols: number): void {
    invoke("pty_resize", { id, rows, cols }).catch(() => {});
  }

  kill(id: string): void {
    invoke("pty_kill", { id }).catch(() => {});
  }

  onExit(handler: (id: string, code: number | null) => void): () => void {
    return subscribeEvent<PtyExitPayload>("pty-exit", (p) => handler(p.id, p.exit_code));
  }

  onCwd(handler: (id: string, cwd: string) => void): () => void {
    return subscribeEvent<PtyCwdPayload>("pty-cwd", (p) => handler(p.id, p.cwd));
  }

  onReady(handler: (id: string) => void): () => void {
    return subscribeEvent<PtyReadyPayload>("pty-ready", (p) => handler(p.id));
  }
}

const tauriTransport: PtyTransport = new TauriPtyTransport();

export default tauriTransport;
