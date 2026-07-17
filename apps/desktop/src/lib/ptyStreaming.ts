import { useBackend } from "@/store/backend";

// String.fromCharCode.apply chokes on huge argument lists, so encode in
// chunks well under the engine's call-stack limit rather than one massive
// char-by-char concat loop (which dominated CPU time on busy PTY output).
const TO_BASE64_CHUNK_SIZE = 0x8000;

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += TO_BASE64_CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(i, i + TO_BASE64_CHUNK_SIZE));
  }
  return btoa(binary);
}

function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export { fromBase64 };

export const localStreamSessionIds = new Set<string>();

export class PtyStreamer {
  private ws: WebSocket | null = null;
  private closed = false;
  readonly sessionId: string;

  constructor(sessionId: string) {
    this.sessionId = sessionId;
  }

  // ownerMachineId/controllerMachineId are only set by a relay-launched
  // session (lib/spawnSession.ts) — a locally-launched pane's session has no
  // machine identity to record yet (the desktop client omits them, and the
  // backend leaves the columns null).
  async start(workspaceId: string, ownerMachineId?: string, controllerMachineId?: string): Promise<void> {
    localStreamSessionIds.add(this.sessionId);
    const { client, url } = useBackend.getState();
    try {
      await client.createSession({ id: this.sessionId, workspaceId, ownerMachineId, controllerMachineId });
      const wsUrl = `${url.replace(/^http/, "ws")}/sessions/${this.sessionId}/stream`;
      await this.connect(wsUrl);
    } catch {
      // backend unavailable — streaming is best-effort
    }
  }

  private connect(wsUrl: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timeout = setTimeout(() => reject(new Error("ws timeout")), 5000);
      ws.onopen = () => {
        clearTimeout(timeout);
        this.ws = ws;
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timeout);
        reject(new Error("ws error"));
      };
    });
  }

  forward(data: Uint8Array): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ ts: Date.now(), data: toBase64(data) }));
  }

  async close(exitCode: number | null): Promise<void> {
    localStreamSessionIds.delete(this.sessionId);
    if (this.closed) return;
    this.closed = true;

    this.ws?.close();
    this.ws = null;

    const { client } = useBackend.getState();
    try {
      await client.closeSession(this.sessionId, exitCode);
    } catch {
      // best-effort
    }
  }
}

export class PtyWatcher {
  private ws: WebSocket | null = null;
  private deliberateClose = false;
  private connectTimeout: ReturnType<typeof setTimeout> | null = null;

  // machineId lets the backend know who's asking, so it can tell whether
  // this watcher is the session's current controller — omitted (matching the
  // read-only web viewer) means this connection can never send input.
  connect(sessionId: string, onMessage: (raw: string) => void, onClose?: () => void, machineId?: string): Promise<void> {
    const { url } = useBackend.getState();
    const qs = machineId ? `?machineId=${encodeURIComponent(machineId)}` : "";
    const wsUrl = `${url.replace(/^http/, "ws")}/sessions/${sessionId}/watch${qs}`;
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      this.connectTimeout = setTimeout(() => reject(new Error("ws timeout")), 5000);
      ws.onopen = () => {
        if (this.connectTimeout) clearTimeout(this.connectTimeout);
        this.connectTimeout = null;
        if (this.deliberateClose) {
          ws.close();
          return;
        }
        resolve();
      };
      ws.onerror = () => {
        if (this.connectTimeout) clearTimeout(this.connectTimeout);
        this.connectTimeout = null;
        reject(new Error("ws error"));
      };
      ws.onmessage = (ev) => onMessage(ev.data as string);
      ws.onclose = () => {
        if (!this.deliberateClose) onClose?.();
      };
    });
  }

  sendInput(data: string): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: "input", data }));
  }

  close(): void {
    this.deliberateClose = true;
    if (this.connectTimeout) {
      clearTimeout(this.connectTimeout);
      this.connectTimeout = null;
    }
    this.ws?.close();
    this.ws = null;
  }
}
