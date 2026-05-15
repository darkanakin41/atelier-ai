import { useBackend } from "@/store/backend";

function toBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export class PtyStreamer {
  private ws: WebSocket | null = null;
  private closed = false;
  private readonly sessionId: string;

  constructor(sessionId: string) {
    this.sessionId = sessionId;
  }

  async start(workspaceId: string): Promise<void> {
    const { client, url } = useBackend.getState();
    try {
      await client.createSession({ id: this.sessionId, workspaceId });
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

  forward(data: string): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ ts: Date.now(), data: toBase64(data) }));
  }

  async close(exitCode: number | null): Promise<void> {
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
