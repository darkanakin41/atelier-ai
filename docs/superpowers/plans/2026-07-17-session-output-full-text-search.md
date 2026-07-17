# Full-text search across session output Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the Command Palette search terminal output across all currently-open sessions, backed by a new full-text index over `pty_events` in the backend Postgres database.

**Architecture:** PTY bytes are already streamed to `apps/backend/src/ws/pty-ingest.ts` and inserted into `pty_events`. This plan adds a parallel, batched pipeline that strips ANSI codes from each frame and appends the cleaned text to a new `sessions.search_text` column, backed by a generated `tsvector` + GIN index. A new `GET /sessions/search?q=` route queries that index. The desktop Command Palette calls it (only when the backend is online), filters matches down to sessions with a currently-open pane, and lets the user jump straight to one.

**Tech Stack:** Fastify + Drizzle ORM + Postgres (backend), React + Zustand (desktop), Zod schemas shared via `@atelier/shared`, Vitest + Testing Library.

## Global Constraints

- No search over local scrollback files — backend `pty_events` only (per the approved design).
- No historical/closed-session transcript viewing — only sessions with a currently-open pane are shown as results.
- Backend-offline desktop users see the category disabled with a hint, never a broken/erroring search.
- `search_text`/`search_vector` are appended to in batches (timer or size threshold), never per individual PTY frame.
- Snippets render as plain text in React (no `dangerouslySetInnerHTML`) — `ts_headline` is configured with empty `StartSel`/`StopSel` so no markup needs escaping.

---

### Task 1: ANSI-stripping utility

**Files:**
- Create: `apps/backend/src/lib/stripAnsi.ts`
- Test: `apps/backend/src/lib/stripAnsi.test.ts`

**Interfaces:**
- Produces: `stripAnsi(input: string): string` — used by Task 5 (pty-ingest wiring).

- [ ] **Step 1: Write the failing test**

```ts
// apps/backend/src/lib/stripAnsi.test.ts
import { describe, it, expect } from "vitest";
import { stripAnsi } from "./stripAnsi.js";

describe("stripAnsi", () => {
  it("removes SGR color codes", () => {
    expect(stripAnsi("\x1b[32mhello\x1b[0m")).toBe("hello");
  });

  it("removes cursor-movement CSI sequences", () => {
    expect(stripAnsi("\x1b[2Jclear\x1b[H")).toBe("clear");
  });

  it("removes OSC sequences terminated by BEL", () => {
    expect(stripAnsi("\x1b]0;window title\x07visible text")).toBe("visible text");
  });

  it("leaves plain text untouched", () => {
    expect(stripAnsi("no escapes here")).toBe("no escapes here");
  });

  it("returns an empty string for empty input", () => {
    expect(stripAnsi("")).toBe("");
  });

  it("preserves unicode content around stripped codes", () => {
    expect(stripAnsi("\x1b[1m日本語\x1b[0m")).toBe("日本語");
  });

  it("removes private-mode CSI sequences (cursor hide/show)", () => {
    expect(stripAnsi("\x1b[?25lhello\x1b[?25h")).toBe("hello");
  });

  it("removes bracketed-paste-mode toggle sequences", () => {
    expect(stripAnsi("\x1b[?2004hprompt\x1b[?2004l")).toBe("prompt");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test -- stripAnsi`
