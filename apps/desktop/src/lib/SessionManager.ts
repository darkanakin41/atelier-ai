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
}

type PtyExitPayload = { id: string; exit_code: number | null };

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
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    listen<PtyExitPayload>("pty-exit", (event) => {
      handler(event.payload.id, event.payload.exit_code);
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => { cancelled = true; unlisten?.(); };
  }
}

const tauriTransport: PtyTransport = new TauriPtyTransport();

export default tauriTransport;
