import { describe, it, expect, vi, beforeEach } from "vitest";
import { flattenSqlQueryChunks } from "../testUtils/sql.js";

const mockDb = vi.hoisted(() => ({ update: vi.fn(), execute: vi.fn() }));
vi.mock("./client.js", () => ({ db: mockDb }));

const SESS_ID = "00000000-0000-4000-8000-000000000011";
const WS_ID = "00000000-0000-4000-8000-000000000001";

describe("db/sessionSearch", () => {
  beforeEach(() => vi.clearAllMocks());

  describe("appendSearchText", () => {
    it("updates the session's search_text via db.update", async () => {
      const chain = { set: vi.fn(), where: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockResolvedValue(undefined);
      mockDb.update.mockReturnValue(chain);

      const { appendSearchText } = await import("./sessionSearch.js");
      await appendSearchText(SESS_ID, "hello world");

      expect(mockDb.update).toHaveBeenCalled();
      expect(chain.set).toHaveBeenCalledTimes(1);
      expect(chain.where).toHaveBeenCalledTimes(1);
    });

    it("does not touch the db when text is empty", async () => {
      const { appendSearchText } = await import("./sessionSearch.js");
      await appendSearchText(SESS_ID, "");

      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it("bounds search_text to a trailing window via right(...) so it can't grow unboundedly", async () => {
      const chain = { set: vi.fn(), where: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockResolvedValue(undefined);
      mockDb.update.mockReturnValue(chain);

      const { appendSearchText } = await import("./sessionSearch.js");
      await appendSearchText(SESS_ID, "hello world");

      const { searchText } = chain.set.mock.calls[0][0] as { searchText: { queryChunks: unknown[] } };
      const flattened = flattenSqlQueryChunks(searchText);
      expect(flattened.text).toContain("right(");
      expect(flattened.params).toContain("hello world");
      expect(flattened.params).toContain(200_000);
    });
  });

  describe("searchSessions", () => {
    it("returns rows from db.execute mapped as sessionId/workspaceId/snippet", async () => {
      mockDb.execute.mockResolvedValue({
        rows: [{ sessionId: SESS_ID, workspaceId: WS_ID, snippet: "...matched text..." }],
      });

      const { searchSessions } = await import("./sessionSearch.js");
      const results = await searchSessions("hello");

      expect(results).toEqual([{ sessionId: SESS_ID, workspaceId: WS_ID, snippet: "...matched text..." }]);
      expect(mockDb.execute).toHaveBeenCalledTimes(1);
    });

    it("returns an empty array when no rows match", async () => {
      mockDb.execute.mockResolvedValue({ rows: [] });

      const { searchSessions } = await import("./sessionSearch.js");
      expect(await searchSessions("nomatch")).toEqual([]);
    });

    it("computes plainto_tsquery once via a CTE and binds the query as a parameter", async () => {
      mockDb.execute.mockResolvedValue({ rows: [] });

      const { searchSessions } = await import("./sessionSearch.js");
      await searchSessions("hello");

      const sqlArg = mockDb.execute.mock.calls[0][0] as { queryChunks: unknown[] };
      const flattened = flattenSqlQueryChunks(sqlArg);
      expect(flattened.text.match(/plainto_tsquery/g)).toHaveLength(1);
      expect(flattened.params).toContain("hello");
    });
  });
});
