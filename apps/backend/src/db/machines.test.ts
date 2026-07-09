import { describe, it, expect, vi, beforeEach } from "vitest";

const mockDb = vi.hoisted(() => ({ update: vi.fn(), select: vi.fn() }));
vi.mock("./client.js", () => ({ db: mockDb }));

const MACHINE_ID = "00000000-0000-4000-8000-000000000021";

describe("db/machines", () => {
  beforeEach(() => vi.clearAllMocks());

  describe("isRecentlySeen", () => {
    it("returns false for a null lastSeenAt", async () => {
      const { isRecentlySeen } = await import("./machines.js");
      expect(isRecentlySeen(null)).toBe(false);
    });

    it("returns true for a timestamp within the last 60s", async () => {
      const { isRecentlySeen } = await import("./machines.js");
      expect(isRecentlySeen(new Date(Date.now() - 1_000))).toBe(true);
    });

    it("returns false for a timestamp older than 60s", async () => {
      const { isRecentlySeen } = await import("./machines.js");
      expect(isRecentlySeen(new Date(Date.now() - 61_000))).toBe(false);
    });
  });

  describe("machineExists", () => {
    it("returns true when a machine row is found", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([{ id: MACHINE_ID }]);
      mockDb.select.mockReturnValue(chain);

      const { machineExists } = await import("./machines.js");
      expect(await machineExists(MACHINE_ID)).toBe(true);
    });

    it("returns false when no machine row is found", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(chain);

      const { machineExists } = await import("./machines.js");
      expect(await machineExists(MACHINE_ID)).toBe(false);
    });
  });

  describe("touchLastSeen", () => {
    it("sets lastSeenAt to now and returns the updated row", async () => {
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([{ id: MACHINE_ID, lastSeenAt: new Date() }]);
      mockDb.update.mockReturnValue(chain);

      const { touchLastSeen } = await import("./machines.js");
      const result = await touchLastSeen(MACHINE_ID);

      expect(result).toEqual(expect.objectContaining({ id: MACHINE_ID }));
      expect(chain.set).toHaveBeenCalledWith({ lastSeenAt: expect.any(Date) });
    });

    it("returns undefined when no machine matches", async () => {
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([]);
      mockDb.update.mockReturnValue(chain);

      const { touchLastSeen } = await import("./machines.js");
      expect(await touchLastSeen(MACHINE_ID)).toBeUndefined();
    });
  });
});
