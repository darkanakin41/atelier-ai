import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import { WebSocket } from "ws";
import type { AddressInfo } from "net";
import { ptyWatchRoutes } from "./pty-watch.js";

const mockSessionExists = vi.hoisted(() => vi.fn());
const mockGetTranscript = vi.hoisted(() => vi.fn());
const mockRegisterWatcher = vi.hoisted(() => vi.fn());
const mockGetSession = vi.hoisted(() => vi.fn());
const mockRevertControlToOwner = vi.hoisted(() => vi.fn());
const mockSendCommand = vi.hoisted(() => vi.fn());

vi.mock("../db/ptyEvents.js", () => ({
  sessionExists: mockSessionExists,
  getTranscript: mockGetTranscript,
}));
vi.mock("../db/sessions.js", () => ({
  getSession: mockGetSession,
  revertControlToOwner: mockRevertControlToOwner,
}));
vi.mock("./broadcast.js", () => ({ registerWatcher: mockRegisterWatcher }));
vi.mock("./machine-control.js", () => ({ sendCommand: mockSendCommand }));

const SESS_ID = "00000000-0000-4000-8000-000000000011";
const OWNER_ID = "00000000-0000-4000-8000-000000000021";
const CONTROLLER_ID = "00000000-0000-4000-8000-000000000022";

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
    mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: null, controllerMachineId: null });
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
      isController: false,
      ownerMachineId: null,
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
      isController: false,
      ownerMachineId: null,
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
      isController: false,
      ownerMachineId: null,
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
      isController: false,
      ownerMachineId: null,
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
      isController: false,
      ownerMachineId: null,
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

  it("tells the current controller it's in control, with the real ownerMachineId, in the backlog", async () => {
    mockSessionExists.mockResolvedValue(true);
    mockGetTranscript.mockResolvedValue([]);
    mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: OWNER_ID, controllerMachineId: CONTROLLER_ID });

    const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch?machineId=${CONTROLLER_ID}`);
    const message = await waitMessage(ws);

    expect(JSON.parse(message)).toEqual({
      type: "backlog",
      events: [],
      isController: true,
      ownerMachineId: OWNER_ID,
    });

    ws.close();
    await waitClose(ws);
  });

  it("does not reveal ownerMachineId/controllerMachineId to a watcher that isn't the controller", async () => {
    mockSessionExists.mockResolvedValue(true);
    mockGetTranscript.mockResolvedValue([]);
    mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: OWNER_ID, controllerMachineId: CONTROLLER_ID });

    const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch?machineId=${OWNER_ID}`);
    const message = await waitMessage(ws);

    expect(JSON.parse(message)).toEqual({
      type: "backlog",
      events: [],
      isController: false,
      ownerMachineId: null,
    });

    ws.close();
    await waitClose(ws);
  });

  describe("input relay", () => {
    beforeEach(() => {
      mockSessionExists.mockResolvedValue(true);
      mockGetTranscript.mockResolvedValue([]);
    });

    it("relays input to the owner machine's control socket when the sender is the current controller", async () => {
      mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: OWNER_ID, controllerMachineId: CONTROLLER_ID });

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch?machineId=${CONTROLLER_ID}`);
      await waitMessage(ws); // backlog
      ws.send(JSON.stringify({ type: "input", data: "ls\n" }));
      await vi.waitFor(() => expect(mockSendCommand).toHaveBeenCalled());

      expect(mockSendCommand).toHaveBeenCalledWith(OWNER_ID, { type: "writeInput", sessionId: SESS_ID, data: "ls\n" });

      ws.close();
      await waitClose(ws);
    });

    it("replies controlDenied and does not relay when the sender is not the controller", async () => {
      mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: OWNER_ID, controllerMachineId: CONTROLLER_ID });

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch?machineId=${OWNER_ID}`);
      await waitMessage(ws); // backlog
      ws.send(JSON.stringify({ type: "input", data: "ls\n" }));
      const denied = await waitMessage(ws);

      expect(JSON.parse(denied)).toEqual({ type: "controlDenied" });
      expect(mockSendCommand).not.toHaveBeenCalled();

      ws.close();
      await waitClose(ws);
    });

    it("ignores an input frame when the connection declared no machineId", async () => {
      mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: OWNER_ID, controllerMachineId: CONTROLLER_ID });

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch`);
      await waitMessage(ws); // backlog
      ws.send(JSON.stringify({ type: "input", data: "ls\n" }));
      await new Promise((r) => setTimeout(r, 50));

      expect(mockSendCommand).not.toHaveBeenCalled();

      ws.close();
      await waitClose(ws);
    });

    it("ignores a malformed input frame", async () => {
      mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: OWNER_ID, controllerMachineId: CONTROLLER_ID });

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch?machineId=${CONTROLLER_ID}`);
      await waitMessage(ws); // backlog
      ws.send("not valid json");
      await new Promise((r) => setTimeout(r, 50));

      expect(mockSendCommand).not.toHaveBeenCalled();
      expect(ws.readyState).toBe(WebSocket.OPEN);

      ws.close();
      await waitClose(ws);
    });

    it("ignores valid JSON that doesn't match the input frame shape", async () => {
      mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: OWNER_ID, controllerMachineId: CONTROLLER_ID });

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch?machineId=${CONTROLLER_ID}`);
      await waitMessage(ws); // backlog
      ws.send(JSON.stringify({ type: "input" })); // valid JSON, missing required "data"
      await new Promise((r) => setTimeout(r, 50));

      expect(mockSendCommand).not.toHaveBeenCalled();
      expect(ws.readyState).toBe(WebSocket.OPEN);

      ws.close();
      await waitClose(ws);
    });

    it("does not relay when the controller is right but the session has no owner", async () => {
      mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: null, controllerMachineId: CONTROLLER_ID });

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch?machineId=${CONTROLLER_ID}`);
      await waitMessage(ws); // backlog
      ws.send(JSON.stringify({ type: "input", data: "ls\n" }));
      await new Promise((r) => setTimeout(r, 50));

      expect(mockSendCommand).not.toHaveBeenCalled();

      ws.close();
      await waitClose(ws);
    });

    it("denies input from every connection while control is still being established (not yet known)", async () => {
      // Simulate an input frame arriving before the connect-time getSession
      // resolves, by holding that promise open — currentControllerMachineId
      // is `undefined` in this window, and must deny rather than guess.
      let resolveSession!: (session: unknown) => void;
      mockGetSession.mockReturnValue(new Promise((resolve) => { resolveSession = resolve; }));

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch?machineId=${CONTROLLER_ID}`);
      await vi.waitFor(() => expect(mockRegisterWatcher).toHaveBeenCalled());
      ws.send(JSON.stringify({ type: "input", data: "ls\n" }));
      await new Promise((r) => setTimeout(r, 50));
      expect(mockSendCommand).not.toHaveBeenCalled();

      resolveSession({ id: SESS_ID, ownerMachineId: OWNER_ID, controllerMachineId: CONTROLLER_ID });
      await waitMessage(ws); // backlog, now that getSession resolved

      ws.close();
      await waitClose(ws);
    });

    it("updates the input gate from a live controlChanged broadcast, without a per-frame DB read", async () => {
      mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: OWNER_ID, controllerMachineId: OWNER_ID });
      let capturedSocket!: WebSocket;
      mockRegisterWatcher.mockImplementation((_id: string, socket: WebSocket) => {
        capturedSocket = socket;
      });

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch?machineId=${CONTROLLER_ID}`);
      await waitMessage(ws); // backlog: not yet the controller

      ws.send(JSON.stringify({ type: "input", data: "too-early\n" }));
      await new Promise((r) => setTimeout(r, 50));
      expect(mockSendCommand).not.toHaveBeenCalled();

      // Simulate broadcast.ts delivering a controlChanged notification for a
      // take-control that just handed control to CONTROLLER_ID — mockGetSession
      // is never called again, proving the gate updates from this frame alone.
      mockGetSession.mockClear();
      capturedSocket.send(JSON.stringify({ type: "controlChanged", controllerMachineId: CONTROLLER_ID }));
      await waitMessage(ws); // the transformed controlChanged frame

      ws.send(JSON.stringify({ type: "input", data: "ls\n" }));
      await vi.waitFor(() => expect(mockSendCommand).toHaveBeenCalled());

      expect(mockSendCommand).toHaveBeenCalledWith(OWNER_ID, { type: "writeInput", sessionId: SESS_ID, data: "ls\n" });
      expect(mockGetSession).not.toHaveBeenCalled();

      ws.close();
      await waitClose(ws);
    });

    it("revokes the input gate when a later controlChanged hands control to someone else", async () => {
      mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: OWNER_ID, controllerMachineId: CONTROLLER_ID });
      let capturedSocket!: WebSocket;
      mockRegisterWatcher.mockImplementation((_id: string, socket: WebSocket) => {
        capturedSocket = socket;
      });

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch?machineId=${CONTROLLER_ID}`);
      await waitMessage(ws); // backlog: CONTROLLER_ID is the controller

      ws.send(JSON.stringify({ type: "input", data: "ls\n" }));
      await vi.waitFor(() => expect(mockSendCommand).toHaveBeenCalledTimes(1));

      // Control moves away from CONTROLLER_ID (e.g. someone else took it, or
      // it auto-reverted to the owner) — a second controlChanged must revoke
      // the gate this connection was granted by the first one.
      capturedSocket.send(JSON.stringify({ type: "controlChanged", controllerMachineId: OWNER_ID }));
      const revoked = await waitMessage(ws);
      expect(JSON.parse(revoked)).toEqual({ type: "controlChanged", isController: false, ownerMachineId: null });

      ws.send(JSON.stringify({ type: "input", data: "still-typing\n" }));
      await new Promise((r) => setTimeout(r, 50));

      expect(mockSendCommand).toHaveBeenCalledTimes(1); // no second relay after revocation

      ws.close();
      await waitClose(ws);
    });
  });

  describe("controlChanged personalization", () => {
    beforeEach(() => {
      mockSessionExists.mockResolvedValue(true);
      mockGetTranscript.mockResolvedValue([]);
      mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: OWNER_ID, controllerMachineId: OWNER_ID });
    });

    it("reveals ownerMachineId only to the watcher that becomes the new controller", async () => {
      let capturedSocket!: WebSocket;
      mockRegisterWatcher.mockImplementation((_id: string, socket: WebSocket) => {
        capturedSocket = socket;
      });

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch?machineId=${CONTROLLER_ID}`);
      await waitMessage(ws); // backlog

      capturedSocket.send(JSON.stringify({ type: "controlChanged", controllerMachineId: CONTROLLER_ID }));
      const message = await waitMessage(ws);

      expect(JSON.parse(message)).toEqual({ type: "controlChanged", isController: true, ownerMachineId: OWNER_ID });

      ws.close();
      await waitClose(ws);
    });

    it("does not reveal ownerMachineId or the real controllerMachineId to a watcher that isn't the new controller", async () => {
      let capturedSocket!: WebSocket;
      mockRegisterWatcher.mockImplementation((_id: string, socket: WebSocket) => {
        capturedSocket = socket;
      });

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch?machineId=${OWNER_ID}`);
      await waitMessage(ws); // backlog

      capturedSocket.send(JSON.stringify({ type: "controlChanged", controllerMachineId: CONTROLLER_ID }));
      const message = await waitMessage(ws);

      expect(JSON.parse(message)).toEqual({ type: "controlChanged", isController: false, ownerMachineId: null });

      ws.close();
      await waitClose(ws);
    });

    it("reveals nothing to a watcher with no declared machineId", async () => {
      let capturedSocket!: WebSocket;
      mockRegisterWatcher.mockImplementation((_id: string, socket: WebSocket) => {
        capturedSocket = socket;
      });

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch`);
      await waitMessage(ws); // backlog

      capturedSocket.send(JSON.stringify({ type: "controlChanged", controllerMachineId: CONTROLLER_ID }));
      const message = await waitMessage(ws);

      expect(JSON.parse(message)).toEqual({ type: "controlChanged", isController: false, ownerMachineId: null });

      ws.close();
      await waitClose(ws);
    });
  });

  describe("auto-revert on disconnect", () => {
    beforeEach(() => {
      mockSessionExists.mockResolvedValue(true);
      mockGetTranscript.mockResolvedValue([]);
      mockGetSession.mockResolvedValue({ id: SESS_ID, ownerMachineId: OWNER_ID, controllerMachineId: CONTROLLER_ID });
    });

    it("reverts control when the disconnecting watcher declared its machineId", async () => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch?machineId=${CONTROLLER_ID}`);
      await waitMessage(ws); // backlog
      ws.close();
      await waitClose(ws);

      await vi.waitFor(() => expect(mockRevertControlToOwner).toHaveBeenCalledWith(SESS_ID, CONTROLLER_ID));
    });

    it("does not attempt a revert for a watcher with no declared machineId", async () => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch`);
      await waitMessage(ws); // backlog
      // A prior test's socket can still be tearing down its own async
      // server-side close handler when this test starts; discard any stray
      // calls so only this test's own close is asserted below.
      mockRevertControlToOwner.mockClear();
      ws.close();
      await waitClose(ws);

      await new Promise((r) => setTimeout(r, 50));
      expect(mockRevertControlToOwner).not.toHaveBeenCalled();
    });
  });
});
