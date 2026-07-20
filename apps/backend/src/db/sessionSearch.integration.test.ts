import { describe, it, expect, beforeAll, afterAll } from "vitest";

// Real-Postgres integration test — never runs as part of `pnpm test` /
// `vitest run` (excluded in vitest.config.ts) or the default CI `unit:backend`
// job. Invoke manually against a running Postgres:
//
//   docker run -d --name atelier-pg -e POSTGRES_USER=atelier \
//     -e POSTGRES_PASSWORD=atelier -e POSTGRES_DB=atelier -p 5432:5432 postgres:15-alpine
//   DATABASE_URL=postgresql://atelier:atelier@localhost:5432/atelier \
//     pnpm --filter @atelier/backend test:integration
//
// or via the `integration:backend` GitLab CI job, which provisions its own
// postgres:15-alpine service.
//
// Every other test for this feature (sessionSearch.test.ts, pty-ingest.test.ts,
// sessions.test.ts, backendClient.test.ts, CommandPalette.test.tsx) mocks the
// layer beneath it, so nothing else exercises the actual SQL — in particular
// the empty StartSel=/StopSel= option value passed to ts_headline(), and the
// right(...) truncation in appendSearchText's raw SQL fragment; if Postgres
// rejected either, the feature would break at runtime while every mocked
// test stayed green.
describe.skipIf(!process.env.DATABASE_URL)("db/sessionSearch (real Postgres)", () => {
  let workspaceId: string;
  const sessionIds: string[] = [];

  let db: (typeof import("./client.js"))["db"];
  let pool: (typeof import("./client.js"))["pool"];
  let searchSessions: (typeof import("./sessionSearch.js"))["searchSessions"];
  let appendSearchText: (typeof import("./sessionSearch.js"))["appendSearchText"];

  beforeAll(async () => {
    const { runMigrations } = await import("./migrate.js");
    await runMigrations();

    ({ db, pool } = await import("./client.js"));
    ({ searchSessions, appendSearchText } = await import("./sessionSearch.js"));
    const { workspaces, sessions } = await import("./schema.js");

    const [workspace] = await db
      .insert(workspaces)
      .values({ name: "integration-test-workspace", folder: "/tmp/integration-test", agentId: "claude" })
      .returning({ id: workspaces.id });
    workspaceId = workspace.id;

    const [matching] = await db
      .insert(sessions)
      .values({
        workspaceId,
        searchText: "the quick brown fox jumps over the lazy dog near the riverbank",
      })
      .returning({ id: sessions.id });
    sessionIds.push(matching.id);

    const [nonMatching] = await db
      .insert(sessions)
      .values({
        workspaceId,
        searchText: "completely unrelated content about something else entirely",
      })
      .returning({ id: sessions.id });
    sessionIds.push(nonMatching.id);

    const [appended] = await db
      .insert(sessions)
      .values({ workspaceId, searchText: "" })
      .returning({ id: sessions.id });
    sessionIds.push(appended.id);
  });

  afterAll(async () => {
    const { workspaces } = await import("./schema.js");
    const { eq } = await import("drizzle-orm");
    if (workspaceId) {
      // cascades to sessions (sessions.workspaceId has onDelete: "cascade")
      await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    }
    await pool.end();
  });

  it("matches a seeded session on its search_text and returns a plain-text snippet", async () => {
    const results = await searchSessions("fox");

    const match = results.find((r) => r.sessionId === sessionIds[0]);
    expect(match).toBeDefined();
    expect(match?.workspaceId).toBe(workspaceId);
    expect(match?.snippet).toMatch(/fox/);
    // ts_headline with StartSel=/StopSel= empty must not throw and must not
    // wrap matches in markup — snippet has to be safe to render as plain text.
    expect(match?.snippet).not.toMatch(/[<>]/);
  });

  it("excludes sessions whose search_text doesn't match the query", async () => {
    const results = await searchSessions("fox");

    expect(results.some((r) => r.sessionId === sessionIds[1])).toBe(false);
  });

  it("returns no rows for a query with no matches", async () => {
    const results = await searchSessions("xyznomatchxyz");

    expect(results.some((r) => sessionIds.includes(r.sessionId))).toBe(false);
  });

  it("appendSearchText's raw right(...) SQL makes newly appended text searchable via the generated search_vector column", async () => {
    await appendSearchText(sessionIds[2], "a peculiar zebra crossing a mountain pass");

    const results = await searchSessions("zebra");

    const match = results.find((r) => r.sessionId === sessionIds[2]);
    expect(match).toBeDefined();
    expect(match?.snippet).toMatch(/zebra/);
  });
});
