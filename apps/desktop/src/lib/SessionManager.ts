import { invoke, Channel } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createOutputAck } from "./outputAck";

export type SessionStartParams = {
  id: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  rows: number;
  cols: number;
  /** When set, the Rust reader thread persists every chunk to this scrollback id directly. */
  scrollbackId?: string;
};

/** `onParsed` must be called once the bytes are parsed: Rust stops reading the session while too much is not. */
export type OutputHandler = (bytes: Uint8Array, onParsed: () => void) => void;

export interface PtyTransport {
  /** Start a session; raw output bytes are delivered to `onData` over a per-session channel. */
  start(params: SessionStartParams, onData: OutputHandler): Promise<void>;
  /**
   * Attach a fresh channel to an already-running session, without spawning a
   * new child. Resolves the absolute scrollback offset published at the moment
   * of the swap — the end of the prefix the caller must replay before treating
   * anything the channel delivers as live. Resolves `null` if no live session
   * for `id` exists (the caller should fall back to `start`).
   */
  attach(id: string, onData: OutputHandler): Promise<number | null>;
  /** Stop delivering this session's output. The session goes on, and its output is still persisted. */
  detach(id: string): void;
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

// Every mounted pane used to open its own Tauri `listen()` registration per
// event type and filter by id in JS — with N panes mounted, every OSC-7/exit/
// ready event fanned out to N native listener registrations instead of one.
// This factory keeps a single `listen()` per event type and fans out in-process
// to whichever handlers are currently registered, so mounting/unmounting panes
// only adds/removes an entry in a Set rather than a fresh native registration.
export function createFanoutSubscriber<T>(event: string): (handler: (payload: T) => void) => () => void {
  const handlers = new Set<(payload: T) => void>();
  let unlistenPromise: Promise<() => void> | undefined;

  return (handler) => {
    handlers.add(handler);
    if (!unlistenPromise) {
      unlistenPromise = listen<T>(event, (e) => {
        for (const h of handlers) h(e.payload);
      });
    }
    let cancelled = false;
    return () => {
      if (cancelled) return;
      cancelled = true;
      handlers.delete(handler);
      if (handlers.size > 0) return;
      // Last handler gone — tear down the native listener so a future
      // subscriber re-registers fresh instead of leaking it forever.
      const promise = unlistenPromise;
      unlistenPromise = undefined;
      promise?.then((fn) => fn());
    };
  };
}

const subscribeExit = createFanoutSubscriber<PtyExitPayload>("pty-exit");
const subscribeCwd = createFanoutSubscriber<PtyCwdPayload>("pty-cwd");
const subscribeReady = createFanoutSubscriber<PtyReadyPayload>("pty-ready");

class TauriPtyTransport implements PtyTransport {
  private readonly channelIds = new Map<string, number>();

  private openChannel(id: string, onData: OutputHandler): Channel<ArrayBuffer> {
    const channel = new Channel<ArrayBuffer>();
    const ack = createOutputAck((received, parsed) => {
      invoke("pty_ack", { id, channelId: channel.id, received, parsed }).catch(() => {});
    });
    channel.onmessage = (message) => {
      const bytes = new Uint8Array(message);
      ack.onReceived(bytes.length);
      if (bytes.length > 0) onData(bytes, () => ack.onParsed(bytes.length));
    };
    this.channelIds.set(id, channel.id);
    return channel;
  }

  async start(params: SessionStartParams, onData: OutputHandler): Promise<void> {
    await invoke("pty_start", { args: params, onData: this.openChannel(params.id, onData) });
  }

  async attach(id: string, onData: OutputHandler): Promise<number | null> {
    return invoke<number | null>("pty_attach", { id, onData: this.openChannel(id, onData) });
  }

  detach(id: string): void {
    const channelId = this.channelIds.get(id);
    if (channelId === undefined) return;
    this.channelIds.delete(id);
    invoke("pty_detach", { id, channelId }).catch(() => {});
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
    this.channelIds.delete(id);
    invoke("pty_kill", { id }).catch(() => {});
  }

  onExit(handler: (id: string, code: number | null) => void): () => void {
    return subscribeExit((p) => handler(p.id, p.exit_code));
  }

  onCwd(handler: (id: string, cwd: string) => void): () => void {
    return subscribeCwd((p) => handler(p.id, p.cwd));
  }

  onReady(handler: (id: string) => void): () => void {
    return subscribeReady((p) => handler(p.id));
  }
}

const tauriTransport: PtyTransport = new TauriPtyTransport();

export default tauriTransport;

// Awaited PTY write, distinct from the transport's fire-and-forget `write` above —
// a caller that needs a stale/dead pane id to surface as a visible error (rather
// than a silently swallowed rejection) awaits this directly.
export async function writePtyAwaited(id: string, data: string): Promise<void> {
  await invoke("pty_write", { id, data });
}
