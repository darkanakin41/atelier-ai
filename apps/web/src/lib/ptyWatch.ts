export function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export class PtyWatcher {
  private ws: WebSocket | null = null;
  private deliberateClose = false;
  private connectTimeout: ReturnType<typeof setTimeout> | null = null;

  connect(wsUrl: string, onMessage: (raw: string) => void, onClose?: () => void): Promise<void> {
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