Expected: FAIL with "Cannot find module './stripAnsi.js'" (or similar resolution error)

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/backend/src/lib/stripAnsi.ts
// Matches CSI (`\x1b[...`) and OSC (`\x1b]...` terminated by BEL or ST) escape
// sequences. A code split across two PTY frames (rare) may leave a stray
// escape byte in search_text — acceptable for a search index, not worth the
// complexity of cross-frame state to close entirely.
const ANSI_PATTERN = /\x1b(?:\[[0-9;?<=>]*[A-Za-z]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;

export function stripAnsi(input: string): string {
  return input.replace(ANSI_PATTERN, "");
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test -- stripAnsi`
Expected: PASS (8 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/backend/src/lib/stripAnsi.ts apps/backend/src/lib/stripAnsi.test.ts
git commit -m "feat(backend): add ANSI-stripping utility for session-output search"
```

---

### Task 2: Batched search-text buffer

**Files:**
- Create: `apps/backend/src/ws/searchTextBuffer.ts`
- Test: `apps/backend/src/ws/searchTextBuffer.test.ts`

**Interfaces:**
- Produces: `createSearchTextBuffer(flushFn: (text: string) => Promise<void>, opts?: { flushIntervalMs?: number; flushThresholdBytes?: number }): { append(text: string): void; flush(): Promise<void> }` — used by Task 5 (pty-ingest wiring), one instance per WebSocket connection.

- [ ] **Step 1: Write the failing test**

```ts
// apps/backend/src/ws/searchTextBuffer.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createSearchTextBuffer } from "./searchTextBuffer.js";

// Drains the microtask queue several times over — used instead of a fixed
// await-count so these tests aren't fragile to exactly how many .then()/.catch()
// hops the implementation happens to chain internally.
async function flushMicrotasks(times = 10): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

describe("createSearchTextBuffer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not call flushFn before the interval elapses", () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 1000, flushThresholdBytes: 100 });

    buf.append("hello");

    expect(flushFn).not.toHaveBeenCalled();
  });

  it("calls flushFn with the accumulated text once the interval elapses", async () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 1000, flushThresholdBytes: 100 });

    buf.append("hello ");
    buf.append("world");
    await vi.advanceTimersByTimeAsync(1000);

    expect(flushFn).toHaveBeenCalledTimes(1);
    expect(flushFn).toHaveBeenCalledWith("hello world");
  });

  it("flushes immediately once the size threshold is crossed, without waiting for the timer", async () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 60_000, flushThresholdBytes: 5 });

    buf.append("abcdef");
    await vi.advanceTimersByTimeAsync(0);

    expect(flushFn).toHaveBeenCalledTimes(1);
    expect(flushFn).toHaveBeenCalledWith("abcdef");
  });

  it("starts a fresh buffer after a flush", async () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 1000, flushThresholdBytes: 100 });

    buf.append("first");
    await vi.advanceTimersByTimeAsync(1000);
    buf.append("second");
    await vi.advanceTimersByTimeAsync(1000);

    expect(flushFn).toHaveBeenCalledTimes(2);
    expect(flushFn).toHaveBeenNthCalledWith(1, "first");
    expect(flushFn).toHaveBeenNthCalledWith(2, "second");
  });

  it("manual flush() sends the buffered text immediately and clears the pending timer", async () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 1000, flushThresholdBytes: 100 });

    buf.append("pending");
    await buf.flush();

    expect(flushFn).toHaveBeenCalledTimes(1);
    expect(flushFn).toHaveBeenCalledWith("pending");

    // The interval timer that was scheduled by append() must not fire a second flush.
    await vi.advanceTimersByTimeAsync(1000);
    expect(flushFn).toHaveBeenCalledTimes(1);
  });

  it("manual flush() with an empty buffer does not call flushFn", async () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 1000, flushThresholdBytes: 100 });

    await buf.flush();

    expect(flushFn).not.toHaveBeenCalled();
  });

  it("append() with an empty string is a no-op", async () => {
    const flushFn = vi.fn().mockResolvedValue(undefined);
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 1000, flushThresholdBytes: 100 });

    buf.append("");
    await vi.advanceTimersByTimeAsync(1000);

    expect(flushFn).not.toHaveBeenCalled();
  });

  it("serializes overlapping flushes so flushFn is never called concurrently, and calls happen in order", async () => {
    const callOrder: string[] = [];
    let resolveFirst!: () => void;
    const firstGate = new Promise<void>((r) => { resolveFirst = r; });
    const flushFn = vi.fn().mockImplementation(async (text: string) => {
      callOrder.push(`start:${text}`);
      if (text === "first") await firstGate;
      callOrder.push(`end:${text}`);
    });
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 60_000, flushThresholdBytes: 5 });

    buf.append("first"); // crosses threshold, flush() runs synchronously from append()
    await flushMicrotasks();

    buf.append("second"); // crosses threshold again while "first" is still in flight
    await flushMicrotasks();
    expect(callOrder).toEqual(["start:first"]); // "second" must not have started yet

    resolveFirst();
    await flushMicrotasks();

    expect(callOrder).toEqual(["start:first", "end:first", "start:second", "end:second"]);
  });

  it("does not permanently block future flushes after a flushFn rejection", async () => {
    const calls: string[] = [];
    const flushFn = vi.fn().mockImplementation(async (text: string) => {
      calls.push(text);
      if (text === "a") throw new Error("boom");
    });
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 60_000, flushThresholdBytes: 1 });

    buf.append("a"); // crosses threshold, flushFn("a") rejects
    await flushMicrotasks();
    buf.append("b");
    await flushMicrotasks();
    buf.append("c");
    await flushMicrotasks();

    expect(calls).toEqual(["a", "b", "c"]);
  });

  it("still surfaces a rejection to the caller of that specific flush() call", async () => {
    const flushFn = vi.fn().mockImplementation(async (text: string) => {
      if (text === "bad") throw new Error("boom");
    });
    const buf = createSearchTextBuffer(flushFn, { flushIntervalMs: 60_000, flushThresholdBytes: 1000 });

    buf.append("bad"); // below threshold — does not auto-flush
    await expect(buf.flush()).rejects.toThrow("boom");

    buf.append("good");
    await expect(buf.flush()).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test -- searchTextBuffer`
Expected: FAIL with "Cannot find module './searchTextBuffer.js'"

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/backend/src/ws/searchTextBuffer.ts
type FlushFn = (text: string) => Promise<void>;

export type SearchTextBuffer = {
  append: (text: string) => void;
  flush: () => Promise<void>;
};

const DEFAULT_FLUSH_INTERVAL_MS = 1500;
const DEFAULT_FLUSH_THRESHOLD_BYTES = 8192;

// Bounds how often callers write to the DB regardless of how chatty the
// underlying stream is: appends accumulate in memory and are sent to flushFn
// either after flushIntervalMs of inactivity-free accumulation, or as soon as
// flushThresholdBytes is crossed — whichever comes first.
export function createSearchTextBuffer(
  flushFn: FlushFn,
  opts: { flushIntervalMs?: number; flushThresholdBytes?: number } = {},
): SearchTextBuffer {
  const flushIntervalMs = opts.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
  const flushThresholdBytes = opts.flushThresholdBytes ?? DEFAULT_FLUSH_THRESHOLD_BYTES;

  let buffer = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Chains flush calls so overlapping flushes (a slow flushFn plus a
  // fast-arriving second threshold-crossing) reach flushFn in the order
  // their text was captured, never concurrently or out of order.
  let flushChain: Promise<void> = Promise.resolve();

  function scheduleFlush(): void {
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      void flush();
    }, flushIntervalMs);
  }

  function flush(): Promise<void> {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (!buffer) return flushChain;
    const text = buffer;
    buffer = "";
    // thisFlush (returned to the caller of *this* flush() call) reflects
    // whether this specific flushFn(text) call succeeded. flushChain (what
    // the *next* flush() call waits on) is a derived promise that always
    // resolves — so one rejected flushFn call surfaces to whoever awaited
    // this call, without permanently blocking every later flush.
    const thisFlush = flushChain.then(() => flushFn(text));
    flushChain = thisFlush.catch(() => {});
    return thisFlush;
  }

  function append(text: string): void {
    if (!text) return;
    buffer += text;
    if (Buffer.byteLength(buffer) >= flushThresholdBytes) {
      void flush();
    } else {
      scheduleFlush();
    }
  }

  return { append, flush };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test -- searchTextBuffer`
Expected: PASS (10 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/backend/src/ws/searchTextBuffer.ts apps/backend/src/ws/searchTextBuffer.test.ts
git commit -m "feat(backend): add batched search-text buffer for pty ingest"
```

---

### Task 3: Shared schemas for search query and result

**Files:**
- Modify: `packages/shared/src/types/session.ts`
- Test: `packages/shared/src/types/session.test.ts`

**Interfaces:**
- Produces: `SessionSearchQuerySchema` (`{ q: string }`, `q` min length 2), `SessionSearchResultSchema` (`{ sessionId: string (uuid), workspaceId: string (uuid), snippet: string }`), and their inferred types `SessionSearchQuery`/`SessionSearchResult` — used by Task 4 (`db/sessionSearch.ts`), Task 6 (backend route), Task 7 (desktop `backendClient.ts`).

- [ ] **Step 1: Write the failing test**

Add to the end of `packages/shared/src/types/session.test.ts` (append; do not remove existing content):

```ts
import { SessionSearchQuerySchema, SessionSearchResultSchema } from "./session";

describe("SessionSearchQuerySchema", () => {
  it("accepts a query of 2 or more characters", () => {
    expect(() => SessionSearchQuerySchema.parse({ q: "ab" })).not.toThrow();
  });

  it("rejects a query shorter than 2 characters", () => {
    expect(() => SessionSearchQuerySchema.parse({ q: "a" })).toThrow();
  });

  it("rejects a missing q", () => {
    expect(() => SessionSearchQuerySchema.parse({})).toThrow();
  });
});

describe("SessionSearchResultSchema", () => {
  const VALID_RESULT = {
    sessionId: "550e8400-e29b-41d4-a716-446655440000",
    workspaceId: "660e8400-e29b-41d4-a716-446655440001",
    snippet: "...matched text...",
  };

  it("accepts a valid result", () => {
    expect(() => SessionSearchResultSchema.parse(VALID_RESULT)).not.toThrow();
  });

  it("rejects an invalid sessionId", () => {
    expect(() => SessionSearchResultSchema.parse({ ...VALID_RESULT, sessionId: "not-a-uuid" })).toThrow();
  });

  it("rejects an invalid workspaceId", () => {
    expect(() => SessionSearchResultSchema.parse({ ...VALID_RESULT, workspaceId: "not-a-uuid" })).toThrow();
  });

  it("rejects a missing snippet", () => {
    const { snippet: _omit, ...withoutSnippet } = VALID_RESULT;
    expect(() => SessionSearchResultSchema.parse(withoutSnippet)).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/shared test -- session`
Expected: FAIL — `SessionSearchQuerySchema`/`SessionSearchResultSchema` are not exported from `./session`

- [ ] **Step 3: Write minimal implementation**

Append to `packages/shared/src/types/session.ts`:

```ts
// GET /sessions/search?q= — shared so the desktop client and backend route
// validate against the same shape.
export const SessionSearchQuerySchema = z.object({
  q: z.string().min(2),
});

export const SessionSearchResultSchema = z.object({
  sessionId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  snippet: z.string(),
});

export type SessionSearchQuery = z.infer<typeof SessionSearchQuerySchema>;
export type SessionSearchResult = z.infer<typeof SessionSearchResultSchema>;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/shared test -- session`
Expected: PASS (all existing session tests plus the 7 new ones)

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/types/session.ts packages/shared/src/types/session.test.ts
git commit -m "feat(shared): add SessionSearchQuery/SessionSearchResult schemas"
```

---

### Task 4: `search_text` column, generated tsvector index, and DB query functions

**Files:**
- Modify: `apps/backend/src/db/schema.ts`
- Create (generated + hand-edited): a new file under `apps/backend/src/db/migrations/` (exact name assigned by drizzle-kit, see Step 3)
- Create: `apps/backend/src/db/sessionSearch.ts`
- Test: `apps/backend/src/db/sessionSearch.test.ts`

**Interfaces:**
- Consumes: `sessions` table from `./schema.js`, `db` from `./client.js`.
- Produces: `appendSearchText(sessionId: string, text: string): Promise<void>`, `searchSessions(query: string): Promise<SessionSearchResult[]>` (using the `SessionSearchResult` type from Task 3) — used by Task 5 (pty-ingest) and Task 6 (search route).

- [ ] **Step 1: Add the column to the schema**

In `apps/backend/src/db/schema.ts`, modify the `sessions` table definition:

```ts
export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  // no action (not set null): a session's provenance shouldn't silently
  // disappear if its machine is unpaired; deleting a machine with sessions
  // referencing it is a decision for whatever later flow adds machine
  // deletion, not an implicit cascade here.
  ownerMachineId: uuid("owner_machine_id").references(() => machines.id),
  controllerMachineId: uuid("controller_machine_id").references(() => machines.id),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  exitedAt: timestamp("exited_at", { withTimezone: true }),
  exitCode: integer("exit_code"),
  // Cleaned (ANSI-stripped), append-only transcript text, batched in from
  // ws/pty-ingest.ts via ws/searchTextBuffer.ts. A generated tsvector column
  // (`search_vector`) and its GIN index are added directly in the migration
  // SQL below — not modeled here, since application code only ever reads it
  // through the raw query in sessionSearch.ts, never via the query builder.
  searchText: text("search_text").notNull().default(""),
});
```

- [ ] **Step 2: Generate the migration**

Run (from `apps/backend/`, with `DATABASE_URL` set per `.env`): `pnpm db:generate`

Expected: a new file `apps/backend/src/db/migrations/000N_<generated-name>.sql` containing:

```sql
ALTER TABLE "sessions" ADD COLUMN "search_text" text DEFAULT '' NOT NULL;
```

(plus a matching `apps/backend/src/db/migrations/meta/000N_snapshot.json` and a new entry in `apps/backend/src/db/migrations/meta/_journal.json` — both written automatically by drizzle-kit).

- [ ] **Step 3: Hand-append the generated tsvector column and GIN index**

Open the generated `000N_<generated-name>.sql` file from Step 2 and append these two statements after the `ALTER TABLE ... ADD COLUMN "search_text"` line:

```sql
ALTER TABLE "sessions" ADD COLUMN "search_vector" tsvector GENERATED ALWAYS AS (to_tsvector('simple', "search_text")) STORED;
CREATE INDEX "sessions_search_vector_idx" ON "sessions" USING gin ("search_vector");
```

This column is intentionally not declared in `schema.ts` (see the comment added in Step 1) — Drizzle only needs to know about columns it manages through the query builder, and `search_vector` is only ever read via the raw SQL in `sessionSearch.ts` (Step 4 below). Running `pnpm db:generate` again later will not touch or revert these two lines, since drizzle-kit's diff is based on `schema.ts`, which doesn't mention `search_vector`.

- [ ] **Step 4: Write the failing test for the DB functions**

```ts
// apps/backend/src/db/sessionSearch.test.ts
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
  });
});
```

- [ ] **Step 5: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test -- sessionSearch`
Expected: FAIL with "Cannot find module './sessionSearch.js'"

