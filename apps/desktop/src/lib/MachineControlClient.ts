import { useBackend } from "@/store/backend";
import { useMachine } from "@/store/machine";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { buildCommand } from "./agents";
import { spawnSession, type SpawnedSession } from "./spawnSession";
import tauriTransport from "./SessionManager";
import { MachineControlCommandSchema, type MachineControlCommand, type MachineControlEvent } from "@atelier/shared";

const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;
// A relay-launched session has no visible pane to size it, unlike a mounted
// Terminal (which sizes from the real xterm instance) — a fixed default is
// fine since nothing renders these rows/cols.
const HEADLESS_ROWS = 24;
const HEADLESS_COLS = 80;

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

  // Set by App.tsx to surface a passive indicator (e.g. a toast) when this
  // machine spawns a session on another machine's behalf — kept out of this
  // class so it stays free of UI concerns.
  onLaunch?: (workspace: Workspace, spawned: SpawnedSession) => void;

  // Set by App.tsx to clear local pairing when the backend no longer
  // recognizes this machine id (e.g. its DB was reset) — mirrors the
  // pre-existing REST-heartbeat 404 detection this replaces.
  onNotFound?: () => void;

  // Maps a relay-launched session's backend id (what writeInput/resize/
  // killSession commands carry) back to the local ptySessionId spawnSession
  // minted for it — the two ids are deliberately distinct (see
  // spawnSession.ts), so a command targeting a specific session needs this to
  // find the right local PTY to write to.
  private ptySessionIds = new Map<string, string>();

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
      if (parsed.success) void this.handleCommand(parsed.data);
    };

    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      const code = (ev as CloseEvent).code;
      // Code 1008 = the backend no longer knows this machine id (see
      // ws/machine-control.ts's machineExists check) — reconnecting would
      // just get closed again forever, so surface it instead.
      if (code === 1008) {
        this.onNotFound?.();
        return;
      }
      // Code 4000 = superseded by another connection for this machine id
      // (see ws/machine-control.ts) — reconnecting would just re-supersede
      // and thrash forever, so treat it as terminal like a deliberate close.
      if (!this.deliberateClose && code !== 4000) this.scheduleReconnect();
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

  private withPtySessionId(sessionId: string, fn: (ptySessionId: string) => void): void {
    const ptySessionId = this.ptySessionIds.get(sessionId);
    if (ptySessionId) fn(ptySessionId);
  }

  private async handleCommand(command: MachineControlCommand): Promise<void> {
    if (command.type === "writeInput") {
      this.withPtySessionId(command.sessionId, (id) => tauriTransport.write(id, command.data));
      return;
    }
    if (command.type === "resize") {
      this.withPtySessionId(command.sessionId, (id) => tauriTransport.resize(id, command.rows, command.cols));
      return;
    }
    if (command.type === "killSession") {
      this.withPtySessionId(command.sessionId, (id) => tauriTransport.kill(id));
      return;
    }
    if (command.type !== "launchWorkspace") return;
    const { requestId, workspaceId, requestingMachineId } = command;
    try {
      const workspace = useWorkspaces.getState().workspaces.find((w) => w.id === workspaceId);
      if (!workspace) throw new Error("workspace not found on this machine");

      const machineId = useMachine.getState().machineId;
      if (!machineId) throw new Error("this machine is not paired");

      const cmd = buildCommand(workspace.agentId, workspace.folder);
      let sessionId: string | undefined;
      const spawned = await spawnSession({
        command: cmd.command,
        args: cmd.args,
        cwd: cmd.cwd,
        env: workspace.env,
        rows: HEADLESS_ROWS,
        cols: HEADLESS_COLS,
        workspaceId,
        ownerMachineId: machineId,
        controllerMachineId: requestingMachineId,
        onExit: () => {
          if (sessionId) this.ptySessionIds.delete(sessionId);
        },
      });
      sessionId = spawned.sessionId;
      this.ptySessionIds.set(spawned.sessionId, spawned.ptySessionId);

      this.send({ type: "launchAck", requestId, sessionId: spawned.sessionId });
      this.onLaunch?.(workspace, spawned);
    } catch (err) {
      this.send({
        type: "launchError",
        requestId,
        message: err instanceof Error ? err.message : String(err),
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
