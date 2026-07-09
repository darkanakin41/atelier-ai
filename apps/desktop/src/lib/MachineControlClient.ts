import { useBackend } from "@/store/backend";
import { MachineControlCommandSchema, type MachineControlCommand, type MachineControlEvent } from "@atelier/shared";

const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;

// Unlike PtyWatcher (apps/desktop/src/lib/ptyStreaming.ts), which just stops
// delivering frames on an unexpected close, a dropped control connection
// directly gates whether other machines can reach this one — so it
// reconnects with backoff instead of requiring the user to notice and retry.
export class MachineControlClient {
  private ws: WebSocket | null = null;
  private machineId: string | null = null;
  private deliberateClose = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffMs = INITIAL_BACKOFF_MS;

  connect(machineId: string): void {
    this.machineId = machineId;
    this.deliberateClose = false;
    this.backoffMs = INITIAL_BACKOFF_MS;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.open();
  }

  private open(): void {
    if (!this.machineId) return;
    // Guard against a re-entrant connect()/open() call leaving a socket
    // orphaned with live handlers still attached to it.
    if (this.ws) this.detachAndClose(this.ws);

    const { url } = useBackend.getState();
    const ws = new WebSocket(`${url.replace(/^http/, "ws")}/machines/${this.machineId}/control`);
    this.ws = ws;

    // Every handler below checks `this.ws === ws` before touching instance
    // state — WebSocket close fires asynchronously, so a socket superseded
    // by a newer open() (see above, or a fresh connect()) can still deliver
    // a late close/message event after `this.ws` has already moved on to a
    // different socket. Without this guard that late event would null out
    // (or react to messages on behalf of) the live connection.
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.backoffMs = INITIAL_BACKOFF_MS;
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      let json: unknown;
      try {
        json = JSON.parse(ev.data as string);
      } catch {
        return;
      }
      const parsed = MachineControlCommandSchema.safeParse(json);
      if (parsed.success) this.handleCommand(parsed.data);
    };

    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      // Code 4000 = superseded by another connection for this machine id
      // (see ws/machine-control.ts) — reconnecting would just re-supersede
      // and thrash forever, so treat it as terminal like a deliberate close.
      if (!this.deliberateClose && (ev as CloseEvent).code !== 4000) this.scheduleReconnect();
    };

    ws.onerror = () => {
      ws.close();
    };
  }

  private detachAndClose(ws: WebSocket): void {
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
    ws.close();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS);
      this.open();
    }, this.backoffMs);
  }

  // No real spawn/write handling yet — that lands with the relay-launch and
  // relay-input phases. For now, a launch request gets an honest "not yet"
  // reply instead of silently hanging; other command kinds are no-ops.
  private handleCommand(command: MachineControlCommand): void {
    if (command.type === "launchWorkspace") {
      this.send({
        type: "launchError",
        requestId: command.requestId,
        message: "relay launch is not implemented yet",
      });
    }
  }

  send(event: MachineControlEvent): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(event));
  }

  close(): void {
    this.deliberateClose = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }
}

export const machineControlClient = new MachineControlClient();
