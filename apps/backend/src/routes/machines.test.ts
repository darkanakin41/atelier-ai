import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { machineRoutes } from "./machines.js";
import { zodErrorHandler } from "../lib/errorHandler.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
}));
vi.mock("../db/client.js", () => ({ db: mockDb }));

const mockIsMachineOnline = vi.hoisted(() => vi.fn());
vi.mock("../ws/machine-control.js", () => ({ isMachineOnline: mockIsMachineOnline }));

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
    it("lists machines with online computed from the control-socket registry", async () => {
      const chain = { from: vi.fn() };
      chain.from.mockResolvedValue([
        { id: ID, name: "Work laptop", hostname: "darka-laptop", pairedAt: new Date() },
        { id: "2", name: "Homelab", hostname: "homelab", pairedAt: new Date() },
      ]);
      mockDb.select.mockReturnValue(chain);
      mockIsMachineOnline.mockImplementation((id: string) => id === ID);

      const res = await app.inject({ method: "GET", url: "/machines" });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body[0].online).toBe(true);
      expect(body[1].online).toBe(false);
      expect(mockIsMachineOnline).toHaveBeenCalledWith(ID);
      expect(mockIsMachineOnline).toHaveBeenCalledWith("2");
    });
  });

  describe("POST /machines", () => {
    it("pairs a machine without writing lastSeenAt, online reflecting the socket registry", async () => {
      const chain = { values: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.returning.mockResolvedValue([
        { id: ID, name: "Work laptop", hostname: "darka-laptop", pairedAt: new Date() },
      ]);
      mockDb.insert.mockReturnValue(chain);
      mockIsMachineOnline.mockReturnValue(false);

      const res = await app.inject({
        method: "POST",
        url: "/machines",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "Work laptop", hostname: "darka-laptop" }),
      });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ id: ID, online: false });
      expect(chain.values).toHaveBeenCalledWith({ name: "Work laptop", hostname: "darka-laptop" });
    });

    it("reflects online: true when the control socket is already registered", async () => {
      const chain = { values: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.returning.mockResolvedValue([
        { id: ID, name: "Work laptop", hostname: "darka-laptop", pairedAt: new Date() },
      ]);
      mockDb.insert.mockReturnValue(chain);
      mockIsMachineOnline.mockReturnValue(true);

      const res = await app.inject({
        method: "POST",
        url: "/machines",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "Work laptop", hostname: "darka-laptop" }),
      });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ id: ID, online: true });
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
        { id: ID, name: "Work laptop", hostname: "darka-laptop", pairedAt: new Date() },
      ]);
      mockDb.insert.mockReturnValue(chain);
      mockIsMachineOnline.mockReturnValue(false);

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
});
