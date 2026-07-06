import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { sessionRoutes } from "./sessions.js";
import { zodErrorHandler } from "../lib/errorHandler.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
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

describe("sessionRoutes", () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify({ logger: false });
    app.setErrorHandler(zodErrorHandler);
    await app.register(sessionRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe("GET /workspaces/:workspaceId/sessions", () => {
    it("returns sessions for the given workspace ordered by startedAt", async () => {
      const data = [sampleSession];
      const chain = { from: vi.fn(), where: vi.fn(), orderBy: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.orderBy.mockResolvedValue(data);
      mockDb.select.mockReturnValue(chain);

      const res = await app.inject({ method: "GET", url: "/workspaces/ws-1/sessions" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(data);
    });

    it("returns empty array when workspace has no sessions", async () => {
      const chain = { from: vi.fn(), where: vi.fn(), orderBy: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.orderBy.mockResolvedValue([]);
      mockDb.select.mockReturnValue(chain);

      const res = await app.inject({ method: "GET", url: "/workspaces/ws-2/sessions" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([]);
    });
  });

  describe("POST /sessions", () => {
    it("creates a session and returns 201 with the created record", async () => {
      const body = { id: SESS_ID, workspaceId: WS_ID };
      const created = { ...body, startedAt: "2024-01-01T00:00:00.000Z", exitedAt: null, exitCode: null };
      const chain = { values: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.returning.mockResolvedValue([created]);
      mockDb.insert.mockReturnValue(chain);

      const res = await app.inject({
        method: "POST",
        url: "/sessions",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify(body),
      });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ id: SESS_ID, workspaceId: WS_ID });
    });

    it("passes id and workspaceId to db.insert().values()", async () => {
      const SESS_ID2 = "00000000-0000-4000-8000-000000000012";
      const body = { id: SESS_ID2, workspaceId: WS_ID };
      const chain = { values: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.returning.mockResolvedValue([{ ...body, startedAt: "2024-01-01T00:00:00.000Z", exitedAt: null, exitCode: null }]);
      mockDb.insert.mockReturnValue(chain);

      await app.inject({
        method: "POST",
        url: "/sessions",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify(body),
      });

      expect(chain.values).toHaveBeenCalledWith({ id: SESS_ID2, workspaceId: WS_ID });
    });

    it("returns 400 when the body is missing required fields", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/sessions",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ id: "sess-1" }),
      });

      expect(res.statusCode).toBe(400);
    });
  });

  describe("PATCH /sessions/:id/close", () => {
    it("closes the session and returns the updated record", async () => {
      const closed = { ...sampleSession, exitedAt: "2024-01-01T01:00:00.000Z", exitCode: 0 };
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([closed]);
      mockDb.update.mockReturnValue(chain);

      const res = await app.inject({
        method: "PATCH",
        url: `/sessions/${SESS_ID}/close`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ exitCode: 0 }),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ id: SESS_ID, exitCode: 0 });
    });

    it("accepts null exitCode", async () => {
      const closed = { ...sampleSession, exitedAt: "2024-01-01T01:00:00.000Z", exitCode: null };
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([closed]);
      mockDb.update.mockReturnValue(chain);

      const res = await app.inject({
        method: "PATCH",
        url: `/sessions/${SESS_ID}/close`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ exitCode: null }),
      });

      expect(res.statusCode).toBe(200);
    });

    it("sets exitedAt to a Date in the set() call", async () => {
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([{ ...sampleSession, exitedAt: "2024-01-01T01:00:00.000Z", exitCode: 1 }]);
      mockDb.update.mockReturnValue(chain);

      await app.inject({
        method: "PATCH",
        url: `/sessions/${SESS_ID}/close`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ exitCode: 1 }),
      });

      expect(chain.set).toHaveBeenCalledWith(expect.objectContaining({ exitedAt: expect.any(Date), exitCode: 1 }));
    });

    it("returns 404 when no session matches the id", async () => {
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([]);
      mockDb.update.mockReturnValue(chain);

      const res = await app.inject({
        method: "PATCH",
        url: "/sessions/nonexistent/close",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ exitCode: 0 }),
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "not found" });
    });
  });

  describe("GET /sessions/:id/transcript", () => {
    it("returns 404 when the session does not exist", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(sessionChain);

      const res = await app.inject({ method: "GET", url: "/sessions/nonexistent/transcript" });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "not found" });
    });

    it("returns transcript events as base64-encoded chunks", async () => {
      const rawData = Buffer.from("hello pty");
      const event = { id: 1, sessionId: "sess-1", ts: "2024-01-01T00:00:01.000Z", data: rawData };

      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);

      const eventsChain = { from: vi.fn(), where: vi.fn(), orderBy: vi.fn() };
      eventsChain.from.mockReturnValue(eventsChain);
      eventsChain.where.mockReturnValue(eventsChain);
      eventsChain.orderBy.mockResolvedValue([event]);

      mockDb.select.mockReturnValueOnce(sessionChain).mockReturnValueOnce(eventsChain);

      const res = await app.inject({ method: "GET", url: `/sessions/${SESS_ID}/transcript` });

      expect(res.statusCode).toBe(200);
      const body = res.json() as Array<{ ts: unknown; data: string }>;
      expect(body).toHaveLength(1);
      expect(body[0].data).toBe(rawData.toString("base64"));
    });

    it("returns an empty array when the session exists but has no events", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);

      const eventsChain = { from: vi.fn(), where: vi.fn(), orderBy: vi.fn() };
      eventsChain.from.mockReturnValue(eventsChain);
      eventsChain.where.mockReturnValue(eventsChain);
      eventsChain.orderBy.mockResolvedValue([]);

      mockDb.select.mockReturnValueOnce(sessionChain).mockReturnValueOnce(eventsChain);

      const res = await app.inject({ method: "GET", url: `/sessions/${SESS_ID}/transcript` });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([]);
    });
  });
});
