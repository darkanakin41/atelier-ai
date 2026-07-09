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
        // No consumer yet — a later phase resolves a pending relay-launch
        // request keyed by parsed.data.requestId.
      });

      attachHeartbeat(socket);
    },
  );
}
