import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { connectionRoutes } from "./connections.js";
import { zodErrorHandler } from "../lib/errorHandler.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}));
const getConnector = vi.hoisted(() => vi.fn());

vi.mock("../db/client.js", () => ({ db: mockDb }));
vi.mock("../connectors/registry.js", () => ({ getConnector }));

const ID = "11111111-1111-4111-8111-111111111111";

const publicConn = {
  id: ID,
  name: "Work GitLab",
  provider: "gitlab",
  baseUrl: "https://gitlab.example.com",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("connectionRoutes", () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify({ logger: false });
    app.setErrorHandler(zodErrorHandler);
    await app.register(connectionRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe("GET /connections", () => {
    it("lists connections without ever selecting the token column", async () => {
      const chain = { from: vi.fn(), orderBy: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.orderBy.mockResolvedValue([publicConn]);
      mockDb.select.mockReturnValue(chain);

      const res = await app.inject({ method: "GET", url: "/connections" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([publicConn]);
      expect(Object.keys(mockDb.select.mock.calls[0][0])).not.toContain("token");
    });
  });

  describe("POST /connections", () => {
    const body = {
      id: ID,
      name: "Work GitLab",
      provider: "gitlab",
      baseUrl: "https://gitlab.example.com",
      token: "glpat-secret",
    };

    it("persists the token but returns the record without it", async () => {
      const chain = { values: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.returning.mockResolvedValue([publicConn]);
      mockDb.insert.mockReturnValue(chain);

      const res = await app.inject({
        method: "POST",
        url: "/connections",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify(body),
      });

      expect(res.statusCode).toBe(201);
      expect(res.json()).not.toHaveProperty("token");
      expect(chain.values).toHaveBeenCalledWith(expect.objectContaining({ token: "glpat-secret" }));
      expect(Object.keys(chain.returning.mock.calls[0][0])).not.toContain("token");
    });

    it("returns 400 with the ZodError body shape when required fields are missing", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/connections",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "no token" }),
      });
      expect(res.statusCode).toBe(400);
      const json = res.json();
      expect(json).toMatchObject({ error: "invalid request" });
      expect(Array.isArray(json.issues)).toBe(true);
      expect(json.issues.length).toBeGreaterThan(0);
    });
  });

  describe("PATCH /connections/:id", () => {
    it("updates and stamps updatedAt, returning no token", async () => {
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([{ ...publicConn, name: "Renamed" }]);
      mockDb.update.mockReturnValue(chain);

      const res = await app.inject({
        method: "PATCH",
        url: `/connections/${ID}`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "Renamed" }),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).not.toHaveProperty("token");
      expect(chain.set).toHaveBeenCalledWith(expect.objectContaining({ name: "Renamed", updatedAt: expect.any(Date) }));
    });

    it("returns 404 when no connection matches", async () => {
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([]);
      mockDb.update.mockReturnValue(chain);

      const res = await app.inject({
        method: "PATCH",
        url: `/connections/${ID}`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "X" }),
      });
      expect(res.statusCode).toBe(404);
    });

    it("returns 400 on an invalid patch body", async () => {
      const res = await app.inject({
        method: "PATCH",
        url: `/connections/${ID}`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ baseUrl: "not-a-url" }),
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe("DELETE /connections/:id", () => {
    it("deletes and returns 204", async () => {
      const chain = { where: vi.fn(), returning: vi.fn() };
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([{ id: ID }]);
      mockDb.delete.mockReturnValue(chain);

      const res = await app.inject({ method: "DELETE", url: `/connections/${ID}` });
      expect(res.statusCode).toBe(204);
      expect(res.body).toBe("");
    });

    it("returns 404 when no connection matches", async () => {
      const chain = { where: vi.fn(), returning: vi.fn() };
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([]);
      mockDb.delete.mockReturnValue(chain);

      const res = await app.inject({ method: "DELETE", url: `/connections/${ID}` });
      expect(res.statusCode).toBe(404);
    });
  });

  describe("POST /connections/:id/test", () => {
    const rowWithToken = { ...publicConn, token: "glpat-secret" };

    function mockSelectReturns(rows: unknown[]) {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue(rows);
      mockDb.select.mockReturnValue(chain);
    }

    it("returns { ok: true } when the connector validates the credentials", async () => {
      mockSelectReturns([rowWithToken]);
      const testConnection = vi.fn().mockResolvedValue(undefined);
      getConnector.mockReturnValue({ testConnection });

      const res = await app.inject({ method: "POST", url: `/connections/${ID}/test` });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true });
      expect(testConnection).toHaveBeenCalledWith({ baseUrl: rowWithToken.baseUrl, token: "glpat-secret" });
    });

    it("forwards email from the DB row into the ConnectionContext", async () => {
      mockSelectReturns([{ ...rowWithToken, email: "user@example.com" }]);
      const testConnection = vi.fn().mockResolvedValue(undefined);
      getConnector.mockReturnValue({ testConnection });

      const res = await app.inject({ method: "POST", url: `/connections/${ID}/test` });

      expect(res.statusCode).toBe(200);
      expect(testConnection).toHaveBeenCalledWith({
        baseUrl: rowWithToken.baseUrl,
        token: "glpat-secret",
        email: "user@example.com",
      });
    });

    it("coerces a null email to undefined in the ConnectionContext", async () => {
      mockSelectReturns([{ ...rowWithToken, email: null }]);
      const testConnection = vi.fn().mockResolvedValue(undefined);
      getConnector.mockReturnValue({ testConnection });

      const res = await app.inject({ method: "POST", url: `/connections/${ID}/test` });

      expect(res.statusCode).toBe(200);
      const ctx = testConnection.mock.calls[0][0];
      expect(ctx).toEqual({ baseUrl: rowWithToken.baseUrl, token: "glpat-secret", email: undefined });
      expect(ctx.email).toBeUndefined();
      expect(ctx.email).not.toBeNull();
    });

    it("returns { ok: false, message } when the connector throws", async () => {
      mockSelectReturns([rowWithToken]);
      getConnector.mockReturnValue({
        testConnection: vi.fn().mockRejectedValue(new Error("GitLab request failed: 401")),
      });

      const res = await app.inject({ method: "POST", url: `/connections/${ID}/test` });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ ok: false, message: expect.stringContaining("401") });
    });

    it("stringifies a non-Error rejection in the message", async () => {
      mockSelectReturns([rowWithToken]);
      getConnector.mockReturnValue({ testConnection: vi.fn().mockRejectedValue("timeout") });

      const res = await app.inject({ method: "POST", url: `/connections/${ID}/test` });

      expect(res.json()).toEqual({ ok: false, message: "timeout" });
    });

    it("returns 404 when the connection does not exist", async () => {
      mockSelectReturns([]);
      const res = await app.inject({ method: "POST", url: `/connections/${ID}/test` });
      expect(res.statusCode).toBe(404);
    });
  });
});
