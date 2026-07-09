import type { WebSocket } from "ws";

const HEARTBEAT_INTERVAL_MS = 30_000;

// Standard ping/pong liveness check for a WebSocket route: terminates a
// connection that didn't answer the previous ping, self-cleans on close.
export function attachHeartbeat(socket: WebSocket): void {
  let alive = true;
  socket.on("pong", () => {
    alive = true;
  });
  const heartbeat = setInterval(() => {
    if (!alive) {
      socket.terminate();
      return;
    }
    alive = false;
    socket.ping();
  }, HEARTBEAT_INTERVAL_MS);
  socket.on("close", () => clearInterval(heartbeat));
}
