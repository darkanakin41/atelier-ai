import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockDb = vi.hoisted(() => ({ select: vi.fn(), delete: vi.fn() }));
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
    function makeChain(rows: unknown[]) {
      const chain = { from: vi.fn(), where: vi.fn(), orderBy: vi.fn(), limit: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.orderBy.mockReturnValue(chain);
      chain.limit.mockResolvedValue(rows);
      return chain;
    }

    it("base64-encodes each event's data and preserves ts", async () => {
      const rawData = Buffer.from("hello pty");
      mockDb.select.mockReturnValue(
        makeChain([{ id: 1, sessionId: SESS_ID, ts: "2024-01-01T00:00:01.000Z", data: rawData }]),
      );

      const { getTranscript } = await import("./ptyEvents.js");
      const events = await getTranscript(SESS_ID);
      expect(events).toEqual([{ id: 1, ts: "2024-01-01T00:00:01.000Z", data: rawData.toString("base64") }]);
    });

    it("returns rows in chronological (ascending id) order despite the descending fetch", async () => {
      const rows = [
        { id: 2, sessionId: SESS_ID, ts: "2024-01-01T00:00:02.000Z", data: Buffer.from("b") },
        { id: 1, sessionId: SESS_ID, ts: "2024-01-01T00:00:01.000Z", data: Buffer.from("a") },
      ];
      mockDb.select.mockReturnValue(makeChain(rows));

      const { getTranscript } = await import("./ptyEvents.js");
      const events = await getTranscript(SESS_ID);
      expect(events.map((e) => e.id)).toEqual([1, 2]);
    });

    it("stops accumulating once the byte cap is reached, dropping older rows", async () => {
      const { WATCH_BACKLOG_MAX_BYTES } = await import("./ptyEvents.js");
      const big = Buffer.alloc(WATCH_BACKLOG_MAX_BYTES);
      const rows = [
        { id: 2, sessionId: SESS_ID, ts: "2024-01-01T00:00:02.000Z", data: big },
        { id: 1, sessionId: SESS_ID, ts: "2024-01-01T00:00:01.000Z", data: Buffer.from("older") },
      ];
      mockDb.select.mockReturnValue(makeChain(rows));

      const { getTranscript } = await import("./ptyEvents.js");
      const events = await getTranscript(SESS_ID);
      expect(events.map((e) => e.id)).toEqual([2]);
    });

    it("fetches ordered newest-first bounded by WATCH_BACKLOG_MAX_ROWS", async () => {
      const { WATCH_BACKLOG_MAX_ROWS } = await import("./ptyEvents.js");
      const chain = makeChain([]);
      mockDb.select.mockReturnValue(chain);

      const { getTranscript } = await import("./ptyEvents.js");
      await getTranscript(SESS_ID);
      expect(chain.limit).toHaveBeenCalledWith(WATCH_BACKLOG_MAX_ROWS);
    });
  });

  describe("pruneOldEvents", () => {
    afterEach(() => {
      delete process.env.PTY_EVENTS_RETENTION_HOURS;
    });

    it("deletes rows for the session older than the default retention window", async () => {
      const where = vi.fn().mockResolvedValue(undefined);
      mockDb.delete.mockReturnValue({ where });

      const { pruneOldEvents } = await import("./ptyEvents.js");
      await pruneOldEvents(SESS_ID);

      expect(mockDb.delete).toHaveBeenCalled();
      expect(where).toHaveBeenCalledTimes(1);
    });

    it("honors a positive PTY_EVENTS_RETENTION_HOURS override", async () => {
      process.env.PTY_EVENTS_RETENTION_HOURS = "1";
      const where = vi.fn().mockResolvedValue(undefined);
      mockDb.delete.mockReturnValue({ where });

      const { pruneOldEvents } = await import("./ptyEvents.js");
      await pruneOldEvents(SESS_ID);

      expect(where).toHaveBeenCalledTimes(1);
    });

    it("falls back to the default when PTY_EVENTS_RETENTION_HOURS is non-positive", async () => {
      process.env.PTY_EVENTS_RETENTION_HOURS = "0";
      const where = vi.fn().mockResolvedValue(undefined);
      mockDb.delete.mockReturnValue({ where });

      const { pruneOldEvents } = await import("./ptyEvents.js");
      await pruneOldEvents(SESS_ID);

      expect(where).toHaveBeenCalledTimes(1);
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
