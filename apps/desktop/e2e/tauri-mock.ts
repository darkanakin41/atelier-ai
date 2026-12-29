import type { Page } from "@playwright/test";

export type TauriMockSeed = {
  /** Path returned by every `plugin:dialog|open` (folder picker) call. */
  folderPath?: string;
  /** What commands without a reply of their own answer, by name; the others answer null. */
  replies?: Record<string, unknown>;
};

/** The most recently started PTY: what the app wrote to it, and a way to print on its screen. */
export type MockPty = {
  started: boolean;
  writes: string[];
  /** The same writes, by session id. */
  writesTo: Record<string, string[]>;
  /** Ids in the order in which the sessions started. */
  startedIds: string[];
  /** Recorded output that a pane replays when it mounts. */
  recorded: string;
  /** The command line of each session, by id. */
  startedWith: Record<string, string>;
  /** Ids of the saved outputs the app deleted. */
  clearedScrollbacks: string[];
  /** Every text the app put on the clipboard. */
  copied: string[];
  emit: (text: string) => void;
  /** Ids of the sessions that `pty_detach` was called for. */
  detached: string[];
  /** The size each session was last given. */
  sizes: Record<string, { rows: number; cols: number }>;
};

declare global {
  interface Window {
    __mockPty: MockPty;
    /** Sends a backend event to the app, as Rust's `emit` does. */
    __mockEmit: (event: string, payload: unknown) => void;
    /** Every chat command the app sent, in order. */
    __mockChat: { cmd: string; payload: Record<string, unknown> }[];
  }
}

/**
 * Installs a fake Tauri runtime on `window` so the desktop app — which talks to
 * the OS exclusively through `@tauri-apps/api` invoke calls — can boot and be
 * driven in a plain browser.
 *
 * The real `@tauri-apps/api` core.js calls `window.__TAURI_INTERNALS__.invoke`
 * directly; Tauri's native webview normally injects that function before app
 * code runs. This mock reimplements just enough of it — plus the plugin
 * commands the app actually calls (store, dialog) — to unblock real
 * user flows. Everything else (pty_*, write_atelier_file, ensure_status_integration,
 * ...) resolves to a generic `null` unless special-cased below.
 */
