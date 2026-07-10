import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import { WebSocket } from "ws";
import type { AddressInfo } from "net";

const mockMachineExists = vi.hoisted(() => vi.fn());
vi.mock("../db/machines.js", () => ({ machineExists: mockMachineExists }));

const MACHINE_ID = "00000000-0000-4000-8000-000000000031";
const WS_OPEN = 1;

function fakeSocket(readyState: number = WS_OPEN) {
  const handlers: Record<string, () => void> = {};
  return {
    readyState,
    send: vi.fn(),
    close: vi.fn(),
    on: vi.fn((event: string, cb: () => void) => { handlers[event] = cb; }),
    triggerClose: () => handlers.close?.(),
  };
}

describe("ws/machine-control registry", () => {
  beforeEach(() => vi.resetModules());

  it("registers a socket and reports it online", async () => {
    const { registerControlSocket, isMachineOnline } = await import("./machine-control.js");
    const socket = fakeSocket();
    registerControlSocket(MACHINE_ID, socket as never);
    expect(isMachineOnline(MACHINE_ID)).toBe(true);
  });

  it("reports a machine offline when it has no registered socket", async () => {
    const { isMachineOnline } = await import("./machine-control.js");
    expect(isMachineOnline("unregistered-machine")).toBe(false);
  });

  it("closes the superseded socket when a second connection registers for the same machine", async () => {
    const { registerControlSocket } = await import("./machine-control.js");
    const first = fakeSocket();
    const second = fakeSocket();
    registerControlSocket(MACHINE_ID, first as never);
    registerControlSocket(MACHINE_ID, second as never);
    expect(first.close).toHaveBeenCalledWith(4000, "superseded by new connection");
  });

  it("removes the socket from the registry on close", async () => {
    const { registerControlSocket, isMachineOnline } = await import("./machine-control.js");
    const socket = fakeSocket();
    registerControlSocket(MACHINE_ID, socket as never);
    socket.triggerClose();
    expect(isMachineOnline(MACHINE_ID)).toBe(false);
  });

  it("does not remove a newer socket when an older, already-superseded one closes late", async () => {
    const { registerControlSocket, isMachineOnline } = await import("./machine-control.js");
    const first = fakeSocket();
    const second = fakeSocket();
    registerControlSocket(MACHINE_ID, first as never);
    registerControlSocket(MACHINE_ID, second as never);
    first.triggerClose();
    expect(isMachineOnline(MACHINE_ID)).toBe(true);
  });

  it("sendCommand delivers to an open registered socket and returns true", async () => {
    const { registerControlSocket, sendCommand } = await import("./machine-control.js");
    const socket = fakeSocket();
    registerControlSocket(MACHINE_ID, socket as never);

    const delivered = sendCommand(MACHINE_ID, { type: "killSession", sessionId: "sess-1" });

    expect(delivered).toBe(true);
    expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ type: "killSession", sessionId: "sess-1" }));
  });

  it("sendCommand returns false when the machine has no registered socket", async () => {
    const { sendCommand } = await import("./machine-control.js");
    const delivered = sendCommand("unregistered-machine", { type: "killSession", sessionId: "sess-1" });
    expect(delivered).toBe(false);
  });

  it("sendCommand returns false and does not send when the socket is not OPEN", async () => {
    const { registerControlSocket, sendCommand } = await import("./machine-control.js");
    const socket = fakeSocket(2); // CLOSING
    registerControlSocket(MACHINE_ID, socket as never);

    const delivered = sendCommand(MACHINE_ID, { type: "killSession", sessionId: "sess-1" });

    expect(delivered).toBe(false);
    expect(socket.send).not.toHaveBeenCalled();
  });
});

function buildApp() {
  const app = Fastify({ logger: false });
  app.register(websocket);
  app.register(async (instance) => {
    const { machineControlRoutes } = await import("./machine-control.js");
    await instance.register(machineControlRoutes);
  });
  return app;
}

function openWs(port: number, path: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function waitClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
  });
}

