# Full-text search across session output

GitLab issue #136.

## Problem

The Sidebar (`apps/desktop/src/components/Sidebar.tsx:54-65`) and
`CommandPalette` (`apps/desktop/src/components/organisms/CommandPalette.tsx:53-96`)
only filter by workspace `name`/`folder` substring match. There is no way
to search the actual terminal output of sessions.

Two data sources already exist, neither indexed:

- Local flat-file scrollback per pane (`apps/desktop/src-tauri/src/commands/scrollback.rs`),
  offline-capable but machine-local only, no ANSI stripping.
- `pty_events` in Postgres (`apps/backend/src/db/schema.ts:51-56`), actively
  fed by a live WebSocket ingest route (`apps/backend/src/ws/pty-ingest.ts`)
  whenever the desktop app has a backend configured
  (`apps/desktop/src/lib/ptyStreaming.ts:23-64`), and already exposed
  read-only via `GET /sessions/:id/transcript`
  (`apps/backend/src/routes/sessions.ts:61-64`). No search index or
  cross-session query exists on top of it.

This feature searches the backend `pty_events` data. Local-only usage
(no backend configured) keeps working as today; the search entry point is
simply unavailable to it.

## Backend changes

### Schema

Add to `sessions` (`apps/backend/src/db/schema.ts`):

- `searchText: text("search_text").notNull().default("")` — cleaned
  (ANSI-stripped) running transcript text for the session.
- A generated `tsvector` column derived from `searchText`
  (`to_tsvector('simple', search_text)`), with a GIN index. Postgres
  generated columns keep the vector in sync automatically on every
  `search_text` update — no separate reindex step in application code.

New Drizzle migration for both.

### Ingest: ANSI stripping + batched append

`apps/backend/src/ws/pty-ingest.ts` currently appends each incoming frame's
raw bytes straight to `pty_events`. Add, alongside that:

- A small ANSI-stripping helper (new file, e.g.
  `apps/backend/src/lib/stripAnsi.ts`) that decodes the frame and removes
  ANSI/control escape sequences, returning plain text.
- An in-memory per-session text buffer inside the ingest handler's
  connection scope. Each incoming frame's stripped text is appended to the
  buffer for its `sessionId`.
- A flush timer per active connection: every ~1.5s, or immediately if the
  buffer exceeds a size threshold (e.g. 8 KB), whichever comes first, flush
  by running `UPDATE sessions SET search_text = search_text || $1 WHERE id
  = $2` with the buffered text, then clear the buffer.
- On connection close (session end), flush any remaining buffered text
  before returning.

Rationale: PTY output can arrive in a high-frequency stream of small
writes; appending to the DB (and implicitly regenerating the tsvector) on
every single frame would be excessive write amplification. Batching bounds
the write rate independent of how chatty the terminal is.

Aggregating per-session (rather than indexing each `pty_events` row
independently) also avoids missing matches for search terms that happen to
straddle two frame boundaries (e.g. `"functi"` + `"on"` arriving as
separate writes).

### Search route

New route, `apps/backend/src/routes/sessions.ts`:

`GET /sessions/search?q=<term>`

- First query-param GET in the codebase (existing routes use
  `POST .../list` with a body-parsed Zod schema, e.g.
  `apps/backend/src/routes/tickets.ts`). Use Fastify's `Querystring`
  generic and parse `req.query` with a small Zod schema (`{ q: string
  }`, min length e.g. 2).
- Query: `plainto_tsquery('simple', q)` matched against the generated
  tsvector column, ranked with `ts_rank`, capped (e.g. top 20 results).
- For each match, include a snippet via `ts_headline('simple',
  search_text, plainto_tsquery(...))`.
- Response shape: array of `{ sessionId, workspaceId, snippet }`.

## Desktop changes

### Gating

`CommandPalette.tsx` reads `useBackend((s) => s.online)`
(`apps/desktop/src/store/backend.ts`) to decide the state of a new result
category, "Session output":

- `online === true`: an active search input/category — typing 3+
  characters debounces (~250ms) a call to a new `searchSessionOutput(q)`
  method added to `backendClient.ts`
  (`apps/desktop/src/lib/backendClient.ts:58-95`, following the existing
  typed-method pattern), wrapped in `try { } catch { }` per the existing
  best-effort convention (`apps/desktop/src/lib/ptyStreaming.ts:36-44`) —
  a request failure simply yields no results for this category, no error
  UI.
- `online === false`: category shown, disabled, with a static hint
  ("Configure a backend to search session output").

### Result filtering + navigation

Backend results reference sessions by `sessionId`/`workspaceId` regardless
of whether that session is still running. There is no historical
transcript viewer in the UI. Cross-reference results against the current
workspace layouts in `apps/desktop/src/store/workspaces.ts`
(`layouts: Record<workspaceId, WorkspaceLayout>`, panes carrying session
info) and keep only matches whose session corresponds to a pane that is
currently open. Discard the rest. Clicking a result focuses that pane
(reusing whatever existing focus-pane action the palette already uses for
workspace/session results).

## Testing

- `stripAnsi.test.ts`: escape sequences, partial/split sequences across
  chunk boundaries, unicode content, empty input.
- `pty-ingest.test.ts`: buffer accumulates across multiple frames for the
  same session; flush fires on the size threshold and on the timer
  (fake timers); flush happens on connection close with a non-empty
  buffer; no flush call when the buffer is empty.
- `sessions.test.ts` (backend route): query building against a seeded
  `search_text`, result ranking/snippet shape, empty-query validation
  rejection.
- `CommandPalette.test.tsx`: renders the new category disabled with hint
  when `online` is false; debounced query firing when `online` is true;
  results outside currently-open panes are filtered out; clicking a result
  focuses the corresponding pane.

## Out of scope

- No search over local scrollback files (`scrollback.rs`) — backend-only,
  per the earlier design decision to keep this to one search path.
- No historical/closed-session transcript viewing — matches on closed
  sessions are simply not shown, not a new read-only detail view.
- No cross-machine/session filters (date range, workspace picker) beyond
  what the Command Palette already provides — this issue is scoped to
  making session output searchable at all, not building a dedicated search
  UI.
