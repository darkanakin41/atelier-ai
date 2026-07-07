import { describe, it, expect, vi, beforeEach } from "vitest";

const mockDb = vi.hoisted(() => ({ select: vi.fn() }));
vi.mock("./client.js", () => ({ db: mockDb }));

const SESS_ID = "00000000-0000-4000-8000-000000000011";

describe("db/ptyEvents", () => {
  beforeEach(() => vi.clearAllMocks());

  describe("sessionExists", () => {
    it("returns true when a session row is found", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([{ id: SESS_ID }]);
      mockDb.select.mockReturnValue(chain);

      const { sessionExists } = await import("./ptyEvents.js");
      expect(await sessionExists(SESS_ID)).toBe(true);
    });

    it("returns false when no session row is found", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(chain);

      const { sessionExists } = await import("./ptyEvents.js");
      expect(await sessionExists(SESS_ID)).toBe(false);
    });
  });

  describe("getTranscript", () => {
    it("base64-encodes each event's data and preserves ts", async () => {
      const rawData = Buffer.from("hello pty");
      const chain = { from: vi.fn(), where: vi.fn(), orderBy: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.orderBy.mockResolvedValue([{ id: 1, sessionId: SESS_ID, ts: "2024-01-01T00:00:01.000Z", data: rawData }]);
      mockDb.select.mockReturnValue(chain);

      const { getTranscript } = await import("./ptyEvents.js");
      const events = await getTranscript(SESS_ID);
      expect(events).toEqual([{ id: 1, ts: "2024-01-01T00:00:01.000Z", data: rawData.toString("base64") }]);
    });
  });

  describe("getEventById", () => {
    it("returns undefined when no event matches", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(chain);

      const { getEventById } = await import("./ptyEvents.js");
      expect(await getEventById(999)).toBeUndefined();
    });

    it("base64-encodes the matched event's data", async () => {
      const rawData = Buffer.from("chunk");
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([{ id: 5, sessionId: SESS_ID, ts: "2024-01-01T00:00:02.000Z", data: rawData }]);
      mockDb.select.mockReturnValue(chain);

      const { getEventById } = await import("./ptyEvents.js");
      expect(await getEventById(5)).toEqual({ ts: "2024-01-01T00:00:02.000Z", data: rawData.toString("base64") });
    });
  });
});
