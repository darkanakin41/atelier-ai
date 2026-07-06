import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import { WebSocket } from "ws";
import type { AddressInfo } from "net";
import { ptyIngestRoutes } from "./pty-ingest.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
}));

vi.mock("../db/client.js", () => ({ db: mockDb }));

const SESS_ID = "00000000-0000-4000-8000-000000000011";
const WS_ID = "00000000-0000-4000-8000-000000000001";

const sampleSession = {
  id: SESS_ID,
  workspaceId: WS_ID,
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: null,
  exitCode: null,
};

function buildApp() {
  const app = Fastify({ logger: false });
  app.register(websocket);
  app.register(ptyIngestRoutes);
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

describe("ptyIngestRoutes", () => {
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

  describe("GET /sessions/:id/stream (WebSocket)", () => {
    it("closes with code 1008 when the session does not exist", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(sessionChain);

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/stream`);
      const { code, reason } = await waitClose(ws);

      expect(code).toBe(1008);
      expect(reason).toBe("session not found");
    });

    it("does not insert anything when the session does not exist", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(sessionChain);

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/stream`);
      await waitClose(ws);

      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it("stays open when the session exists", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      expect(ws.readyState).toBe(WebSocket.OPEN);
      ws.close();
      await waitClose(ws);
    });

    it("inserts a pty_event row when a valid chunk is received", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      let insertDoneResolve!: () => void;
      const insertDone = new Promise<void>((r) => { insertDoneResolve = r; });
      const insertChain = {
        values: vi.fn().mockImplementation(() => {
          insertDoneResolve();
          return Promise.resolve(undefined);
        }),
      };
      mockDb.insert.mockReturnValue(insertChain);

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      const chunkTs = 1704067201000;
      const rawBytes = Buffer.from("hello pty");
      ws.send(JSON.stringify({ ts: chunkTs, data: rawBytes.toString("base64") }));

      await insertDone;

      expect(insertChain.values).toHaveBeenCalledWith({
        sessionId: SESS_ID,
        ts: new Date(chunkTs),
        data: rawBytes,
      });

      ws.close();
      await waitClose(ws);
    });

    it("converts the base64 data field to a Buffer before inserting", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      let insertDoneResolve!: () => void;
      const insertDone = new Promise<void>((r) => { insertDoneResolve = r; });
      const insertChain = {
        values: vi.fn().mockImplementation(() => {
          insertDoneResolve();
          return Promise.resolve(undefined);
        }),
      };
      mockDb.insert.mockReturnValue(insertChain);

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      const originalText = "\x1b[32mhello\x1b[0m";
      ws.send(JSON.stringify({ ts: 1000000000000, data: Buffer.from(originalText).toString("base64") }));

      await insertDone;

      const { data } = insertChain.values.mock.calls[0][0] as { data: Buffer };
      expect(Buffer.isBuffer(data)).toBe(true);
      expect(data.toString()).toBe(originalText);

      ws.close();
      await waitClose(ws);
    });

    it("closes with 1008 and does not insert when a malformed frame is received", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      ws.send("not valid json");
      const { code, reason } = await waitClose(ws);

      expect(code).toBe(1008);
      expect(reason).toBe("invalid frame");
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it("inserts each chunk individually for multiple messages", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      let callCount = 0;
      let secondInsertResolve!: () => void;
      const secondInsertDone = new Promise<void>((r) => { secondInsertResolve = r; });

      const insertChain = {
        values: vi.fn().mockImplementation(() => {
          callCount++;
          if (callCount === 2) secondInsertResolve();
          return Promise.resolve(undefined);
        }),
      };
      mockDb.insert.mockReturnValue(insertChain);

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      ws.send(JSON.stringify({ ts: 1000000000001, data: Buffer.from("chunk 1").toString("base64") }));
      ws.send(JSON.stringify({ ts: 1000000000002, data: Buffer.from("chunk 2").toString("base64") }));

      await secondInsertDone;

      expect(insertChain.values).toHaveBeenCalledTimes(2);
      expect(insertChain.values.mock.calls[0][0]).toMatchObject({ sessionId: SESS_ID, ts: new Date(1000000000001) });
      expect(insertChain.values.mock.calls[1][0]).toMatchObject({ sessionId: SESS_ID, ts: new Date(1000000000002) });

      ws.close();
      await waitClose(ws);
    });
  });
});
