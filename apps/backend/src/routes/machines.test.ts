import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { machineRoutes } from "./machines.js";
import { zodErrorHandler } from "../lib/errorHandler.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
}));

vi.mock("../db/client.js", () => ({ db: mockDb }));

const ID = "11111111-1111-4111-8111-111111111111";

describe("machineRoutes", () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify({ logger: false });
    app.setErrorHandler(zodErrorHandler);
    await app.register(machineRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe("GET /machines", () => {
    it("lists machines with a computed online field", async () => {
      const chain = { from: vi.fn() };
      chain.from.mockResolvedValue([
        { id: ID, name: "Work laptop", hostname: "darka-laptop", pairedAt: new Date(), lastSeenAt: new Date() },
        { id: "2", name: "Homelab", hostname: "homelab", pairedAt: new Date(), lastSeenAt: null },
      ]);
      mockDb.select.mockReturnValue(chain);

      const res = await app.inject({ method: "GET", url: "/machines" });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body[0].online).toBe(true);
      expect(body[1].online).toBe(false);
    });
  });

  describe("POST /machines", () => {
    it("pairs a machine, returning it as online", async () => {
      const chain = { values: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.returning.mockResolvedValue([
        { id: ID, name: "Work laptop", hostname: "darka-laptop", pairedAt: new Date(), lastSeenAt: new Date() },
      ]);
      mockDb.insert.mockReturnValue(chain);

      const res = await app.inject({
        method: "POST",
        url: "/machines",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "Work laptop", hostname: "darka-laptop" }),
      });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ id: ID, online: true });
      expect(chain.values).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Work laptop", hostname: "darka-laptop", lastSeenAt: expect.any(Date) }),
      );
    });

    it("returns 400 with the ZodError body shape when hostname is missing", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/machines",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "Work laptop" }),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: "invalid request" });
    });

    it("strips a client-supplied id (server mints it)", async () => {
      const chain = { values: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.returning.mockResolvedValue([
        { id: ID, name: "Work laptop", hostname: "darka-laptop", pairedAt: new Date(), lastSeenAt: new Date() },
      ]);
      mockDb.insert.mockReturnValue(chain);

      await app.inject({
        method: "POST",
        url: "/machines",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ id: "attacker-chosen", name: "Work laptop", hostname: "darka-laptop" }),
      });

      expect(chain.values).toHaveBeenCalledWith(
        expect.not.objectContaining({ id: "attacker-chosen" }),
      );
    });
  });

  describe("PATCH /machines/:id/heartbeat", () => {
    it("updates lastSeenAt and returns 204", async () => {
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([{ id: ID, lastSeenAt: new Date() }]);
      mockDb.update.mockReturnValue(chain);

      const res = await app.inject({ method: "PATCH", url: `/machines/${ID}/heartbeat` });

      expect(res.statusCode).toBe(204);
      expect(res.body).toBe("");
    });

    it("returns 404 when no machine matches", async () => {
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([]);
      mockDb.update.mockReturnValue(chain);

      const res = await app.inject({ method: "PATCH", url: `/machines/${ID}/heartbeat` });
      expect(res.statusCode).toBe(404);
    });
  });
});
