import { invoke } from "@tauri-apps/api/core";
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
  start(params: SessionStartParams): Promise<void>;
  write(id: string, data: string): void;
  resize(id: string, rows: number, cols: number): void;
  kill(id: string): void;
  /** Subscribe to output for all sessions. Returns unsubscribe fn. */
  onData(handler: (id: string, data: string) => void): () => void;
  /** Subscribe to exit for all sessions. Returns unsubscribe fn. */
  onExit(handler: (id: string, code: number | null) => void): () => void;
}

type PtyDataPayload = { id: string; data: string };
type PtyExitPayload = { id: string; exit_code: number | null };

class TauriPtyTransport implements PtyTransport {
  async start(params: SessionStartParams): Promise<void> {
    await invoke("pty_start", { args: params });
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

  onData(handler: (id: string, data: string) => void): () => void {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    listen<PtyDataPayload>("pty-data", (event) => {
      handler(event.payload.id, event.payload.data);
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => { cancelled = true; unlisten?.(); };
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