- [ ] **Step 6: Write minimal implementation**

```ts
// apps/backend/src/db/sessionSearch.ts
import { eq, sql } from "drizzle-orm";
import type { SessionSearchResult } from "@atelier/shared";
import { db } from "./client.js";
import { sessions } from "./schema.js";

// Caps how much transcript text a single session accumulates: search_vector is a
// GENERATED ALWAYS ... STORED tsvector over search_text, and Postgres's tsvector
// representation has a hard ~1MB ceiling — an unbounded append-only column would
// eventually throw "string is too long for tsvector" and silently stop indexing
// that session (appendSearchText's caller swallows rejections by design, see
// ws/searchTextBuffer.ts). Keeping only the trailing window also bounds the
// per-flush rewrite cost, which would otherwise grow with the session's lifetime.
const MAX_SEARCH_TEXT_CHARS = 200_000;

export async function appendSearchText(sessionId: string, text: string): Promise<void> {
  if (!text) return;
  await db
    .update(sessions)
    .set({ searchText: sql`right(${sessions.searchText} || ${text}, ${MAX_SEARCH_TEXT_CHARS})` })
    .where(eq(sessions.id, sessionId));
}

// search_vector isn't modeled in schema.ts (see the comment on sessions.searchText) —
// queried here via raw SQL against the generated column added directly in the migration.
// StartSel/StopSel are empty so the snippet is plain text, safe to render in React
// without dangerouslySetInnerHTML.
export async function searchSessions(query: string): Promise<SessionSearchResult[]> {
  const result = await db.execute(sql`
    SELECT
      "id" AS "sessionId",
      "workspace_id" AS "workspaceId",
      ts_headline('simple', "search_text", plainto_tsquery('simple', ${query}), 'StartSel=, StopSel=, MaxWords=15, MinWords=5') AS "snippet"
    FROM "sessions"
    WHERE "search_vector" @@ plainto_tsquery('simple', ${query})
    ORDER BY ts_rank("search_vector", plainto_tsquery('simple', ${query})) DESC
    LIMIT 20
  `);
  return (result as unknown as { rows: SessionSearchResult[] }).rows;
}
```

