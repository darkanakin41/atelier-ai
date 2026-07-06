import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { workspaceRoutes } from "./workspaces.js";
import { zodErrorHandler } from "../lib/errorHandler.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("../db/client.js", () => ({ db: mockDb }));

const WS_ID = "00000000-0000-4000-8000-000000000001";

const sampleWorkspace = {
  id: WS_ID,
  name: "My Workspace",
  folder: "/home/user/project",
  agentId: "claude",
  remoteHost: null,
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};

describe("workspaceRoutes", () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify({ logger: false });
    app.setErrorHandler(zodErrorHandler);
    await app.register(workspaceRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe("GET /workspaces", () => {
    it("returns the list of workspaces ordered by createdAt", async () => {
      const data = [sampleWorkspace];
      const chain = { from: vi.fn(), orderBy: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.orderBy.mockResolvedValue(data);
      mockDb.select.mockReturnValue(chain);

      const res = await app.inject({ method: "GET", url: "/workspaces" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(data);
    });

    it("returns an empty array when there are no workspaces", async () => {
      const chain = { from: vi.fn(), orderBy: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.orderBy.mockResolvedValue([]);
      mockDb.select.mockReturnValue(chain);

      const res = await app.inject({ method: "GET", url: "/workspaces" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([]);
    });
  });

  describe("POST /workspaces", () => {
    it("creates a workspace and returns 201 with the created record", async () => {
      const body = { id: WS_ID, name: "New WS", folder: "/tmp", agentId: "claude", remoteHost: null };
      const created = { ...body, createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z" };
      const chain = { values: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.returning.mockResolvedValue([created]);
      mockDb.insert.mockReturnValue(chain);

      const res = await app.inject({
        method: "POST",
        url: "/workspaces",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify(body),
      });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ id: WS_ID, name: "New WS", folder: "/tmp" });
    });

    it("passes the parsed body to db.insert().values()", async () => {
      const WS_ID2 = "00000000-0000-4000-8000-000000000002";
      const body = { id: WS_ID2, name: "WS2", folder: "/home", agentId: "claude", remoteHost: "ssh.example.com" };
      const chain = { values: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.returning.mockResolvedValue([{ ...body, createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z" }]);
      mockDb.insert.mockReturnValue(chain);

      await app.inject({
        method: "POST",
        url: "/workspaces",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify(body),
      });

      expect(chain.values).toHaveBeenCalledWith(expect.objectContaining({ id: WS_ID2, remoteHost: "ssh.example.com" }));
    });

    it("returns 400 when the body is missing required fields", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/workspaces",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "No id or folder" }),
      });

      expect(res.statusCode).toBe(400);
    });
  });

  describe("PATCH /workspaces/:id", () => {
    it("updates the workspace and returns the updated record", async () => {
      const updated = { ...sampleWorkspace, name: "Renamed" };
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([updated]);
      mockDb.update.mockReturnValue(chain);

      const res = await app.inject({
        method: "PATCH",
        url: "/workspaces/ws-1",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "Renamed" }),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ name: "Renamed" });
    });

    it("returns 404 when no workspace matches the id", async () => {
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([]);
      mockDb.update.mockReturnValue(chain);

      const res = await app.inject({
        method: "PATCH",
        url: "/workspaces/nonexistent",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "X" }),
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "not found" });
    });

    it("includes updatedAt in the set() call", async () => {
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([{ ...sampleWorkspace, agentId: "local" }]);
      mockDb.update.mockReturnValue(chain);

      await app.inject({
        method: "PATCH",
        url: "/workspaces/ws-1",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ agentId: "local" }),
      });

      expect(chain.set).toHaveBeenCalledWith(expect.objectContaining({ agentId: "local", updatedAt: expect.any(Date) }));
    });
  });

  describe("DELETE /workspaces/:id", () => {
    it("deletes the workspace and returns 204 with empty body", async () => {
      const chain = { where: vi.fn(), returning: vi.fn() };
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([sampleWorkspace]);
      mockDb.delete.mockReturnValue(chain);

      const res = await app.inject({ method: "DELETE", url: "/workspaces/ws-1" });

      expect(res.statusCode).toBe(204);
      expect(res.body).toBe("");
    });

    it("returns 404 when no workspace matches the id", async () => {
      const chain = { where: vi.fn(), returning: vi.fn() };
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([]);
      mockDb.delete.mockReturnValue(chain);

      const res = await app.inject({ method: "DELETE", url: "/workspaces/nonexistent" });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "not found" });
    });
  });
});
