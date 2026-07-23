import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import { WebSocket } from "ws";
import type { AddressInfo } from "net";
import { ptyWatchRoutes } from "./pty-watch.js";
import { handleNotification } from "./broadcast.js";

const mockSessionExists = vi.hoisted(() => vi.fn());
const mockGetTranscript = vi.hoisted(() => vi.fn());
const mockGetSession = vi.hoisted(() => vi.fn());
const mockRevertControlToOwner = vi.hoisted(() => vi.fn());
const mockGetStatusEventById = vi.hoisted(() => vi.fn());
const mockSubscriber = vi.hoisted(() => ({ events: { on: vi.fn() }, notifications: { on: vi.fn() } }));

vi.mock("pg-listen", () => ({ default: vi.fn(() => mockSubscriber) }));
vi.mock("../db/ptyEvents.js", () => ({
  sessionExists: mockSessionExists,
  getTranscript: mockGetTranscript,
}));
vi.mock("../db/sessions.js", () => ({
  getSession: mockGetSession,
  revertControlToOwner: mockRevertControlToOwner,
}));
vi.mock("../db/statusEvents.js", () => ({ getStatusEventById: mockGetStatusEventById }));

const SESS_ID = "00000000-0000-4000-8000-000000000011";

function buildApp() {
  const app = Fastify({ logger: false });
  app.register(websocket);
  app.register(ptyWatchRoutes);
  return app;
}

function waitMessage(ws: WebSocket): Promise<string> {
  return new Promise((resolve) => {
    ws.once("message", (data) => resolve(data.toString()));
  });
}

function waitClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
  });
}

describe("cross-connection statusEvent delivery (issue #220)", () => {
  let app: ReturnType<typeof buildApp>;
  let port: number;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockSessionExists.mockResolvedValue(true);
    mockGetTranscript.mockResolvedValue([]);
    mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: null, controllerMachineId: null });
    app = buildApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    port = (app.server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    await app.close();
  });

  it("delivers one statusEvent broadcast to two independent watchers of the same session", async () => {
    mockGetStatusEventById.mockResolvedValue({
      ts: "2024-01-01T00:00:00.000Z",
      event: "tool",
      toolName: "Edit",
      toolTarget: "foo.rs",
    });

    // Two real WebSocket connections to the same session's watch route,
    // standing in for machine A's own view and machine B's remote watch.
    // The message listeners are attached synchronously at socket creation,
    // before any event-loop turn, since the server can send the backlog in
    // the same tick as the client's "open" event (see pty-watch.test.ts).
    const machineA = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch`);
    const machineB = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch`);
    await Promise.all([waitMessage(machineA), waitMessage(machineB)]); // backlog on each

    const [msgA, msgB] = await Promise.all([
      waitMessage(machineA),
      waitMessage(machineB),
      handleNotification({ sessionId: SESS_ID, kind: "statusEvent", eventId: 7 }),
    ]);

    const expected = {
      type: "statusEvent",
      eventId: 7,
      ts: "2024-01-01T00:00:00.000Z",
      event: "tool",
      toolName: "Edit",
      toolTarget: "foo.rs",
    };
    expect(JSON.parse(msgA)).toEqual(expected);
    expect(JSON.parse(msgB)).toEqual(expected);

    machineA.close();
    machineB.close();
    await Promise.all([waitClose(machineA), waitClose(machineB)]);
  });
});
