import { WebSocket } from "ws";
import { subscriber, CHANNEL, NotifyPayloadSchema, type NotifyPayload } from "../db/listener.js";
import { getEventById } from "../db/ptyEvents.js";

const watchers = new Map<string, Set<WebSocket>>();
const inFlight = new Map<string, Promise<void>>();

export function registerWatcher(sessionId: string, socket: WebSocket): void {
  const set = watchers.get(sessionId) ?? new Set<WebSocket>();
  set.add(socket);
  watchers.set(sessionId, set);
  socket.on("close", () => {
    const current = watchers.get(sessionId);
    if (!current) return;
    current.delete(socket);
    if (current.size === 0) watchers.delete(sessionId);
  });
}

function sendToWatchers(sessionId: string, message: unknown): void {
  const set = watchers.get(sessionId);
  if (!set) return;
  const payload = JSON.stringify(message);
  for (const socket of set) {
    if (socket.readyState === WebSocket.OPEN) socket.send(payload);
  }
}

async function processNotification(event: NotifyPayload): Promise<void> {
  if (event.kind === "chunk") {
    if (!watchers.get(event.sessionId)?.size) return;
    const row = await getEventById(event.eventId);
    if (!row) return;
    sendToWatchers(event.sessionId, { type: "chunk", eventId: event.eventId, ts: row.ts, data: row.data });
    return;
  }

  if (event.kind === "controlChanged") {
    sendToWatchers(event.sessionId, { type: "controlChanged", controllerMachineId: event.controllerMachineId });
    return;
  }

  sendToWatchers(event.sessionId, { type: "closed" });
  const set = watchers.get(event.sessionId);
  if (set) {
    for (const socket of set) socket.close(1000, "session closed");
    watchers.delete(event.sessionId);
  }
}

export function handleNotification(payload: unknown): Promise<void> {
  const parsed = NotifyPayloadSchema.safeParse(payload);
  if (!parsed.success) return Promise.resolve();
  const event = parsed.data;

  const prev = inFlight.get(event.sessionId) ?? Promise.resolve();
  const next = prev.then(() => processNotification(event)).catch((err) => {
    console.error("pty broadcast error", err);
  });
  inFlight.set(event.sessionId, next);
  void next.finally(() => {
    if (inFlight.get(event.sessionId) === next) inFlight.delete(event.sessionId);
  });
  return next;
}

subscriber.notifications.on(CHANNEL, handleNotification);
