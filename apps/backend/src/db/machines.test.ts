import { describe, it, expect, vi, beforeEach } from "vitest";

const mockDb = vi.hoisted(() => ({ select: vi.fn() }));
vi.mock("./client.js", () => ({ db: mockDb }));

const MACHINE_ID = "00000000-0000-4000-8000-000000000021";

describe("db/machines", () => {
  beforeEach(() => vi.clearAllMocks());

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
});
