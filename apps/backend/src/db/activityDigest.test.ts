import { describe, it, expect, vi, beforeEach } from "vitest";
import { flattenSqlQueryChunks } from "../testUtils/sql.js";

const mockDb = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("./client.js", () => ({ db: mockDb }));

const SESS_ID = "00000000-0000-4000-8000-000000000011";
const WS_ID = "00000000-0000-4000-8000-000000000001";

const RAW_ROW = {
  sessionId: SESS_ID,
  workspaceId: WS_ID,
  workspaceName: "atelier-ai",
  machineId: null,
  machineName: null,
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: null,
  exitCode: null,
  lastEventAt: null,
};

describe("db/activityDigest", () => {
  beforeEach(() => vi.clearAllMocks());

  describe("categorizeDigestRow", () => {
    it("categorizes a still-open session as awaitingInput regardless of exitCode", async () => {
      const { categorizeDigestRow } = await import("./activityDigest.js");
      expect(categorizeDigestRow({ exitedAt: null, exitCode: null })).toBe("awaitingInput");
    });

    it("categorizes an exited session with exitCode 0 as finished", async () => {
      const { categorizeDigestRow } = await import("./activityDigest.js");
      expect(categorizeDigestRow({ exitedAt: "2024-01-01T01:00:00.000Z", exitCode: 0 })).toBe("finished");
    });

    it("categorizes an exited session with a null exitCode as finished", async () => {
      const { categorizeDigestRow } = await import("./activityDigest.js");
      expect(categorizeDigestRow({ exitedAt: "2024-01-01T01:00:00.000Z", exitCode: null })).toBe("finished");
    });

    it("categorizes an exited session with a non-zero exitCode as errored", async () => {
      const { categorizeDigestRow } = await import("./activityDigest.js");
      expect(categorizeDigestRow({ exitedAt: "2024-01-01T01:00:00.000Z", exitCode: 1 })).toBe("errored");
    });

    it("categorizes a negative exitCode as errored", async () => {
      const { categorizeDigestRow } = await import("./activityDigest.js");
      expect(categorizeDigestRow({ exitedAt: "2024-01-01T01:00:00.000Z", exitCode: -1 })).toBe("errored");
    });
  });

  describe("getActivityDigest", () => {
    it("maps a finished row (exited, exitCode 0) to category finished", async () => {
      mockDb.execute.mockResolvedValue({
        rows: [{ ...RAW_ROW, exitedAt: "2024-01-01T01:00:00.000Z", exitCode: 0 }],
      });

      const { getActivityDigest } = await import("./activityDigest.js");
      const results = await getActivityDigest(new Date("2024-01-01T00:00:00.000Z"));

      expect(results).toEqual([
        { ...RAW_ROW, exitedAt: "2024-01-01T01:00:00.000Z", exitCode: 0, category: "finished" },
      ]);
    });

    it("maps an exited row with a non-zero exitCode to category errored", async () => {
      mockDb.execute.mockResolvedValue({
        rows: [{ ...RAW_ROW, exitedAt: "2024-01-01T01:00:00.000Z", exitCode: 1 }],
      });

      const { getActivityDigest } = await import("./activityDigest.js");
      const results = await getActivityDigest(new Date("2024-01-01T00:00:00.000Z"));

      expect(results[0].category).toBe("errored");
    });

    it("maps a still-open row to category awaitingInput", async () => {
      mockDb.execute.mockResolvedValue({
        rows: [{ ...RAW_ROW, exitedAt: null, exitCode: null, lastEventAt: "2024-01-01T00:10:00.000Z" }],
      });

      const { getActivityDigest } = await import("./activityDigest.js");
      const results = await getActivityDigest(new Date("2024-01-01T00:00:00.000Z"));

      expect(results[0].category).toBe("awaitingInput");
    });

    it("returns an empty array when nothing matches", async () => {
      mockDb.execute.mockResolvedValue({ rows: [] });

      const { getActivityDigest } = await import("./activityDigest.js");
      expect(await getActivityDigest(new Date())).toEqual([]);
    });

    it("binds the since timestamp and an idle cutoff as query parameters", async () => {
      mockDb.execute.mockResolvedValue({ rows: [] });
      const since = new Date("2024-01-01T00:00:00.000Z");

      const { getActivityDigest } = await import("./activityDigest.js");
      await getActivityDigest(since);

      const sqlArg = mockDb.execute.mock.calls[0][0] as { queryChunks: unknown[] };
      const flattened = flattenSqlQueryChunks(sqlArg);
      expect(flattened.params).toContainEqual(since);
      expect(flattened.params.some((p) => p instanceof Date && p.getTime() !== since.getTime())).toBe(true);
    });

    it("gates the still-open/idle branch on since (not idleCutoff), so an already-idle session doesn't resurface every call", async () => {
      mockDb.execute.mockResolvedValue({ rows: [] });
      const since = new Date("2024-01-01T00:00:00.000Z");

      const { getActivityDigest } = await import("./activityDigest.js");
      await getActivityDigest(since);

      // Positional check, not a text substring match: find the static-text chunk
      // ending in "le.last_ts >" and assert the parameter bound immediately after
      // it is `since` itself — not idleCutoff or some other Date — so this test
      // would fail if the wrong bound got wired into that comparison.
      const sqlArg = mockDb.execute.mock.calls[0][0] as { queryChunks: unknown[] };
      const idx = sqlArg.queryChunks.findIndex((chunk) => {
        const value = (chunk as { value?: unknown[] }).value;
        return Array.isArray(value) && value.join("").trimEnd().endsWith("le.last_ts >");
      });
      expect(idx).toBeGreaterThan(-1);
      const boundParam = sqlArg.queryChunks[idx + 1];
      expect(boundParam).toBeInstanceOf(Date);
      expect((boundParam as Date).getTime()).toBe(since.getTime());
    });

    it("joins workspaces and machines for their display names", async () => {
      mockDb.execute.mockResolvedValue({ rows: [] });

      const { getActivityDigest } = await import("./activityDigest.js");
      await getActivityDigest(new Date());

      const sqlArg = mockDb.execute.mock.calls[0][0] as { queryChunks: unknown[] };
      const flattened = flattenSqlQueryChunks(sqlArg);
      expect(flattened.text).toContain("JOIN workspaces w");
      expect(flattened.text).toContain("LEFT JOIN machines m");
    });
  });
});