- [ ] **Step 7: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test -- sessionSearch`
Expected: PASS (5 tests)

- [ ] **Step 8: Commit**

```bash
git add apps/backend/src/db/schema.ts apps/backend/src/db/migrations apps/backend/src/db/sessionSearch.ts apps/backend/src/db/sessionSearch.test.ts
git commit -m "feat(backend): add search_text column, generated tsvector index, and search DB functions"
```

---

### Task 5: Wire ANSI stripping + batched buffer into pty ingest

**Files:**
- Modify: `apps/backend/src/ws/pty-ingest.ts`
- Modify: `apps/backend/src/ws/pty-ingest.test.ts`

**Interfaces:**
- Consumes: `stripAnsi` (Task 1), `createSearchTextBuffer` (Task 2), `appendSearchText` (Task 4).

- [ ] **Step 1: Write the failing tests**

Add to `apps/backend/src/ws/pty-ingest.test.ts`. First, add the new mock near the top (alongside the existing `mockDb` hoisted mock):

```ts
const mockAppendSearchText = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("../db/sessionSearch.js", () => ({ appendSearchText: mockAppendSearchText }));
```

Then add a new `describe` block inside `describe("ptyIngestRoutes", ...)`, after the existing `describe("GET /sessions/:id/stream (WebSocket)", ...)` block closes:

```ts
  describe("search-text buffering", () => {
    it("flushes ANSI-stripped chunk text to appendSearchText when the connection closes", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const tx = makeMockTx();
      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
        await cb(tx);
      });

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      const coloredText = "\x1b[32mhello\x1b[0m";
      ws.send(JSON.stringify({ ts: 1000000000000, data: Buffer.from(coloredText).toString("base64") }));

      // Give the message handler's transaction a tick to resolve before closing.
      await new Promise((r) => setTimeout(r, 10));
      ws.close();
      await waitClose(ws);

      await vi.waitFor(() => {
        expect(mockAppendSearchText).toHaveBeenCalledWith(SESS_ID, "hello");
      });
    });

    it("does not call appendSearchText when the connection closes with nothing buffered", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      ws.close();
      await waitClose(ws);

      expect(mockAppendSearchText).not.toHaveBeenCalled();
    });
  });
```

Note: `vi.waitFor` is provided by Vitest globally (no extra import needed given this file's existing `import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test -- pty-ingest`
Expected: FAIL — `mockAppendSearchText` is never called (no wiring yet)

- [ ] **Step 3: Wire the buffer into the route**

Modify `apps/backend/src/ws/pty-ingest.ts`:

```ts
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";
import { db } from "../db/client.js";
import { sessions, ptyEvents } from "../db/schema.js";
import { PtyChunkSchema } from "@atelier/shared";
import { notify } from "../db/listener.js";
import { attachHeartbeat } from "./heartbeat.js";
import { stripAnsi } from "../lib/stripAnsi.js";
import { createSearchTextBuffer } from "./searchTextBuffer.js";
import { appendSearchText } from "../db/sessionSearch.js";

