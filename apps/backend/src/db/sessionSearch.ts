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
    WITH q AS (SELECT plainto_tsquery('simple', ${query}) AS tsq)
    SELECT
      "id" AS "sessionId",
      "workspace_id" AS "workspaceId",
      ts_headline('simple', "search_text", q.tsq, 'StartSel=, StopSel=, MaxWords=15, MinWords=5') AS "snippet"
    FROM "sessions", q
    WHERE "search_vector" @@ q.tsq
    ORDER BY ts_rank("search_vector", q.tsq) DESC
    LIMIT 20
  `);
  return (result as unknown as { rows: SessionSearchResult[] }).rows;
}
