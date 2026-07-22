import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import { WebSocket } from "ws";
import type { AddressInfo } from "net";
import { ptyIngestRoutes } from "./pty-ingest.js";
import { CHANNEL } from "../db/listener.js";
import { flattenSqlQueryChunks } from "../testUtils/sql.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  transaction: vi.fn(),
}));
const mockPruneOldEvents = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock("../db/client.js", () => ({ db: mockDb }));
vi.mock("../db/ptyEvents.js", () => ({ pruneOldEvents: mockPruneOldEvents }));

const mockAppendSearchText = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("../db/sessionSearch.js", () => ({ appendSearchText: mockAppendSearchText }));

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

// mockTx.insert(...).values(...).returning(...) resolves with a row whose
// id increments per call, so multi-chunk tests can assert distinct NOTIFY payloads.
function makeMockTx() {
  let nextId = 1;
  const execute = vi.fn().mockResolvedValue(undefined);
  const returning = vi.fn().mockImplementation(() => Promise.resolve([{ id: nextId++ }]));
  const values = vi.fn().mockReturnValue({ returning });
  const insert = vi.fn().mockReturnValue({ values });
  return { insert, execute, values, returning };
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

    it("does not open a transaction when the session does not exist", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(sessionChain);

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/stream`);
      await waitClose(ws);

      expect(mockDb.transaction).not.toHaveBeenCalled();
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

    it("inserts a pty_event row and notifies within one transaction", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const tx = makeMockTx();
      let txDoneResolve!: () => void;
      const txDone = new Promise<void>((r) => { txDoneResolve = r; });
      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
        await cb(tx);
        txDoneResolve();
      });

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      const chunkTs = 1704067201000;
      const rawBytes = Buffer.from("hello pty");
      ws.send(JSON.stringify({ ts: chunkTs, data: rawBytes.toString("base64") }));

      await txDone;

      expect(tx.insert).toHaveBeenCalled();
      expect(tx.values).toHaveBeenCalledWith({
        sessionId: SESS_ID,
        ts: new Date(chunkTs),
        data: rawBytes,
      });
      expect(tx.execute).toHaveBeenCalledTimes(1);
      const [sqlArg] = tx.execute.mock.calls[0];
      const flattened = flattenSqlQueryChunks(sqlArg);
      expect(flattened.text).toContain("pg_notify");
      expect(flattened.params).toContain(CHANNEL);

      ws.close();
      await waitClose(ws);
    });

    it("binds the NOTIFY payload as a parameter, not interpolated text (no manual escaping)", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const tx = makeMockTx();
      let txDoneResolve!: () => void;
      const txDone = new Promise<void>((r) => { txDoneResolve = r; });
      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
        await cb(tx);
        txDoneResolve();
      });

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      const chunkTs = 1704067201000;
      ws.send(JSON.stringify({ ts: chunkTs, data: Buffer.from("hi").toString("base64") }));

      await txDone;

      const [sqlArg] = tx.execute.mock.calls[0];
      const flattened = flattenSqlQueryChunks(sqlArg);
      const expectedPayload = JSON.stringify({ sessionId: SESS_ID, kind: "chunk", eventId: 1 });
      expect(flattened.params).toContain(expectedPayload);
      // static text chunks contain no raw payload/session data, proving it is bound not interpolated
      expect(flattened.text).not.toContain(SESS_ID);

      ws.close();
      await waitClose(ws);
    });

    it("converts the base64 data field to a Buffer before inserting", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const tx = makeMockTx();
      let txDoneResolve!: () => void;
      const txDone = new Promise<void>((r) => { txDoneResolve = r; });
      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
        await cb(tx);
        txDoneResolve();
      });

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      const originalText = "\x1b[32mhello\x1b[0m";
      ws.send(JSON.stringify({ ts: 1000000000000, data: Buffer.from(originalText).toString("base64") }));

      await txDone;

      const { data } = tx.values.mock.calls[0][0] as { data: Buffer };
      expect(Buffer.isBuffer(data)).toBe(true);
      expect(data.toString()).toBe(originalText);

      ws.close();
      await waitClose(ws);
    });

    it("closes with 1008 and does not open a transaction when a malformed frame is received", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      ws.send("not valid json");
      const { code, reason } = await waitClose(ws);

      expect(code).toBe(1008);
      expect(reason).toBe("invalid frame");
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it("runs one transaction per chunk for multiple messages", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const tx = makeMockTx();
      let callCount = 0;
      let secondDoneResolve!: () => void;
      const secondDone = new Promise<void>((r) => { secondDoneResolve = r; });
      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
        await cb(tx);
        callCount++;
        if (callCount === 2) secondDoneResolve();
      });

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      ws.send(JSON.stringify({ ts: 1000000000001, data: Buffer.from("chunk 1").toString("base64") }));
      ws.send(JSON.stringify({ ts: 1000000000002, data: Buffer.from("chunk 2").toString("base64") }));

      await secondDone;

      expect(mockDb.transaction).toHaveBeenCalledTimes(2);
      expect(tx.values.mock.calls[0][0]).toMatchObject({ sessionId: SESS_ID, ts: new Date(1000000000001) });
      expect(tx.values.mock.calls[1][0]).toMatchObject({ sessionId: SESS_ID, ts: new Date(1000000000002) });

      ws.close();
      await waitClose(ws);
    });

    it("prunes old events for the session once the ingest socket closes", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      ws.close();
      await waitClose(ws);

      await vi.waitFor(() => expect(mockPruneOldEvents).toHaveBeenCalledWith(SESS_ID));
    });

    it("logs and swallows a rejected prune when the ingest socket closes", async () => {
      // A distinct session id (not the shared SESS_ID other tests in this file
      // use) plus a session-id-conditional rejection, rather than
      // mockRejectedValueOnce: a straggling server-side close handler from a
      // PRIOR test can fire after this test's setup (client-side "close" is
      // observed before the server finishes tearing down its handler), and
      // would otherwise consume an order-based "Once" rejection meant for
      // this test's own socket, making the assertion flaky under full-suite runs.
      const REJECT_SESS_ID = "00000000-0000-4000-8000-000000000099";
      const rejectSession = { ...sampleSession, id: REJECT_SESS_ID };
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([rejectSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const pruneError = new Error("prune failed");
      mockPruneOldEvents.mockImplementation((id: string) =>
        id === REJECT_SESS_ID ? Promise.reject(pruneError) : Promise.resolve(undefined),
      );
      const logError = vi.spyOn(app.log, "error").mockImplementation(() => app.log);

      const ws = await openWs(port, `/sessions/${REJECT_SESS_ID}/stream`);
      ws.close();
      await waitClose(ws);

      await vi.waitFor(() => expect(logError).toHaveBeenCalledWith(pruneError));
    });
  });

  describe("search-text buffering", () => {
    it("flushes ANSI-stripped chunk text to appendSearchText when the connection closes", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const tx = makeMockTx();
      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
        await cb(tx);
      });

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      const coloredText = "\x1b[32mhello\x1b[0m";
      ws.send(JSON.stringify({ ts: 1000000000000, data: Buffer.from(coloredText).toString("base64") }));

      // Give the message handler's transaction a tick to resolve before closing.
      await new Promise((r) => setTimeout(r, 10));
      ws.close();
      await waitClose(ws);

      await vi.waitFor(() => {
        expect(mockAppendSearchText).toHaveBeenCalledWith(SESS_ID, "hello");
      });
    });

    it("does not call appendSearchText when the connection closes with nothing buffered", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      ws.close();
      await waitClose(ws);

      expect(mockAppendSearchText).not.toHaveBeenCalled();
    });

    it("masks a secret before it reaches appendSearchText, while the raw pty_events insert stays unmodified", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const tx = makeMockTx();
      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
        await cb(tx);
      });

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      const secretLine = "AWS key: AKIAIOSFODNN7EXAMPLE";
      const rawBytes = Buffer.from(secretLine);
      ws.send(JSON.stringify({ ts: 1000000000000, data: rawBytes.toString("base64") }));

      await new Promise((r) => setTimeout(r, 10));
      ws.close();
      await waitClose(ws);

      expect(tx.values.mock.calls[0][0]).toMatchObject({ data: rawBytes });

      await vi.waitFor(() => {
        expect(mockAppendSearchText).toHaveBeenCalledWith(SESS_ID, "AWS key: [redacted:aws-access-key]");
      });
    });

    it("only partially redacts a PEM private key block split across two flush batches (known v1 boundary gap)", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const tx = makeMockTx();
      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
        await cb(tx);
      });

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      const firstHalf = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA...\n";
      const secondHalf = "-----END RSA PRIVATE KEY-----\n";
      ws.send(JSON.stringify({ ts: 1000000000000, data: Buffer.from(firstHalf).toString("base64") }));

      // Wait past the searchTextBuffer's flush interval (1.5s) so the first
      // half is redact()ed and flushed to appendSearchText on its own, before
      // the second half arrives in a separate buffer/flush cycle — reproducing
      // the documented cross-flush split.
      await vi.waitFor(() => expect(mockAppendSearchText).toHaveBeenCalledWith(SESS_ID, firstHalf), {
        timeout: 3000,
        interval: 100,
      });

      ws.send(JSON.stringify({ ts: 1000000000001, data: Buffer.from(secondHalf).toString("base64") }));
      await new Promise((r) => setTimeout(r, 10));
      ws.close();
      await waitClose(ws);

      // Neither half alone contains both BEGIN and END, so the private-key
      // pattern can't match in either flush and both halves reach
      // appendSearchText unredacted — the gap the code-site comment documents.
      await vi.waitFor(() => expect(mockAppendSearchText).toHaveBeenCalledWith(SESS_ID, secondHalf));
      expect(mockAppendSearchText).toHaveBeenCalledTimes(2);
    }, 5000);
  });
});