describe("GET /machines/:id/control (WebSocket)", () => {
  let app: ReturnType<typeof buildApp>;
  let port: number;

  beforeEach(async () => {
    vi.resetModules();
    mockMachineExists.mockReset();
    app = buildApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    port = (app.server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    await app.close();
  });

  it("closes with code 1008 when the machine does not exist", async () => {
    mockMachineExists.mockResolvedValue(false);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/machines/${MACHINE_ID}/control`);
    const { code, reason } = await waitClose(ws);

    expect(code).toBe(1008);
    expect(reason).toBe("machine not found");
  });

  it("stays open when the machine exists", async () => {
    mockMachineExists.mockResolvedValue(true);

    const ws = await openWs(port, `/machines/${MACHINE_ID}/control`);
    expect(ws.readyState).toBe(WebSocket.OPEN);
    ws.close();
    await waitClose(ws);
  });

  it("closes with code 1008 on a malformed frame", async () => {
    mockMachineExists.mockResolvedValue(true);

    const ws = await openWs(port, `/machines/${MACHINE_ID}/control`);
    ws.send("not valid json");
    const { code, reason } = await waitClose(ws);

    expect(code).toBe(1008);
    expect(reason).toBe("invalid frame");
  });

  it("closes with code 1008 when the frame doesn't match a known event shape", async () => {
    mockMachineExists.mockResolvedValue(true);

    const ws = await openWs(port, `/machines/${MACHINE_ID}/control`);
    ws.send(JSON.stringify({ type: "bogus" }));
    const { code, reason } = await waitClose(ws);

    expect(code).toBe(1008);
    expect(reason).toBe("invalid frame");
  });

  it("stays open on a valid launchAck event with no pending request waiting", async () => {
    mockMachineExists.mockResolvedValue(true);

    const ws = await openWs(port, `/machines/${MACHINE_ID}/control`);
    ws.send(JSON.stringify({ type: "launchAck", requestId: "00000000-0000-4000-8000-000000000041", sessionId: "00000000-0000-4000-8000-000000000042" }));

    // No consumer is awaiting this requestId — confirm it's a harmless no-op
    // (not an error), and the socket stays open.
    await new Promise((r) => setTimeout(r, 20));
    expect(ws.readyState).toBe(WebSocket.OPEN);

    ws.close();
    await waitClose(ws);
  });

  describe("awaitLaunchAck", () => {
    const REQUEST_ID = "00000000-0000-4000-8000-000000000061";
    const SESSION_ID = "00000000-0000-4000-8000-000000000062";

    it("resolves with the sessionId when a matching launchAck event arrives from the target machine's socket", async () => {
      mockMachineExists.mockResolvedValue(true);
      const { awaitLaunchAck } = await import("./machine-control.js");

      const ws = await openWs(port, `/machines/${MACHINE_ID}/control`);
      const pending = awaitLaunchAck(REQUEST_ID, MACHINE_ID);
      ws.send(JSON.stringify({ type: "launchAck", requestId: REQUEST_ID, sessionId: SESSION_ID }));

      await expect(pending).resolves.toBe(SESSION_ID);
      ws.close();
      await waitClose(ws);
    });

    it("rejects with the error message when a matching launchError event arrives from the target machine's socket", async () => {
      mockMachineExists.mockResolvedValue(true);
      const { awaitLaunchAck } = await import("./machine-control.js");

      const ws = await openWs(port, `/machines/${MACHINE_ID}/control`);
      const pending = awaitLaunchAck(REQUEST_ID, MACHINE_ID);
      ws.send(JSON.stringify({ type: "launchError", requestId: REQUEST_ID, message: "workspace not found on disk" }));

      await expect(pending).rejects.toThrow("workspace not found on disk");
      ws.close();
      await waitClose(ws);
    });

    it("ignores an ack/error for a different requestId", async () => {
      mockMachineExists.mockResolvedValue(true);
      const { awaitLaunchAck } = await import("./machine-control.js");

      const ws = await openWs(port, `/machines/${MACHINE_ID}/control`);
      const pending = awaitLaunchAck(REQUEST_ID, MACHINE_ID, 200);
      ws.send(JSON.stringify({ type: "launchAck", requestId: "00000000-0000-4000-8000-000000000099", sessionId: SESSION_ID }));

      await expect(pending).rejects.toThrow("timed out waiting for the home machine to respond");
      ws.close();
      await waitClose(ws);
    });

    it("ignores a matching requestId delivered by a different machine's socket than the target", async () => {
      mockMachineExists.mockResolvedValue(true);
      const OTHER_MACHINE_ID = "00000000-0000-4000-8000-000000000032";
      const { awaitLaunchAck } = await import("./machine-control.js");

      const ws = await openWs(port, `/machines/${OTHER_MACHINE_ID}/control`);
      const pending = awaitLaunchAck(REQUEST_ID, MACHINE_ID, 200);
      ws.send(JSON.stringify({ type: "launchAck", requestId: REQUEST_ID, sessionId: SESSION_ID }));

      await expect(pending).rejects.toThrow("timed out waiting for the home machine to respond");
      ws.close();
      await waitClose(ws);
    });

    it("rejects with a timeout error when nothing responds in time", async () => {
      const { awaitLaunchAck } = await import("./machine-control.js");
      await expect(awaitLaunchAck(REQUEST_ID, MACHINE_ID, 50)).rejects.toThrow(
        "timed out waiting for the home machine to respond",
      );
    });
  });
});
