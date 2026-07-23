import { describe, it, expect, vi, beforeEach } from "vitest";

const mockDb = vi.hoisted(() => ({ select: vi.fn() }));
vi.mock("./client.js", () => ({ db: mockDb }));

describe("db/statusEvents", () => {
  beforeEach(() => vi.clearAllMocks());

  describe("getStatusEventById", () => {
    it("returns undefined when no event matches", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(chain);

      const { getStatusEventById } = await import("./statusEvents.js");
      expect(await getStatusEventById(999)).toBeUndefined();
    });

    it("returns the matched event's ts/event/toolName/toolTarget", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([
        { id: 5, sessionId: "sess-1", ts: "2024-01-01T00:00:02.000Z", event: "tool", toolName: "Edit", toolTarget: "foo.rs" },
      ]);
      mockDb.select.mockReturnValue(chain);

      const { getStatusEventById } = await import("./statusEvents.js");
      expect(await getStatusEventById(5)).toEqual({
        ts: "2024-01-01T00:00:02.000Z",
        event: "tool",
        toolName: "Edit",
        toolTarget: "foo.rs",
      });
    });

    it("passes through null toolName/toolTarget", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([
        { id: 6, sessionId: "sess-1", ts: "2024-01-01T00:00:03.000Z", event: "blocked", toolName: null, toolTarget: null },
      ]);
      mockDb.select.mockReturnValue(chain);

      const { getStatusEventById } = await import("./statusEvents.js");
      expect(await getStatusEventById(6)).toEqual({
        ts: "2024-01-01T00:00:03.000Z",
        event: "blocked",
        toolName: null,
        toolTarget: null,
      });
    });
  });
});
