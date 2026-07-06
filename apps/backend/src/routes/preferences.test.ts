import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { preferenceRoutes } from "./preferences.js";
import { zodErrorHandler } from "../lib/errorHandler.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
}));

vi.mock("../db/client.js", () => ({ db: mockDb }));

describe("preferenceRoutes", () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify({ logger: false });
    app.setErrorHandler(zodErrorHandler);
    await app.register(preferenceRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe("GET /preferences", () => {
    it("returns all preferences as a key→value object", async () => {
      const rows = [
        { key: "ui.theme", value: '"dark"', updatedAt: "2024-01-01T00:00:00.000Z" },
        { key: "workspace.default_agent", value: '"claude"', updatedAt: "2024-01-01T00:00:00.000Z" },
      ];
      const chain = { from: vi.fn() };
      chain.from.mockResolvedValue(rows);
      mockDb.select.mockReturnValue(chain);

      const res = await app.inject({ method: "GET", url: "/preferences" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ "ui.theme": "dark", "workspace.default_agent": "claude" });
    });

    it("returns an empty object when there are no preferences", async () => {
      const chain = { from: vi.fn() };
      chain.from.mockResolvedValue([]);
      mockDb.select.mockReturnValue(chain);

      const res = await app.inject({ method: "GET", url: "/preferences" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({});
    });

    it("JSON.parses each row value before returning", async () => {
      const rows = [{ key: "ui.sidebar_width", value: "320", updatedAt: "2024-01-01T00:00:00.000Z" }];
      const chain = { from: vi.fn() };
      chain.from.mockResolvedValue(rows);
      mockDb.select.mockReturnValue(chain);

      const res = await app.inject({ method: "GET", url: "/preferences" });

      expect(res.json()).toEqual({ "ui.sidebar_width": 320 });
    });

    it("skips a row with a non-JSON value instead of failing the whole endpoint", async () => {
      const rows = [
        { key: "ui.theme", value: "undefined", updatedAt: "2024-01-01T00:00:00.000Z" },
        { key: "ui.sidebar_width", value: "320", updatedAt: "2024-01-01T00:00:00.000Z" },
      ];
      const chain = { from: vi.fn() };
      chain.from.mockResolvedValue(rows);
      mockDb.select.mockReturnValue(chain);

      const res = await app.inject({ method: "GET", url: "/preferences" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ "ui.sidebar_width": 320 });
    });
  });

  describe("PUT /preferences/:key", () => {
    it("upserts the preference and returns the record", async () => {
      const upserted = { key: "ui.theme", value: '"light"', updatedAt: "2024-01-01T00:00:00.000Z" };
      const chain = { values: vi.fn(), onConflictDoUpdate: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.onConflictDoUpdate.mockReturnValue(chain);
      chain.returning.mockResolvedValue([upserted]);
      mockDb.insert.mockReturnValue(chain);

      const res = await app.inject({
        method: "PUT",
        url: "/preferences/ui.theme",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ value: "light" }),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ key: "ui.theme" });
    });

    it("JSON.stringifies the value before storing", async () => {
      const chain = { values: vi.fn(), onConflictDoUpdate: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.onConflictDoUpdate.mockReturnValue(chain);
      chain.returning.mockResolvedValue([{ key: "ui.theme", value: '"dark"', updatedAt: "2024-01-01T00:00:00.000Z" }]);
      mockDb.insert.mockReturnValue(chain);

      await app.inject({
        method: "PUT",
        url: "/preferences/ui.theme",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ value: "dark" }),
      });

      expect(chain.values).toHaveBeenCalledWith(
        expect.objectContaining({ key: "ui.theme", value: '"dark"' }),
      );
    });

    it("uses onConflictDoUpdate to upsert on key conflict", async () => {
      const chain = { values: vi.fn(), onConflictDoUpdate: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.onConflictDoUpdate.mockReturnValue(chain);
      chain.returning.mockResolvedValue([{ key: "workspace.default_agent", value: '"local"', updatedAt: "2024-01-01T00:00:00.000Z" }]);
      mockDb.insert.mockReturnValue(chain);

      await app.inject({
        method: "PUT",
        url: "/preferences/workspace.default_agent",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ value: "local" }),
      });

      expect(chain.onConflictDoUpdate).toHaveBeenCalledOnce();
    });

    it("returns 400 and does not store when the body is missing value", async () => {
      const chain = { values: vi.fn(), onConflictDoUpdate: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.onConflictDoUpdate.mockReturnValue(chain);
      chain.returning.mockResolvedValue([]);
      mockDb.insert.mockReturnValue(chain);

      const res = await app.inject({
        method: "PUT",
        url: "/preferences/ui.theme",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({}),
      });

      expect(res.statusCode).toBe(400);
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it("returns 400 and does not store when value is null", async () => {
      const chain = { values: vi.fn(), onConflictDoUpdate: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.onConflictDoUpdate.mockReturnValue(chain);
      chain.returning.mockResolvedValue([]);
      mockDb.insert.mockReturnValue(chain);

      const res = await app.inject({
        method: "PUT",
        url: "/preferences/ui.theme",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ value: null }),
      });

      expect(res.statusCode).toBe(400);
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it("returns 400 for an unrecognised preference key", async () => {
      const res = await app.inject({
        method: "PUT",
        url: "/preferences/unknown.key",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ value: "x" }),
      });

      expect(res.statusCode).toBe(400);
    });
  });
});
