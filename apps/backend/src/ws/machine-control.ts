import type { FastifyInstance } from "fastify";
import { WebSocket } from "ws";
import { MachineControlEventSchema, type MachineControlCommand } from "@atelier/shared";
import { machineExists } from "../db/machines.js";
import { attachHeartbeat } from "./heartbeat.js";

// One control socket per machine — a machine only ever runs one desktop app
// instance against a given backend, unlike the per-session watcher registry
// in broadcast.ts, which fans out to many sockets.
//
// Known limitation (accepted for this phase, same no-auth baseline as the
// rest of the backend): machineExists(id) is the only gate — machine ids are
// not secret (GET /machines lists them), so any backend-reachable caller can
// open a control socket for an id it doesn't own, superseding the real
// machine's connection. There is no way to distinguish a legitimate
// reconnect from this without an auth layer, which is out of scope until a
// later phase. Acceptable for a single-user app locked to 3 personal
// machines on a private network; revisit when auth lands.
const controlSockets = new Map<string, WebSocket>();

export function registerControlSocket(machineId: string, socket: WebSocket): void {
  const existing = controlSockets.get(machineId);
  if (existing && existing !== socket) existing.close(4000, "superseded by new connection");
  controlSockets.set(machineId, socket);
  socket.on("close", () => {
    if (controlSockets.get(machineId) === socket) controlSockets.delete(machineId);
  });
}

export function isMachineOnline(machineId: string): boolean {
  return controlSockets.get(machineId)?.readyState === WebSocket.OPEN;
}

export function sendCommand(machineId: string, command: MachineControlCommand): boolean {
  const socket = controlSockets.get(machineId);
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(command));
  return true;
}

// Correlates a launchWorkspace command with the launchAck/launchError event
// that eventually arrives on the home machine's own control socket, so
// POST /workspaces/:id/relay-launch can await a single round trip instead of
// the requesting client having to poll or open its own socket.
//
// targetMachineId is the machine the launchWorkspace command was actually
// dispatched to — the message handler below only resolves/rejects a pending
// entry from that specific machine's socket, not from whichever socket
// happens to deliver a frame with a matching requestId. requestId alone is
// unguessable (a random UUID never sent to third parties), so this closes
// the case where a machine acting as *itself* (i.e. connected on its own
// control socket) could resolve someone else's pending launch by echoing a
// matching requestId. It does NOT close impersonation: a control socket's
// machine identity is just the unauthenticated `:id` URL param admitted by
// machineExists() (see the no-auth baseline noted above), so a caller who
// both learns a requestId AND opens a second control socket claiming to be
// the target machine could still forge a launchAck. Revisit alongside that
// same socket-hijack limitation once an auth layer exists.
const pendingLaunches = new Map<
  string,
  { targetMachineId: string; resolve: (sessionId: string) => void; reject: (err: Error) => void }
>();

export function awaitLaunchAck(requestId: string, targetMachineId: string, timeoutMs = 15_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingLaunches.delete(requestId);
      reject(new Error("timed out waiting for the home machine to respond"));
    }, timeoutMs);
    pendingLaunches.set(requestId, {
      targetMachineId,
      resolve: (sessionId) => {
        clearTimeout(timer);
        pendingLaunches.delete(requestId);
        resolve(sessionId);
      },
      reject: (err) => {
        clearTimeout(timer);
        pendingLaunches.delete(requestId);
        reject(err);
      },
    });
  });
}

export async function machineControlRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>(
    "/machines/:id/control",
    { websocket: true },
    async (socket, req) => {
      const machineId = req.params.id;

      if (!(await machineExists(machineId))) {
        socket.close(1008, "machine not found");
        return;
      }

      registerControlSocket(machineId, socket);

      socket.on("message", (raw: Buffer) => {
        let json: unknown;
        try {
          json = JSON.parse(raw.toString());
        } catch {
          socket.close(1008, "invalid frame");
          return;
        }
        const parsed = MachineControlEventSchema.safeParse(json);
        if (!parsed.success) {
          socket.close(1008, "invalid frame");
          return;
        }
        const event = parsed.data;
        const pending = pendingLaunches.get(event.requestId);
        // No REST caller waiting (already timed out, or unsolicited) — or this
        // frame arrived on a different machine's socket than the one the
        // command was actually dispatched to. Silently ignore either way.
        if (!pending || pending.targetMachineId !== machineId) return;
        if (event.type === "launchAck") pending.resolve(event.sessionId);
        else pending.reject(new Error(event.message));
      });

      attachHeartbeat(socket);
    },
  );
}
