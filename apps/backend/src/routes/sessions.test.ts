import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { sessionRoutes } from "./sessions.js";
import { zodErrorHandler } from "../lib/errorHandler.js";
import { CHANNEL } from "../db/listener.js";
import { flattenSqlQueryChunks } from "../testUtils/sql.js";
import { mockTxUpdate } from "../testUtils/db.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("../db/client.js", () => ({ db: mockDb }));

const mockMachineExists = vi.hoisted(() => vi.fn());
vi.mock("../db/machines.js", () => ({ machineExists: mockMachineExists }));

const mockSearchSessions = vi.hoisted(() => vi.fn());
vi.mock("../db/sessionSearch.js", () => ({ searchSessions: mockSearchSessions }));

const SESS_ID = "00000000-0000-4000-8000-000000000011";
const WS_ID = "00000000-0000-4000-8000-000000000001";
const REQUESTING_MACHINE_ID = "00000000-0000-4000-8000-000000000052";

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
      mockTxUpdate(mockDb, [closed]);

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
      mockTxUpdate(mockDb, [closed]);

      const res = await app.inject({
        method: "PATCH",
        url: `/sessions/${SESS_ID}/close`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ exitCode: null }),
      });

      expect(res.statusCode).toBe(200);
    });

    it("sets exitedAt to a Date in the set() call", async () => {
      const { chain } = mockTxUpdate(mockDb, [{ ...sampleSession, exitedAt: "2024-01-01T01:00:00.000Z", exitCode: 1 }]);

      await app.inject({
        method: "PATCH",
        url: `/sessions/${SESS_ID}/close`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ exitCode: 1 }),
      });

      expect(chain.set).toHaveBeenCalledWith(expect.objectContaining({ exitedAt: expect.any(Date), exitCode: 1 }));
    });

    it("notifies the closed channel after a successful update", async () => {
      const { execute } = mockTxUpdate(mockDb, [{ ...sampleSession, exitedAt: "2024-01-01T01:00:00.000Z", exitCode: 0 }]);

      await app.inject({
        method: "PATCH",
        url: `/sessions/${SESS_ID}/close`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ exitCode: 0 }),
      });

      expect(execute).toHaveBeenCalledTimes(1);
      const [sqlArg] = execute.mock.calls[0];
      const flattened = flattenSqlQueryChunks(sqlArg);
      expect(flattened.text).toContain("pg_notify");
      expect(flattened.params).toContain(CHANNEL);
      const expectedPayload = JSON.stringify({ sessionId: SESS_ID, kind: "closed" });
      expect(flattened.params).toContain(expectedPayload);
    });

    it("returns 404 and does not notify when no session matches the id", async () => {
      const { execute } = mockTxUpdate(mockDb, []);

      const res = await app.inject({
        method: "PATCH",
        url: "/sessions/nonexistent/close",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ exitCode: 0 }),
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "not found" });
      expect(execute).not.toHaveBeenCalled();
    });
  });

  describe("POST /sessions/:id/take-control", () => {
    function post(body: unknown) {
      return app.inject({
        method: "POST",
        url: `/sessions/${SESS_ID}/take-control`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify(body),
      });
    }

    beforeEach(() => {
      mockMachineExists.mockResolvedValue(true);
    });

    it("returns 400 when the body is missing requestingMachineId", async () => {
      const res = await post({});
      expect(res.statusCode).toBe(400);
    });

    it("returns 400 when the requesting machine is not a paired machine", async () => {
      mockMachineExists.mockResolvedValue(false);

      const res = await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: "requesting machine is not paired" });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it("reassigns controllerMachineId and returns the updated session", async () => {
      const updated = { ...sampleSession, controllerMachineId: REQUESTING_MACHINE_ID };
      mockTxUpdate(mockDb, [updated]);

      const res = await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ controllerMachineId: REQUESTING_MACHINE_ID });
    });

    it("sets controllerMachineId to the requesting machine in the set() call", async () => {
      const { chain } = mockTxUpdate(mockDb, [{ ...sampleSession, controllerMachineId: REQUESTING_MACHINE_ID }]);

      await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(chain.set).toHaveBeenCalledWith({ controllerMachineId: REQUESTING_MACHINE_ID });
    });

    it("notifies controlChanged after a successful update", async () => {
      const { execute } = mockTxUpdate(mockDb, [{ ...sampleSession, controllerMachineId: REQUESTING_MACHINE_ID }]);

      await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(execute).toHaveBeenCalledTimes(1);
      const [sqlArg] = execute.mock.calls[0];
      const flattened = flattenSqlQueryChunks(sqlArg);
      expect(flattened.text).toContain("pg_notify");
      expect(flattened.params).toContain(CHANNEL);
      const expectedPayload = JSON.stringify({
        sessionId: SESS_ID,
        kind: "controlChanged",
        controllerMachineId: REQUESTING_MACHINE_ID,
      });
      expect(flattened.params).toContain(expectedPayload);
    });

    it("returns 404 and does not notify when no session matches the id", async () => {
      const { execute } = mockTxUpdate(mockDb, []);

      const res = await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "not found" });
      expect(execute).not.toHaveBeenCalled();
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

      const eventsChain = { from: vi.fn(), where: vi.fn(), orderBy: vi.fn(), limit: vi.fn() };
      eventsChain.from.mockReturnValue(eventsChain);
      eventsChain.where.mockReturnValue(eventsChain);
      eventsChain.orderBy.mockReturnValue(eventsChain);
      eventsChain.limit.mockResolvedValue([event]);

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

      const eventsChain = { from: vi.fn(), where: vi.fn(), orderBy: vi.fn(), limit: vi.fn() };
      eventsChain.from.mockReturnValue(eventsChain);
      eventsChain.where.mockReturnValue(eventsChain);
      eventsChain.orderBy.mockReturnValue(eventsChain);
      eventsChain.limit.mockResolvedValue([]);

      mockDb.select.mockReturnValueOnce(sessionChain).mockReturnValueOnce(eventsChain);

      const res = await app.inject({ method: "GET", url: `/sessions/${SESS_ID}/transcript` });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([]);
    });
  });

  describe("GET /sessions/search", () => {
    it("returns results from searchSessions", async () => {
      const results = [{ sessionId: SESS_ID, workspaceId: WS_ID, snippet: "...matched text..." }];
      mockSearchSessions.mockResolvedValue(results);

      const res = await app.inject({ method: "GET", url: "/sessions/search?q=hello" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(results);
      expect(mockSearchSessions).toHaveBeenCalledWith("hello");
    });

    it("returns 400 when q is missing", async () => {
      const res = await app.inject({ method: "GET", url: "/sessions/search" });

      expect(res.statusCode).toBe(400);
      expect(mockSearchSessions).not.toHaveBeenCalled();
    });

    it("returns 400 when q is shorter than 2 characters", async () => {
      const res = await app.inject({ method: "GET", url: "/sessions/search?q=a" });

      expect(res.statusCode).toBe(400);
      expect(mockSearchSessions).not.toHaveBeenCalled();
    });

    it("returns an empty array when nothing matches", async () => {
      mockSearchSessions.mockResolvedValue([]);

      const res = await app.inject({ method: "GET", url: "/sessions/search?q=nomatch" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([]);
    });
  });
});
