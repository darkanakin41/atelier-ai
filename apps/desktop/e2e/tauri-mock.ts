import type { Page } from "@playwright/test";

// Minimal fixtures the app's zod schemas (packages/shared) expect from the
// backend — only the fields the UI actually reads need real values.
export type MockConnection = {
  id: string;
  name: string;
  provider: "gitlab" | "jira";
  baseUrl: string;
};

export type MockTicket = {
  id: string;
  key: string;
  title: string;
  description?: string;
  status?: string;
  url?: string;
  labels?: string[];
};

export type TauriMockSeed = {
  /** Path returned by every `plugin:dialog|open` (folder picker) call. */
  folderPath?: string;
  /** Rows returned by the fake backend's GET /connections. */
  connections?: MockConnection[];
  /** Rows returned by the fake backend's POST /tickets/list and /tickets/get. */
  tickets?: MockTicket[];
};

/**
 * Installs a fake Tauri runtime on `window` so the desktop app — which talks to
 * the OS exclusively through `@tauri-apps/api` invoke calls — can boot and be
 * driven in a plain browser.
 *
 * The real `@tauri-apps/api` core.js calls `window.__TAURI_INTERNALS__.invoke`
 * directly; Tauri's native webview normally injects that function before app
 * code runs. This mock reimplements just enough of it — plus the plugin
 * commands the app actually calls (store, dialog, http) — to unblock real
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

    // ---- plugin:http — a tiny fake backend, keyed on method + pathname ----
    const seedConnections = seedArg.connections ?? [];
    const seedTickets = seedArg.tickets ?? [];
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();

    // Ticket.labels/.children are read unconditionally by TicketRow/TicketDetail
    // (no `?.`), so every fixture needs both present even if the caller only
    // specified the fields it cares about.
    function normalizeTicket(t: MockTicket): Record<string, unknown> {
      return {
        description: "",
        status: "open",
        url: "https://example.test/ticket",
        labels: [],
        children: [],
        ...t,
      };
    }

    function backendRoute(
      method: string,
      url: string,
      requestBody: unknown,
    ): { status: number; body: unknown } {
      const path = new URL(url).pathname;
      if (method === "GET" && path === "/health") return { status: 200, body: { status: "ok" } };
      if (method === "GET" && path === "/workspaces") return { status: 200, body: [] };
      if (method === "POST" && path === "/workspaces") {
        const now = new Date().toISOString();
        return { status: 200, body: { ...(requestBody as object), createdAt: now, updatedAt: now } };
      }
      if (method === "PATCH" && path.startsWith("/workspaces/")) {
        return { status: 200, body: { id: path.split("/")[2], ...(requestBody as object) } };
      }
      if (method === "DELETE" && path.startsWith("/workspaces/")) return { status: 204, body: undefined };
      if (method === "GET" && path === "/connections") return { status: 200, body: seedConnections };
      if (method === "POST" && path === "/tickets/list") {
        return { status: 200, body: { tickets: seedTickets.map(normalizeTicket), isLast: true } };
      }
      if (method === "POST" && path === "/tickets/get") {
        const id = (requestBody as { id?: string } | undefined)?.id;
        const ticket = seedTickets.find((t) => t.id === id);
        return ticket ? { status: 200, body: normalizeTicket(ticket) } : { status: 404, body: {} };
      }
      return { status: 404, body: {} };
    }

    const httpResponses = new Map<number, { status: number; bytes: Uint8Array; consumed: boolean }>();
    let httpRidSeq = 1;

    function handle(cmd: string, payload: Record<string, unknown>): unknown {
      switch (cmd) {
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

        case "read_ssh_hosts":
        case "list_local_accounts":
        case "list_remote_accounts":
          return [];
        case "check_agent_binary":
          return true;
        case "ensure_status_integration":
          // Rejecting keeps usePtySession on the classifyScreen fallback path
          // instead of chasing the status_watch_* invoke chain this mock
          // doesn't implement.
          throw new Error("status integration unavailable in e2e mock");

        case "plugin:http|fetch": {
          const cfg = payload.clientConfig as { method: string; url: string; data: number[] | null };
          const requestBody = cfg.data ? JSON.parse(decoder.decode(new Uint8Array(cfg.data))) : undefined;
          const { status, body } = backendRoute(cfg.method, cfg.url, requestBody);
          const rid = httpRidSeq++;
          httpResponses.set(rid, {
            status,
            bytes: body === undefined ? new Uint8Array() : encoder.encode(JSON.stringify(body)),
            consumed: false,
          });
          return rid;
        }
        case "plugin:http|fetch_send": {
          const { rid } = payload as { rid: number };
          const entry = httpResponses.get(rid);
          return { status: entry?.status ?? 500, statusText: "", url: "", headers: [], rid };
        }
        case "plugin:http|fetch_read_body": {
          const { rid } = payload as { rid: number };
          const entry = httpResponses.get(rid);
          if (!entry) return [1];
          if (entry.consumed) return [1];
          entry.consumed = true;
          // A close-flagged chunk (last byte 1) is dropped unread by the real
          // reader, so the body bytes go out first with the "more data
          // follows" flag (0); the next pull() gets an empty closing chunk.
          return Array.from(entry.bytes).concat([0]);
        }
        case "plugin:http|fetch_cancel":
        case "plugin:http|fetch_cancel_body":
          return null;

        default:
          return null;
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