export async function installTauriMock(page: Page, seed: TauriMockSeed = {}): Promise<void> {
  await page.addInitScript((seedArg) => {
    let uid = 0;
    const callbacks: Record<number, (response: unknown) => void> = {};

    function transformCallback(
      callback: (response: unknown) => void,
      once: boolean,
    ): number {
      const id = uid++;
      if (once) {
        callbacks[id] = (response) => {
          delete callbacks[id];
          callback(response);
        };
      } else {
        callbacks[id] = callback;
      }
      return id;
    }

    // ---- plugin:store — an in-memory key/value store per LazyStore path ----
    const storeDataByPath = new Map<string, Map<string, unknown>>();
    const storeRidToPath = new Map<number, string>();
    let storeRidSeq = 1;

    function ridForPath(path: string): number {
      for (const [rid, p] of storeRidToPath) if (p === path) return rid;
      const rid = storeRidSeq++;
      storeRidToPath.set(rid, path);
      storeDataByPath.set(path, new Map());
      return rid;
    }

    function storeDataForRid(rid: number): Map<string, unknown> {
      const path = storeRidToPath.get(rid);
      return (path && storeDataByPath.get(path)) || new Map();
    }

    const pty: MockPty = {
      started: false,
      writes: [],
      writesTo: {},
      startedIds: [],
      recorded: "",
      startedWith: {},
      clearedScrollbacks: [],
      copied: [],
      emit: () => {
        throw new Error("no pty has started");
      },
      detached: [],
      sizes: {},
    };
    window.__mockPty = pty;

    const listeners: { event: string; handler: number }[] = [];
    window.__mockEmit = (event, payload) => {
      for (const l of listeners) if (l.event === event) callbacks[l.handler]({ event, id: l.handler, payload });
    };
    window.__mockChat = [];

    function handle(cmd: string, payload: Record<string, unknown>): unknown {
      if (cmd.startsWith("chat_")) window.__mockChat.push({ cmd, payload });
      switch (cmd) {
        case "plugin:event|listen":
          listeners.push({ event: payload.event as string, handler: payload.handler as number });
          return payload.handler;
        case "chat_start":
          return (payload.args as { trustedFolders: string[] }).trustedFolders.length
            ? { type: "started", history: [] }
            : { type: "untrusted", folder: "C:/atelier-e2e/chat" };
        case "plugin:store|load":
        case "plugin:store|get_store":
          return ridForPath(payload.path as string);
        case "plugin:store|set": {
          const { rid, key, value } = payload as { rid: number; key: string; value: unknown };
          storeDataForRid(rid).set(key, value);
          return null;
        }
        case "plugin:store|get": {
          const { rid, key } = payload as { rid: number; key: string };
          const map = storeDataForRid(rid);
          return [map.has(key) ? map.get(key) : null, map.has(key)];
        }
        case "plugin:store|has": {
          const { rid, key } = payload as { rid: number; key: string };
          return storeDataForRid(rid).has(key);
        }
        case "plugin:store|delete": {
          const { rid, key } = payload as { rid: number; key: string };
          const map = storeDataForRid(rid);
          const existed = map.has(key);
          map.delete(key);
          return existed;
        }
        case "plugin:store|clear":
          storeDataForRid((payload as { rid: number }).rid).clear();
          return null;
        case "plugin:store|keys":
          return Array.from(storeDataForRid((payload as { rid: number }).rid).keys());
        case "plugin:store|values":
          return Array.from(storeDataForRid((payload as { rid: number }).rid).values());
        case "plugin:store|entries":
          return Array.from(storeDataForRid((payload as { rid: number }).rid).entries());
        case "plugin:store|length":
          return storeDataForRid((payload as { rid: number }).rid).size;
        case "plugin:store|save":
        case "plugin:store|reload":
        case "plugin:store|reset":
          return null;

        case "plugin:dialog|open":
          return seedArg.folderPath ?? null;

        case "pty_start": {
          const channel = payload.onData as { id: number };
          let index = 0;
          pty.emit = (text) => {
            const message = Array.from(new TextEncoder().encode(text));
            callbacks[channel.id]({ index: index++, message });
          };
          pty.started = true;
          const start = payload.args as { id: string; command: string; args: string[] };
          pty.startedIds.push(start.id);
          pty.startedWith[start.id] = [start.command, ...start.args].join(" ");
          return null;
        }
        case "pty_detach":
          pty.detached.push(payload.id as string);
          return null;

        case "pty_resize":
          pty.sizes[payload.id as string] = { rows: payload.rows as number, cols: payload.cols as number };
          return null;

        case "pty_write":
          pty.writes.push(payload.data as string);
          (pty.writesTo[payload.id as string] ??= []).push(payload.data as string);
          return null;

        case "scrollback_clear":
          pty.clearedScrollbacks.push(payload.id as string);
          return null;
        case "scrollback_read":
          return btoa(pty.recorded);
        case "plugin:clipboard-manager|write_text":
          pty.copied.push(payload.text as string);
          return null;

        case "read_ssh_hosts":
          return [];
        case "check_agent_binary":
          return true;
        case "pty_background_children_batch":
          return {};
        case "ensure_status_integration":
          // Rejecting keeps usePtySession on the classifyScreen fallback path
          // instead of chasing the status_watch_* invoke chain this mock
          // doesn't implement.
          throw new Error("status integration unavailable in e2e mock");

        default:
          return seedArg.replies?.[cmd] ?? null;
      }
    }

    function ipc(message: {
      cmd: string;
      callback: number;
      error: number;
      [key: string]: unknown;
    }): void {
      const { cmd, callback, error } = message;
      setTimeout(() => {
        try {
          const value = handle(cmd, message);
          const cb = callbacks[callback];
          if (cb) cb(value);
        } catch (err) {
          const cb = callbacks[error];
          if (cb) cb(err instanceof Error ? err.message : String(err));
        }
      }, 0);
    }

    function invoke(cmd: string, args: Record<string, unknown> = {}): Promise<unknown> {
      return new Promise((resolve, reject) => {
        const callback = transformCallback((r) => resolve(r), true);
        const error = transformCallback((e) => reject(e), true);
        ipc({ cmd, callback, error, ...args });
      });
    }

    (window as unknown as Record<string, unknown>)["__TAURI_INTERNALS__"] = {
      transformCallback,
      ipc,
      invoke,
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
    };
    // `event.js`'s `_unlisten` reaches into this on cleanup regardless of
    // whether a real event was ever dispatched.
    (window as unknown as Record<string, unknown>)["__TAURI_EVENT_PLUGIN_INTERNALS__"] = {
      unregisterListener: () => {},
    };
  }, seed);
}
