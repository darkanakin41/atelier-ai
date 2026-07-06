import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { ZodError } from "zod";
import { ticketRoutes } from "./tickets.js";
import { zodErrorHandler } from "../lib/errorHandler.js";

const mockDb = vi.hoisted(() => ({ select: vi.fn() }));
const getConnector = vi.hoisted(() => vi.fn());

vi.mock("../db/client.js", () => ({ db: mockDb }));
vi.mock("../connectors/registry.js", () => ({ getConnector }));

const CONN_ID = "11111111-1111-4111-8111-111111111111";
const row = {
  id: CONN_ID,
  provider: "gitlab",
  baseUrl: "https://gitlab.example.com",
  token: "glpat-secret",
};
const ctx = { baseUrl: row.baseUrl, token: row.token };

const ticket = {
  id: "7/42",
  key: "#42",
  title: "Fix the bug",
  description: "d",
  status: "opened",
  url: "https://gitlab.example.com/g/p/-/issues/42",
  assignee: null,
  labels: [],
  parent: null,
  children: [],
};

function mockSelectReturns(rows: unknown[]) {
  const chain = { from: vi.fn(), where: vi.fn() };
  chain.from.mockReturnValue(chain);
  chain.where.mockResolvedValue(rows);
  mockDb.select.mockReturnValue(chain);
}

function post(app: ReturnType<typeof Fastify>, url: string, body: unknown) {
  return app.inject({ method: "POST", url, headers: { "content-type": "application/json" }, payload: JSON.stringify(body) });
}

describe("ticketRoutes", () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify({ logger: false });
    app.setErrorHandler(zodErrorHandler);
    await app.register(ticketRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe("POST /tickets/list", () => {
    it("validates the query and returns normalized tickets from the connector", async () => {
      mockSelectReturns([row]);
      const validated = { projectId: "7" };
      const listTickets = vi.fn().mockResolvedValue({ tickets: [ticket], isLast: true });
      getConnector.mockReturnValue({ validateQuery: vi.fn().mockReturnValue(validated), listTickets });

      const res = await post(app, "/tickets/list", { connectionId: CONN_ID, query: { projectId: "7" } });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ tickets: [ticket], isLast: true });
      expect(listTickets).toHaveBeenCalledWith(ctx, validated, undefined);
    });

    it("forwards email from the DB row into the ConnectionContext", async () => {
      mockSelectReturns([{ ...row, email: "user@example.com" }]);
      const validated = { projectId: "7" };
      const listTickets = vi.fn().mockResolvedValue({ tickets: [ticket], isLast: true });
      getConnector.mockReturnValue({ validateQuery: vi.fn().mockReturnValue(validated), listTickets });

      const res = await post(app, "/tickets/list", { connectionId: CONN_ID, query: { projectId: "7" } });

      expect(res.statusCode).toBe(200);
      expect(listTickets).toHaveBeenCalledWith(
        { baseUrl: row.baseUrl, token: row.token, email: "user@example.com" },
        validated,
        undefined,
      );
    });

    it("coerces a null email to undefined in the ConnectionContext", async () => {
      mockSelectReturns([{ ...row, email: null }]);
      const validated = { projectId: "7" };
      const listTickets = vi.fn().mockResolvedValue({ tickets: [ticket], isLast: true });
      getConnector.mockReturnValue({ validateQuery: vi.fn().mockReturnValue(validated), listTickets });

      const res = await post(app, "/tickets/list", { connectionId: CONN_ID, query: { projectId: "7" } });

      expect(res.statusCode).toBe(200);
      const passedCtx = listTickets.mock.calls[0][0];
      expect(passedCtx).toEqual({ baseUrl: row.baseUrl, token: row.token, email: undefined });
      expect(passedCtx.email).toBeUndefined();
      expect(passedCtx.email).not.toBeNull();
    });

    it("returns 404 when the connection is missing", async () => {
      mockSelectReturns([]);
      const res = await post(app, "/tickets/list", { connectionId: CONN_ID, query: {} });
      expect(res.statusCode).toBe(404);
    });

    it("returns 400 when the connector rejects the query", async () => {
      mockSelectReturns([row]);
      getConnector.mockReturnValue({
        validateQuery: vi.fn(() => {
          throw new ZodError([]);
        }),
        listTickets: vi.fn(),
      });

      const res = await post(app, "/tickets/list", { connectionId: CONN_ID, query: { bad: true } });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: "invalid query" });
    });

    it("forwards pageToken to the connector", async () => {
      mockSelectReturns([row]);
      const validated = { projectId: "7" };
      const listTickets = vi.fn().mockResolvedValue({ tickets: [], isLast: true });
      getConnector.mockReturnValue({ validateQuery: vi.fn().mockReturnValue(validated), listTickets });

      const res = await post(app, "/tickets/list", { connectionId: CONN_ID, query: { projectId: "7" }, pageToken: "cursor123" });

      expect(listTickets).toHaveBeenCalledWith(ctx, validated, "cursor123");
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ tickets: [], isLast: true });
    });

    it("passes nextPageToken from the connector through to the response", async () => {
      mockSelectReturns([row]);
      const validated = { projectId: "7" };
      const listTickets = vi.fn().mockResolvedValue({ tickets: [], isLast: false, nextPageToken: "tok2" });
      getConnector.mockReturnValue({ validateQuery: vi.fn().mockReturnValue(validated), listTickets });

      const res = await post(app, "/tickets/list", { connectionId: CONN_ID, query: { projectId: "7" } });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ tickets: [], isLast: false, nextPageToken: "tok2" });
    });

    it("returns 400 on a malformed request envelope", async () => {
      const res = await post(app, "/tickets/list", { connectionId: "not-a-uuid", query: {} });
      expect(res.statusCode).toBe(400);
    });

    it("propagates a non-validation connector error as 500", async () => {
      mockSelectReturns([row]);
      getConnector.mockReturnValue({
        validateQuery: vi.fn(() => {
          throw new Error("boom");
        }),
        listTickets: vi.fn(),
      });

      const res = await post(app, "/tickets/list", { connectionId: CONN_ID, query: {} });
      expect(res.statusCode).toBe(500);
    });
  });

  describe("POST /tickets/get", () => {
    it("returns a single normalized ticket from the connector", async () => {
      mockSelectReturns([row]);
      const getTicket = vi.fn().mockResolvedValue(ticket);
      getConnector.mockReturnValue({ getTicket });

      const res = await post(app, "/tickets/get", { connectionId: CONN_ID, id: "7/42" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(ticket);
      expect(getTicket).toHaveBeenCalledWith(ctx, "7/42");
    });

    it("returns 404 when the connection is missing", async () => {
      mockSelectReturns([]);
      const res = await post(app, "/tickets/get", { connectionId: CONN_ID, id: "7/42" });
      expect(res.statusCode).toBe(404);
    });
  });
});
