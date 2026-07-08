import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import { WebSocket } from "ws";
import type { AddressInfo } from "net";
import { ptyWatchRoutes } from "./pty-watch.js";

const mockSessionExists = vi.hoisted(() => vi.fn());
const mockGetTranscript = vi.hoisted(() => vi.fn());
const mockRegisterWatcher = vi.hoisted(() => vi.fn());

vi.mock("../db/ptyEvents.js", () => ({
  sessionExists: mockSessionExists,
  getTranscript: mockGetTranscript,
}));
vi.mock("./broadcast.js", () => ({ registerWatcher: mockRegisterWatcher }));

const SESS_ID = "00000000-0000-4000-8000-000000000011";

function buildApp() {
  const app = Fastify({ logger: false });
  app.register(websocket);
  app.register(ptyWatchRoutes);
  return app;
}

function waitClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
  });
}

function waitMessage(ws: WebSocket): Promise<string> {
  return new Promise((resolve) => {
    ws.once("message", (data) => resolve(data.toString()));
  });
}

describe("ptyWatchRoutes", () => {
  let app: ReturnType<typeof buildApp>;
  let port: number;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = buildApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    port = (app.server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    await app.close();
  });

  it("closes with 1008 when the session does not exist", async () => {
    mockSessionExists.mockResolvedValue(false);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch`);
    const { code, reason } = await waitClose(ws);

    expect(code).toBe(1008);
    expect(reason).toBe("session not found");
    expect(mockRegisterWatcher).not.toHaveBeenCalled();
  });

  it("registers the watcher before snapshotting the transcript, then sends the backlog", async () => {
    mockSessionExists.mockResolvedValue(true);
    // registerWatcher must run before the transcript snapshot is taken, so the
    // mock is invoked before getTranscript resolves.
    const callOrder: string[] = [];
    mockRegisterWatcher.mockImplementation(() => callOrder.push("register"));
    mockGetTranscript.mockImplementation(() => {
      callOrder.push("transcript");
      return Promise.resolve([{ id: 1, ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }]);
    });

    // Attach the message listener synchronously at socket creation, before any
    // event-loop turn — the server can send the backlog in the same tick as
    // the client's "open" event, so awaiting openWs() first would race and
    // miss the message.
    const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch`);
    const message = await waitMessage(ws);

    expect(JSON.parse(message)).toEqual({
      type: "backlog",
      events: [{ id: 1, ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }],
    });
    expect(mockRegisterWatcher).toHaveBeenCalledWith(SESS_ID, expect.anything());
    expect(callOrder).toEqual(["register", "transcript"]);

    ws.close();
    await waitClose(ws);
  });

  it("forwards a genuinely-new live chunk (eventId greater than the backlog max) after the backlog", async () => {
    mockSessionExists.mockResolvedValue(true);

    // Hold the transcript snapshot open so we can inject a live send while the
    // handler is awaiting getTranscript — the exact window where the old
    // register-after-snapshot code would either lose the chunk or reorder it.
    let resolveTranscript!: (events: unknown[]) => void;
    mockGetTranscript.mockReturnValue(
      new Promise((resolve) => {
        resolveTranscript = resolve as (events: unknown[]) => void;
      }),
    );

    // When the watcher registers, the socket handed to broadcast is the
    // buffering wrapper. Simulate a live chunk (eventId 2, above the backlog's
    // highest id 1) dispatched through it during the await window, then let the
    // transcript resolve. This chunk is not in the backlog, so it must forward.
    mockRegisterWatcher.mockImplementation((_id: string, socket: WebSocket) => {
      socket.send(JSON.stringify({ type: "chunk", eventId: 2, ts: "2024-01-01T00:00:01.000Z", data: "d29ybGQ=" }));
      resolveTranscript([{ id: 1, ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }]);
    });

    const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch`);
    const messages: string[] = [];
    await new Promise<void>((resolve) => {
      ws.on("message", (data) => {
        messages.push(data.toString());
        if (messages.length === 2) resolve();
      });
    });

    expect(JSON.parse(messages[0])).toEqual({
      type: "backlog",
      events: [{ id: 1, ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }],
    });
    expect(JSON.parse(messages[1])).toEqual({
      type: "chunk",
      eventId: 2,
      ts: "2024-01-01T00:00:01.000Z",
      data: "d29ybGQ=",
    });

    ws.close();
    await waitClose(ws);
  });

  it("drops a buffered chunk already present in the backlog snapshot instead of writing it twice", async () => {
    mockSessionExists.mockResolvedValue(true);

    let resolveTranscript!: (events: unknown[]) => void;
    mockGetTranscript.mockReturnValue(
      new Promise((resolve) => {
        resolveTranscript = resolve as (events: unknown[]) => void;
      }),
    );

    // The chunk (eventId 5) commits during the await, so it lands in BOTH the
    // backlog snapshot and the buffered live send. It must reach the client
    // exactly once — via the backlog — and be dropped from the flush.
    mockRegisterWatcher.mockImplementation((_id: string, socket: WebSocket) => {
      socket.send(JSON.stringify({ type: "chunk", eventId: 5, ts: "2024-01-01T00:00:05.000Z", data: "ZHVw" }));
      resolveTranscript([{ id: 5, ts: "2024-01-01T00:00:05.000Z", data: "ZHVw" }]);
    });

    const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch`);
    const messages: string[] = [];
    ws.on("message", (data) => messages.push(data.toString()));
    // Only the backlog is expected. Wait for it, then give any (erroneous)
    // duplicate flush a chance to arrive before asserting.
    await new Promise<void>((resolve) => {
      const check = () => {
        if (messages.length >= 1) resolve();
      };
      ws.on("message", check);
    });
    await new Promise((r) => setTimeout(r, 50));

    expect(messages).toHaveLength(1);
    expect(JSON.parse(messages[0])).toEqual({
      type: "backlog",
      events: [{ id: 5, ts: "2024-01-01T00:00:05.000Z", data: "ZHVw" }],
    });

    ws.close();
    await waitClose(ws);
  });

  it("drops a late live chunk duplicating the backlog even after the initial flush/teardown has completed", async () => {
    mockSessionExists.mockResolvedValue(true);

    let resolveTranscript!: (events: unknown[]) => void;
    mockGetTranscript.mockReturnValue(
      new Promise((resolve) => {
        resolveTranscript = resolve as (events: unknown[]) => void;
      }),
    );

    // Capture the socket the broadcast layer holds, but do NOT send during the
    // await window. The live NOTIFY path is slower than the in-flight snapshot
    // SELECT, so the duplicate delivery for a backlogged chunk realistically
    // lands AFTER the backlog send + flush + filter-install have all run.
    let capturedSocket!: WebSocket;
    mockRegisterWatcher.mockImplementation((_id: string, socket: WebSocket) => {
      capturedSocket = socket;
    });

    const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch`);
    const messages: string[] = [];
    ws.on("message", (data) => messages.push(data.toString()));

    // Handler has registered the watcher and is now parked on getTranscript.
    await vi.waitFor(() => expect(capturedSocket).toBeDefined());

    // Resolve the snapshot (backlog holds id 7), then let the entire
    // synchronous continuation — send backlog, flush pending, install the
    // permanent filter — run to completion. Now we are in the POST-teardown
    // state the prior regression tests never exercised.
    resolveTranscript([{ id: 7, ts: "2024-01-01T00:00:07.000Z", data: "c2V2ZW4=" }]);
    await vi.waitFor(() => expect(messages).toHaveLength(1));

    // Late live delivery for the SAME id 7 already sent via the backlog. Pre-fix
    // this went through the restored raw socket.send and reached the client a
    // second time; the permanent backlogIds filter must drop it.
    capturedSocket.send(
      JSON.stringify({ type: "chunk", eventId: 7, ts: "2024-01-01T00:00:07.000Z", data: "c2V2ZW4=" }),
    );
    await new Promise((r) => setTimeout(r, 50));

    expect(messages).toHaveLength(1);
    expect(JSON.parse(messages[0])).toEqual({
      type: "backlog",
      events: [{ id: 7, ts: "2024-01-01T00:00:07.000Z", data: "c2V2ZW4=" }],
    });

    ws.close();
    await waitClose(ws);
  });

  it("forwards a buffered chunk whose eventId is below the backlog max but absent from the snapshot (out-of-order commit)", async () => {
    mockSessionExists.mockResolvedValue(true);

    let resolveTranscript!: (events: unknown[]) => void;
    mockGetTranscript.mockReturnValue(
      new Promise((resolve) => {
        resolveTranscript = resolve as (events: unknown[]) => void;
      }),
    );

    // Concurrent ingest transactions can commit out of id order: chunk id 6
    // committed before chunk id 5, so the snapshot lands with ids [3, 6] — id 5
    // is missing (still uncommitted at snapshot time). When chunk id 5 arrives
    // as a buffered live send it is genuinely new and MUST be forwarded. A
    // max-id watermark (max = 6) would wrongly drop it because 5 <= 6; only
    // Set-membership (5 not in {3, 6}) keeps it.
    mockRegisterWatcher.mockImplementation((_id: string, socket: WebSocket) => {
      socket.send(JSON.stringify({ type: "chunk", eventId: 5, ts: "2024-01-01T00:00:05.000Z", data: "bWlzcw==" }));
      resolveTranscript([
        { id: 3, ts: "2024-01-01T00:00:03.000Z", data: "dGhyZWU=" },
        { id: 6, ts: "2024-01-01T00:00:06.000Z", data: "c2l4" },
      ]);
    });

    const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch`);
    const messages: string[] = [];
    await new Promise<void>((resolve) => {
      ws.on("message", (data) => {
        messages.push(data.toString());
        if (messages.length === 2) resolve();
      });
    });

    expect(JSON.parse(messages[0])).toEqual({
      type: "backlog",
      events: [
        { id: 3, ts: "2024-01-01T00:00:03.000Z", data: "dGhyZWU=" },
        { id: 6, ts: "2024-01-01T00:00:06.000Z", data: "c2l4" },
      ],
    });
    expect(JSON.parse(messages[1])).toEqual({
      type: "chunk",
      eventId: 5,
      ts: "2024-01-01T00:00:05.000Z",
      data: "bWlzcw==",
    });

    ws.close();
    await waitClose(ws);
  });

  it("closes with 1011 and stops buffering when the transcript fetch rejects", async () => {
    mockSessionExists.mockResolvedValue(true);
    mockGetTranscript.mockRejectedValue(new Error("db down"));

    const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch`);
    const { code } = await waitClose(ws);

    expect(code).toBe(1011);
    expect(mockRegisterWatcher).toHaveBeenCalledWith(SESS_ID, expect.anything());
  });
});