export async function ptyIngestRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>(
    "/sessions/:id/stream",
    { websocket: true },
    async (socket, req) => {
      const sessionId = req.params.id;

      const [session] = await db
        .select()
        .from(sessions)
        .where(eq(sessions.id, sessionId));

      if (!session) {
        socket.close(1008, "session not found");
        return;
      }

      const searchBuffer = createSearchTextBuffer((text) => appendSearchText(sessionId, text));

      socket.on("message", async (raw: Buffer) => {
        try {
          const chunk = PtyChunkSchema.parse(JSON.parse(raw.toString()));
          const data = Buffer.from(chunk.data, "base64");
          await db.transaction(async (tx) => {
            const [inserted] = await tx
              .insert(ptyEvents)
              .values({
                sessionId,
                ts: new Date(chunk.ts),
                data,
              })
              .returning({ id: ptyEvents.id });
            await notify(tx, { sessionId, kind: "chunk", eventId: inserted.id });
          });
          searchBuffer.append(stripAnsi(data.toString("utf8")));
        } catch (err) {
          if (err instanceof ZodError || err instanceof SyntaxError) {
            socket.close(1008, "invalid frame");
          } else {
            app.log.error(err);
          }
        }
      });

      socket.on("close", () => {
        void searchBuffer.flush();
      });

      attachHeartbeat(socket);
    },
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test -- pty-ingest`
Expected: PASS (all existing pty-ingest tests plus the 2 new ones)

- [ ] **Step 5: Commit**

```bash
git add apps/backend/src/ws/pty-ingest.ts apps/backend/src/ws/pty-ingest.test.ts
git commit -m "feat(backend): batch ANSI-stripped pty output into sessions.search_text"
```

---

### Task 6: `GET /sessions/search` route

**Files:**
- Modify: `apps/backend/src/routes/sessions.ts`
- Modify: `apps/backend/src/routes/sessions.test.ts`

**Interfaces:**
- Consumes: `SessionSearchQuerySchema` (Task 3), `searchSessions` (Task 4).

- [ ] **Step 1: Write the failing tests**

Add to `apps/backend/src/routes/sessions.test.ts`, a new mock near the top (alongside the existing `mockMachineExists` hoisted mock):

```ts
const mockSearchSessions = vi.hoisted(() => vi.fn());
vi.mock("../db/sessionSearch.js", () => ({ searchSessions: mockSearchSessions }));
```

Then add a new `describe` block, after the existing `describe("GET /sessions/:id/transcript", ...)` block closes:

```ts
  describe("GET /sessions/search", () => {
    it("returns results from searchSessions", async () => {
      const results = [{ sessionId: SESS_ID, workspaceId: WS_ID, snippet: "...matched text..." }];
      mockSearchSessions.mockResolvedValue(results);

      const res = await app.inject({ method: "GET", url: "/sessions/search?q=hello" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(results);
      expect(mockSearchSessions).toHaveBeenCalledWith("hello");
    });

    it("returns 400 when q is missing", async () => {
      const res = await app.inject({ method: "GET", url: "/sessions/search" });

      expect(res.statusCode).toBe(400);
      expect(mockSearchSessions).not.toHaveBeenCalled();
    });

    it("returns 400 when q is shorter than 2 characters", async () => {
      const res = await app.inject({ method: "GET", url: "/sessions/search?q=a" });

      expect(res.statusCode).toBe(400);
      expect(mockSearchSessions).not.toHaveBeenCalled();
    });

    it("returns an empty array when nothing matches", async () => {
      mockSearchSessions.mockResolvedValue([]);

      const res = await app.inject({ method: "GET", url: "/sessions/search?q=nomatch" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([]);
    });
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test -- routes/sessions`
Expected: FAIL — 404 (no such route) instead of 200/400

- [ ] **Step 3: Write minimal implementation**

Modify `apps/backend/src/routes/sessions.ts` — add the import and the new route (placed after the `POST /sessions/:id/take-control` block, before `GET /sessions/:id/transcript`):

```ts
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { sessions } from "../db/schema.js";
import { CreateSessionSchema, CloseSessionSchema, TakeControlRequestSchema, SessionSearchQuerySchema } from "@atelier/shared";
import { sessionExists, getTranscript } from "../db/ptyEvents.js";
import { searchSessions } from "../db/sessionSearch.js";
import { notify } from "../db/listener.js";
import { machineExists } from "../db/machines.js";
import { takeControl } from "../db/sessions.js";

export async function sessionRoutes(app: FastifyInstance) {
  // ... existing routes unchanged ...

  app.get<{ Querystring: { q?: string } }>("/sessions/search", async (req) => {
    const { q } = SessionSearchQuerySchema.parse(req.query);
    return searchSessions(q);
  });

  app.get<{ Params: { id: string } }>("/sessions/:id/transcript", async (req, reply) => {
    if (!(await sessionExists(req.params.id))) return reply.status(404).send({ error: "not found" });
    return getTranscript(req.params.id);
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test -- routes/sessions`
Expected: PASS (all existing sessions route tests plus the 4 new ones)

- [ ] **Step 5: Commit**

```bash
git add apps/backend/src/routes/sessions.ts apps/backend/src/routes/sessions.test.ts
git commit -m "feat(backend): add GET /sessions/search route"
```

---

### Task 7: Desktop `backendClient.searchSessionOutput`

**Files:**
- Modify: `apps/desktop/src/lib/backendClient.ts`
- Modify: `apps/desktop/src/lib/backendClient.test.ts`

**Interfaces:**
- Consumes: `SessionSearchResult` type (Task 3).
- Produces: `client.searchSessionOutput(q: string): Promise<SessionSearchResult[]>` — used by Task 9 (CommandPalette wiring).

- [ ] **Step 1: Write the failing test**

Add to `apps/desktop/src/lib/backendClient.test.ts`, a new `describe` block (matching the file's existing per-method pattern, e.g. the `describe("health()", ...)` block near the top):

```ts
  describe("searchSessionOutput()", () => {
    it("calls GET /sessions/search with the URL-encoded query and returns the results", async () => {
      const results = [{ sessionId: "s-1", workspaceId: "w-1", snippet: "...matched..." }];
      mockFetch.mockResolvedValue(mockResponse(200, results));

      const client = makeBackendClient(BASE);
      const result = await client.searchSessionOutput("hello world");

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/sessions/search?q=hello%20world`);
      expect(init.method).toBe("GET");
      expect(result).toEqual(results);
    });
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- backendClient`
Expected: FAIL — `client.searchSessionOutput is not a function`

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/lib/backendClient.ts`, add `SessionSearchResult` to the type-only import block and add the method:

```ts
import type {
  Skill,
  SkillTree,
  CreateSkill,
  Connection,
  CreateConnection,
  UpdateConnection,
  Ticket,
  ListTicketsResponse,
  Workspace,
  CreateWorkspace,
  UpdateWorkspace,
  Session,
  CreateSession,
  Machine,
  PairMachine,
  RelayLaunchRequest,
  TakeControlRequest,
  SessionSearchResult,
} from "@atelier/shared";
```

```ts
    takeControl: (sessionId: string, requestingMachineId: string) =>
      req<Session>("POST", `/sessions/${sessionId}/take-control`, {
        requestingMachineId,
      } satisfies TakeControlRequest),
    searchSessionOutput: (q: string) =>
      req<SessionSearchResult[]>("GET", `/sessions/search?q=${encodeURIComponent(q)}`),
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- backendClient`
Expected: PASS (all existing backendClient tests plus the 1 new one)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/backendClient.ts apps/desktop/src/lib/backendClient.test.ts
git commit -m "feat(desktop): add searchSessionOutput to backendClient"
```

---

### Task 8: `CommandPaletteOutputItem` molecule

**Files:**
- Create: `apps/desktop/src/components/molecules/CommandPaletteOutputItem.tsx`
- Test: `apps/desktop/src/components/molecules/CommandPaletteOutputItem.test.tsx`

**Interfaces:**
- Produces: `CommandPaletteOutputItem` component, prop type `OutputItem = { kind: "output"; id: string; sessionId: string; workspaceId: string; workspaceName: string; snippet: string }` — used by Task 9 (CommandPalette wiring).

- [ ] **Step 1: Write the failing test**

```tsx
// apps/desktop/src/components/molecules/CommandPaletteOutputItem.test.tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CommandPaletteOutputItem } from "./CommandPaletteOutputItem";

type OutputItem = {
  kind: "output";
  id: string;
  sessionId: string;
  workspaceId: string;
  workspaceName: string;
  snippet: string;
};

function makeItem(overrides: Partial<OutputItem> = {}): OutputItem {
  return {
    kind: "output",
    id: "ws-1:sess-1",
    sessionId: "sess-1",
    workspaceId: "ws-1",
    workspaceName: "My Project",
    snippet: "...matched output text...",
    ...overrides,
  };
}

const DEFAULT_PROPS = {
  item: makeItem(),
  isActive: false,
  onActivate: vi.fn(),
  onHover: vi.fn(),
};

describe("CommandPaletteOutputItem", () => {
  it("shows the workspace name", () => {
    render(<CommandPaletteOutputItem {...DEFAULT_PROPS} item={makeItem({ workspaceName: "My Project" })} />);
    expect(screen.getByText("My Project")).toBeInTheDocument();
  });

  it("shows the snippet as plain text", () => {
    render(<CommandPaletteOutputItem {...DEFAULT_PROPS} item={makeItem({ snippet: "...matched output text..." })} />);
    expect(screen.getByText("...matched output text...")).toBeInTheDocument();
  });

  it("clicking calls onActivate", () => {
    const onActivate = vi.fn();
    render(<CommandPaletteOutputItem {...DEFAULT_PROPS} onActivate={onActivate} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it("hovering calls onHover", () => {
    const onHover = vi.fn();
    render(<CommandPaletteOutputItem {...DEFAULT_PROPS} onHover={onHover} />);
    fireEvent.mouseEnter(screen.getByRole("button"));
    expect(onHover).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- CommandPaletteOutputItem`
Expected: FAIL with "Cannot find module './CommandPaletteOutputItem'"

- [ ] **Step 3: Write minimal implementation**

```tsx
// apps/desktop/src/components/molecules/CommandPaletteOutputItem.tsx
import { FileSearch } from "lucide-react";
import { cn } from "@/lib/utils";

export type OutputItem = {
  kind: "output";
  id: string;
  sessionId: string;
  workspaceId: string;
  workspaceName: string;
  snippet: string;
};

type Props = {
  item: OutputItem;
  isActive: boolean;
  onActivate: () => void;
  onHover: () => void;
};

export function CommandPaletteOutputItem({ item, isActive, onActivate, onHover }: Props) {
  return (
    <button
      type="button"
      onClick={onActivate}
      onMouseEnter={onHover}
      className={cn(
        "flex w-full items-start gap-3 px-4 py-2.5 text-left transition-colors",
        isActive ? "bg-muted/50" : "hover:bg-muted/20",
      )}
    >
      <FileSearch className="mt-0.5 size-3 shrink-0 text-muted-foreground/40" />
      <span className="min-w-0 flex-1">
        <span
          className="block truncate font-mono text-sm font-medium"
          style={{ color: isActive ? "var(--amber)" : undefined }}
        >
          {item.workspaceName}
        </span>
        <span className="block truncate font-mono text-[10px] text-muted-foreground/50">
          {item.snippet}
        </span>
      </span>
    </button>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- CommandPaletteOutputItem`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/CommandPaletteOutputItem.tsx apps/desktop/src/components/molecules/CommandPaletteOutputItem.test.tsx
git commit -m "feat(desktop): add CommandPaletteOutputItem molecule"
```

---

### Task 9: Wire the "Session output" category into CommandPalette

**Files:**
- Modify: `apps/desktop/src/components/organisms/CommandPalette.tsx`
- Modify: `apps/desktop/src/components/organisms/CommandPalette.test.tsx`

**Interfaces:**
- Consumes: `useBackend` (`online`, `client`) from `@/store/backend`, `client.searchSessionOutput` (Task 7), `CommandPaletteOutputItem`/`OutputItem` (Task 8), `findLeaf` from `@/lib/paneTree`, `focusSession` action already on `useWorkspaces`.

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/components/organisms/CommandPalette.test.tsx`. First, fix a collision this feature introduces with an existing test: `"shows empty state when no results match a query"` types a 10-character query (`"zzznomatch"`), which — once the "Session output" category exists — would cross the new 3-character threshold and (with the new mock's `online` defaulting to `false`) render the offline hint instead of the empty state, breaking that test's `"No workspaces found."` assertion. Change that existing test's query from `"zzznomatch"` to `"zz"` (still matches nothing, but stays under the output-search threshold so it doesn't interact with the new category):

```ts
  it("shows empty state when no results match a query", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
      target: { value: "zz" },
    });
    expect(screen.getByText("No workspaces found.")).toBeInTheDocument();
  });
```

Next, extend the hoisted mock state and add a `useBackend` mock (near the existing `vi.mock("@/store/workspaces", ...)`):

```ts
const mockBackendState = vi.hoisted(() => ({
  online: false,
  client: { searchSessionOutput: vi.fn() },
}));

vi.mock("@/store/backend", () => ({
  useBackend: (sel: (s: typeof mockBackendState) => unknown) => sel(mockBackendState),
}));
```

Also extend `mockState` (the existing `vi.hoisted` object mocking `useWorkspaces`) to include `focusSession: vi.fn()`, and make `useWorkspaces.getState` resolvable — the component will call `useWorkspaces.getState().focusSession(...)` directly (matching the existing `create()`/`open()` pattern already used via the hook, but `getState()` needs its own export). Update the `vi.mock("@/store/workspaces", ...)` block to:

```ts
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockState) => unknown) => sel(mockState),
    { getState: () => mockState },
  ),
}));
```

And add `focusSession: vi.fn()` to `mockState`'s initial object literal, plus a reset (`mockState.focusSession.mockClear();`) in the existing `beforeEach`.

Then add a new `describe` block at the end of the file, inside the outer `describe("CommandPalette", ...)`:

```ts
  describe("Session output search", () => {
    beforeEach(() => {
      mockBackendState.online = false;
      mockBackendState.client.searchSessionOutput = vi.fn();
    });

    it("shows a disabled hint when the backend is offline", () => {
      mockBackendState.online = false;
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "abc" },
      });
      expect(screen.getByText(/configure a backend/i)).toBeInTheDocument();
    });

    it("does not call searchSessionOutput while offline", async () => {
      mockBackendState.online = false;
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "abc" },
      });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
      expect(mockBackendState.client.searchSessionOutput).not.toHaveBeenCalled();
    });

    it("calls searchSessionOutput (debounced) once 3+ characters are typed while online", async () => {
      mockBackendState.online = true;
      mockBackendState.client.searchSessionOutput = vi.fn().mockResolvedValue([]);
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "abc" },
      });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
      expect(mockBackendState.client.searchSessionOutput).toHaveBeenCalledWith("abc");
    });

    it("does not call searchSessionOutput for queries under 3 characters", async () => {
      mockBackendState.online = true;
      mockBackendState.client.searchSessionOutput = vi.fn().mockResolvedValue([]);
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "ab" },
      });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
      expect(mockBackendState.client.searchSessionOutput).not.toHaveBeenCalled();
    });

    it("shows a result only when its session has a currently-open pane, and filters out ones that don't", async () => {
      mockBackendState.online = true;
      mockBackendState.client.searchSessionOutput = vi.fn().mockResolvedValue([
        { sessionId: "open-sess", workspaceId: "ws-open", snippet: "match one" },
        { sessionId: "closed-sess", workspaceId: "ws-open", snippet: "match two" },
      ]);
      mockState.workspaces = [makeWorkspace({ id: "ws-open", name: "Open Workspace" })];
      mockState.layouts = {
        "ws-open": {
          root: { id: "leaf-1", type: "leaf", session: { sessionId: "open-sess", kind: "agent", status: "idle" } },
          activeSessionId: "open-sess",
        },
      };
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "match" },
      });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });

      expect(screen.getByText("match one")).toBeInTheDocument();
      expect(screen.queryByText("match two")).not.toBeInTheDocument();
    });

    it("clicking a result focuses its pane's workspace and session, then closes", async () => {
      mockBackendState.online = true;
      mockBackendState.client.searchSessionOutput = vi.fn().mockResolvedValue([
        { sessionId: "open-sess", workspaceId: "ws-open", snippet: "match one" },
      ]);
      mockState.workspaces = [makeWorkspace({ id: "ws-open", name: "Open Workspace" })];
      mockState.layouts = {
        "ws-open": {
          root: { id: "leaf-1", type: "leaf", session: { sessionId: "open-sess", kind: "agent", status: "idle" } },
          activeSessionId: "open-sess",
        },
      };
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "match" },
      });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });

      fireEvent.click(screen.getByText("match one"));

      expect(DEFAULT_PROPS.onSelectWorkspace).toHaveBeenCalledWith("ws-open");
      expect(mockState.focusSession).toHaveBeenCalledWith("ws-open", "open-sess");
      expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
    });
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- CommandPalette`
Expected: FAIL — no "Session output" category exists yet, `searchSessionOutput` never called, "match one"/"match two" not found

- [ ] **Step 3: Write minimal implementation**

Modify `apps/desktop/src/components/organisms/CommandPalette.tsx` (full new contents):

```tsx
import { useEffect, useRef, useState } from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Search } from "lucide-react";
import { EmptyState } from "@/components/atoms/EmptyState";
import { CommandPaletteWorkspaceItem, type WorkspaceItem } from "@/components/molecules/CommandPaletteWorkspaceItem";
import { CommandPaletteGhostItem } from "@/components/molecules/CommandPaletteGhostItem";
import { CommandPaletteActionItem } from "@/components/molecules/CommandPaletteActionItem";
import { CommandPaletteOutputItem, type OutputItem } from "@/components/molecules/CommandPaletteOutputItem";
import { Dialog, DialogOverlay, DialogPortal, DialogTitle } from "@/components/ui/dialog";
import { useWorkspaces } from "@/store/workspaces";
import { useBackend } from "@/store/backend";
import { findLeaf } from "@/lib/paneTree";
import type { AgentId } from "@/lib/agents";
import type { SessionSearchResult } from "@atelier/shared";

type Props = {
  open: boolean;
  onClose: () => void;
  onSelectWorkspace: (id: string) => void;
  onNewWorkspace: () => void;
  onOpenSettings: () => void;
  onShowShortcuts: () => void;
  sessionActionsEnabled: boolean;
  hasFocusedSession: boolean;
  onNewTerminalSession: () => void;
  onNewAgentSession: () => void;
  onSplitHorizontal: () => void;
  onSplitVertical: () => void;
  onCloseFocusedPane: () => void;
};

type GhostItem = { kind: "ghost"; id: string; name: string; folder: string; remoteHost?: string; agentId: string };
type ActionItem = { kind: "action"; id: string; label: string; hint: string; onSelect: () => void };
type Item = WorkspaceItem | GhostItem | ActionItem | OutputItem;

const OUTPUT_QUERY_MIN_LENGTH = 3;
const OUTPUT_QUERY_DEBOUNCE_MS = 250;

export function CommandPalette({
  open,
  onClose,
  onSelectWorkspace,
  onNewWorkspace,
  onOpenSettings,
  onShowShortcuts,
  sessionActionsEnabled,
  hasFocusedSession,
  onNewTerminalSession,
  onNewAgentSession,
  onSplitHorizontal,
  onSplitVertical,
  onCloseFocusedPane,
}: Props) {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const layouts = useWorkspaces((s) => s.layouts);
  const history = useWorkspaces((s) => s.history);
  const create = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);
  const online = useBackend((s) => s.online);
  const client = useBackend((s) => s.client);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [outputResults, setOutputResults] = useState<SessionSearchResult[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      setOutputResults([]);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const item = listRef.current?.querySelector(`[data-index="${activeIndex}"]`) as HTMLElement | undefined;
    item?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  // Debounced backend search for session-output matches — only runs while the
  // palette is open, the backend is online, and the query clears a minimum
  // length (avoids firing a request per keystroke or while offline).
  useEffect(() => {
    if (!open || !online || query.trim().length < OUTPUT_QUERY_MIN_LENGTH) {
      setOutputResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      client
        .searchSessionOutput(query.trim())
        .then((results) => {
          if (!cancelled) setOutputResults(results);
        })
        .catch(() => {
          if (!cancelled) setOutputResults([]);
        });
    }, OUTPUT_QUERY_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, online, open, client]);

  const q = query.toLowerCase();

  const liveIds = new Set(workspaces.map((w) => w.id));

  // Sort active workspaces by most-recently-opened using history order
  const historyOrder = new Map(history.map((h, i) => [h.id, i]));
  const wsItems: Item[] = workspaces
    .filter((w) => !q || w.name.toLowerCase().includes(q) || w.folder.toLowerCase().includes(q))
    .sort((a, b) => (historyOrder.get(a.id) ?? Infinity) - (historyOrder.get(b.id) ?? Infinity))
    .map((w) => ({
      kind: "workspace",
      id: w.id,
      type: w.type,
      name: w.name,
      folder: w.folder,
      remoteHost: w.remoteHost,
      running: !!layouts[w.id],
    }));

  // Ghost items: workbench history entries not currently in workspaces (boards can't be re-created from history)
  const ghostItems: Item[] = history
    .filter((h) => h.type !== "board" && !liveIds.has(h.id) && (!q || h.name.toLowerCase().includes(q) || h.folder.toLowerCase().includes(q)))
    .map((h) => ({
      kind: "ghost",
      id: h.id,
      name: h.name,
      folder: h.folder,
      remoteHost: h.remoteHost,
      agentId: h.agentId,
    }));

  // Only sessions with a currently-open pane are navigable — there's no
  // historical-transcript viewer, so a match on a closed session would have
  // nowhere to jump to.
  const outputItems: Item[] = outputResults.flatMap((r) => {
    const leaf = findLeaf(layouts[r.workspaceId]?.root ?? null, r.sessionId);
    const ws = workspaces.find((w) => w.id === r.workspaceId);
    if (!leaf || !ws) return [];
    return [{
      kind: "output" as const,
      id: `${r.workspaceId}:${r.sessionId}`,
      sessionId: r.sessionId,
      workspaceId: r.workspaceId,
      workspaceName: ws.name,
      snippet: r.snippet,
    }];
  });

  const mkAction = (id: string, label: string, hint: string, fn: () => void): ActionItem => ({
    kind: "action",
    id,
    label,
    hint,
    onSelect: () => { fn(); onClose(); },
  });

  const allActions: ActionItem[] = [
    mkAction("settings", "Open Settings", "", onOpenSettings),
    mkAction("new", "New workspace", "Ctrl+Shift+N", onNewWorkspace),
    ...(sessionActionsEnabled
      ? [
          mkAction("new-terminal", "New terminal", "Ctrl+Shift+S", onNewTerminalSession),
          mkAction("new-agent-session", "New agent session", "Ctrl+Shift+T", onNewAgentSession),
        ]
      : []),
    ...(sessionActionsEnabled && hasFocusedSession
      ? [
          mkAction("split-horizontal", "Split pane right", "Ctrl+Alt+→", onSplitHorizontal),
          mkAction("split-vertical", "Split pane down", "Ctrl+Alt+↓", onSplitVertical),
          mkAction("close-pane", "Close focused pane", "", onCloseFocusedPane),
        ]
      : []),
    mkAction("shortcuts", "Show Keyboard Shortcuts", "?", onShowShortcuts),
  ];
  const actionItems: Item[] = allActions.filter((a) => !q || a.label.toLowerCase().includes(q));

  const items: Item[] = [...wsItems, ...ghostItems, ...outputItems, ...actionItems];
  const selected = items.length > 0 ? Math.min(activeIndex, items.length - 1) : -1;

  function activate(i: number) {
    const item = items[i];
    if (!item) return;
    if (item.kind === "workspace") { onSelectWorkspace(item.id); onClose(); }
    else if (item.kind === "ghost") {
      const ghost = item as GhostItem;
      create({ name: ghost.name, folder: ghost.folder, agentId: ghost.agentId as AgentId, remoteHost: ghost.remoteHost })
        .then((id) => { openWorkspace(id); onClose(); });
    }
    else if (item.kind === "output") {
      onSelectWorkspace(item.workspaceId);
      useWorkspaces.getState().focusSession(item.workspaceId, item.sessionId);
      onClose();
    }
    else item.onSelect();
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); setActiveIndex((i) => Math.min(i + 1, items.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActiveIndex((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") activate(selected);
  }

  const showGhostDivider = (wsItems.length > 0 || ghostItems.length > 0) && ghostItems.length > 0 && wsItems.length > 0;
  const showOutputSection = query.trim().length >= OUTPUT_QUERY_MIN_LENGTH && (!online || outputItems.length > 0);
  const showOutputDivider = (wsItems.length > 0 || ghostItems.length > 0) && showOutputSection;
  const showActionDivider = (wsItems.length > 0 || ghostItems.length > 0 || showOutputSection) && actionItems.length > 0;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogPortal>
        <DialogOverlay
          onClick={onClose}
          style={{ background: "oklch(0 0 0 / 60%)", backdropFilter: "blur(2px)" }}
        />
        <DialogPrimitive.Content
          data-slot="dialog-content"
          className="fixed left-1/2 top-[18vh] z-50 w-full max-w-lg -translate-x-1/2 overflow-hidden rounded-lg border border-border bg-card shadow-2xl outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
        >
          <DialogTitle className="sr-only">Command Palette</DialogTitle>
          {/* Input */}
          <div className="flex items-center gap-3 border-b border-border px-4 py-3">
            <Search className="size-3.5 shrink-0 text-muted-foreground/40" />
            <input
              ref={inputRef}
              id="command-palette-input"
              aria-label="Search workspaces"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Search workspaces…"
              className="flex-1 bg-transparent font-mono text-sm text-foreground outline-none placeholder:text-muted-foreground/30"
            />
            <kbd className="rounded border border-border px-1.5 font-mono text-[9px] text-muted-foreground/30">
              ESC
            </kbd>
          </div>

          {/* Results */}
          {items.length === 0 && !showOutputSection ? (
            <EmptyState title="No workspaces found." className="px-4 py-6 text-center" />
          ) : (
            <ul ref={listRef} className="max-h-72 overflow-y-auto py-1" role="listbox" aria-label="Workspaces">
              {wsItems.map((item, i) => {
                const ws = item as WorkspaceItem;
                const isActive = i === selected;
                return (
                  <li key={ws.id} role="option" aria-selected={isActive} data-index={i}>
                    <CommandPaletteWorkspaceItem
                      item={ws}
                      isActive={isActive}
                      onActivate={() => { onSelectWorkspace(ws.id); onClose(); }}
                      onHover={() => setActiveIndex(i)}
                    />
                  </li>
                );
              })}

              {showGhostDivider && <li className="mx-4 my-1 h-px bg-border/60" role="separator" />}

              {ghostItems.length > 0 && (
                <li className="px-4 pb-1 pt-1.5">
                  <span className="font-mono text-[9px] font-medium tracking-[0.15em] uppercase text-muted-foreground/30">
                    Recent
                  </span>
                </li>
              )}

              {ghostItems.map((item, offset) => {
                const ghost = item as GhostItem;
                const i = wsItems.length + offset;
                const isActive = i === selected;
                return (
                  <li key={ghost.id} role="option" aria-selected={isActive} data-index={i}>
                    <CommandPaletteGhostItem
                      item={ghost}
                      isActive={isActive}
                      onActivate={() => {
                        create({ name: ghost.name, folder: ghost.folder, agentId: ghost.agentId as AgentId, remoteHost: ghost.remoteHost })
                          .then((id) => { openWorkspace(id); onClose(); });
                      }}
                      onHover={() => setActiveIndex(i)}
                    />
                  </li>
                );
              })}

              {showOutputDivider && <li className="mx-4 my-1 h-px bg-border/60" role="separator" />}

              {showOutputSection && (
                <li className="px-4 pb-1 pt-1.5">
                  <span className="font-mono text-[9px] font-medium tracking-[0.15em] uppercase text-muted-foreground/30">
                    Session output
                  </span>
                </li>
              )}

              {showOutputSection && !online && (
                <li className="px-4 py-2 font-mono text-[10px] text-muted-foreground/40">
                  Configure a backend to search session output
                </li>
              )}

              {online && outputItems.map((item, offset) => {
                const out = item as OutputItem;
                const i = wsItems.length + ghostItems.length + offset;
                const isActive = i === selected;
                return (
                  <li key={out.id} role="option" aria-selected={isActive} data-index={i}>
                    <CommandPaletteOutputItem
                      item={out}
                      isActive={isActive}
                      onActivate={() => activate(i)}
                      onHover={() => setActiveIndex(i)}
                    />
                  </li>
                );
              })}

              {showActionDivider && <li className="mx-4 my-1 h-px bg-border/60" role="separator" />}

              {actionItems.length > 0 && (
                <li className="px-4 pb-1 pt-1.5">
                  <span className="font-mono text-[9px] font-medium tracking-[0.15em] uppercase text-muted-foreground/30">
                    Actions
                  </span>
                </li>
              )}

              {actionItems.map((item, offset) => {
                const act = item as ActionItem;
                const i = wsItems.length + ghostItems.length + outputItems.length + offset;
                const isActive = i === selected;
                return (
                  <li key={act.id} role="option" aria-selected={isActive} data-index={i}>
                    <CommandPaletteActionItem
                      item={act}
                      isActive={isActive}
                      onHover={() => setActiveIndex(i)}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- CommandPalette`
Expected: PASS (all existing CommandPalette tests plus the 6 new ones)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/CommandPalette.tsx apps/desktop/src/components/organisms/CommandPalette.test.tsx
git commit -m "feat(desktop): wire Session output search into CommandPalette"
```

---

### Task 10: Full verification pass

**Files:** none (verification only)

- [ ] **Step 1: Run the full backend test suite**

Run: `pnpm --filter @atelier/backend test`
Expected: PASS, no regressions

- [ ] **Step 2: Run the full shared test suite**

Run: `pnpm --filter @atelier/shared test`
Expected: PASS, no regressions

- [ ] **Step 3: Run the full desktop test suite**

Run: `pnpm --filter @atelier/desktop test`
Expected: PASS, no regressions

- [ ] **Step 4: Typecheck all packages**

Run: `pnpm -r typecheck`
Expected: no errors (in particular, confirms `@atelier/shared`'s new exports and `search_vector`'s raw-SQL row typing in `sessionSearch.ts` are consistent)

- [ ] **Step 5: Manual smoke check (requires a running backend + Postgres)**

1. Start the backend (`pnpm dev` from `apps/backend/`) with migrations applied (`pnpm db:migrate`).
2. Start the desktop app (`pnpm tauri:dev` from `apps/desktop/`).
3. Launch an agent/terminal session in a workspace, type some distinctive text into it (e.g. run `echo atelier-search-canary-12345`).
4. Wait ~2 seconds (past the ingest flush interval), open the Command Palette, type `atelier-search-canary`.
5. Confirm a "Session output" result appears with a snippet, and clicking it focuses that pane.
6. Stop the backend, reopen the Command Palette, type a 3+ character query — confirm the category shows the disabled hint instead of erroring.

- [ ] **Step 6: Update docs/architecture.md**

Add a short note to the pty_events section of `docs/architecture.md` describing the new `sessions.search_text`/`search_vector` columns and `GET /sessions/search`, matching this plan's design (see `docs/superpowers/specs/2026-07-17-session-output-full-text-search-design.md`).

- [ ] **Step 7: Commit any docs changes**

```bash
git add docs/architecture.md
git commit -m "docs(architecture): document session-output full-text search"
```
