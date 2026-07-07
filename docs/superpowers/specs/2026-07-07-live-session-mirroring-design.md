# Live session mirroring (view-only) — design

## Goal

A second desktop client with the same workspace open can watch another live
session's terminal output in real time, view-only, discovered automatically
from the workspace's session list. This closes the loop on backend
"centralization" for sessions: today the backend only archives PTY output
write-only (`PtyStreamer` → `/sessions/:id/stream` → `ptyEvents` table); this
adds a read path.

Fan-out uses Postgres LISTEN/NOTIFY rather than an in-process broadcast map,
so it stays correct if the backend ever runs as multiple replicas (the
2.0.0+ k8s/CNPG target) — a watcher connected to one backend process still
gets notified about a chunk ingested through a different process.

## Non-goals

- Input from watchers (shared control). Watch mode is view-only; the owning
  desktop is the sole driver of the PTY.
- Auth. The backend has none today (confirmed in `app.ts` — CORS only, no
  auth middleware). Watch mode doesn't newly expose anything a REST
  transcript fetch didn't already expose, but the gap becomes more visible.
  Out of scope for this spec.
- Any k8s/CNPG manifests. No cluster exists yet; the CNPG operational notes
  below are for whoever writes that YAML later.

## Architecture

### Backend

- **`pg-listen` dependency** added to `apps/backend`. One dedicated listener
  is created at app bootstrap (`buildApp`) and torn down via a Fastify
  `onClose` hook. It is lazily created (not opened at module import time) so
  existing route unit tests that `vi.mock("../db/client.js")` are
  unaffected.
- **Channel `pty_session_events`**, JSON payload:
  - `{ sessionId, kind: "chunk", eventId }`
  - `{ sessionId, kind: "closed" }`
- **`ws/pty-ingest.ts`**: the chunk insert and the `NOTIFY` are wrapped in a
  single `db.transaction(...)` so a notify is never sent for a row that
  didn't actually commit.
- **`routes/sessions.ts`** close handler (`PATCH /sessions/:id/close`):
  after the `exitedAt` update, `NOTIFY` with `kind: "closed"`.
- **New `ws/broadcast.ts`**: a process-local `Map<sessionId, Set<WebSocket>>`
  of watcher sockets. The `pg-listen` notification handler is the *only*
  thing that publishes into it:
  - `chunk` → fetch the `ptyEvents` row by `eventId`, forward `{ts, data}`
    to every local watcher socket for that `sessionId`.
  - `closed` → send a final `{type: "closed"}` frame to local watchers,
    close their sockets, remove the map entry.
- **New WS route `GET /sessions/:id/watch`**: validates the session exists,
  sends the transcript backlog (same query `GET /sessions/:id/transcript`
  already runs), then registers the socket into `broadcast`'s map. On
  socket close, deregister it.

NOTIFY payloads stay small (`sessionId` + `eventId`, not the raw chunk) —
Postgres caps a NOTIFY payload at 8000 bytes, and a full 4096-byte PTY read
base64-encoded (~5.5KB with JSON envelope) would leave little margin.
Keeping the payload small also means the listening process always reads the
committed row from the DB rather than trusting data carried in the
notification.

### Shared package (`packages/shared`)

New types for the watch-channel frame shapes, so frontend and backend don't
redefine them independently:
- Backlog message: array of `{ts, data}` (same shape as existing
  `PtyEventSchema`/`PtyChunkSchema` data).
- Live-chunk message: `{ts, data}` (reuses `PtyChunkSchema`).
- Closed message: `{type: "closed"}`.

### Frontend

- **`usePtyWatch`** hook (new, parallel to `usePtySession`, considerably
  smaller): opens `${wsUrl}/sessions/:id/watch`, writes the backlog into
  xterm on connect, then live frames as they arrive. No `term.onData`
  wiring (view-only), no resize forwarding — a watcher doesn't own PTY
  sizing.
- Session list: a session with `exitedAt === null` is live — this is a
  client-side filter on the existing `GET /workspaces/:workspaceId/sessions`
  response, no new REST endpoint needed. Sessions not owned by the current
  pane instance get a "Watch" affordance instead of (or alongside) "Launch".
- Watch-mode terminal pane sets xterm read-only (`disableStdin`) and shows a
  "watching" indicator; on receiving the `closed` frame it prints
  `[session ended]`, mirroring the existing local-exit message in
  `usePtySession`.

## Error handling / edge cases

- **Backend restart** clears the in-memory watcher map. Watchers simply
  need to reconnect `/sessions/:id/watch` (standard WS reconnect handling
  on the frontend) — no special-casing needed since the map is purely a
  local-process cache of "who's currently subscribed."
- **LISTEN connection drop** (network blip, or a CNPG failover once that
  exists): `pg-listen` handles reconnect-with-backoff and re-issuing
  `LISTEN` automatically. Until it reconnects, watchers on that process
  simply stop receiving new frames — no crash, no duplicate frames on
  reconnect (fresh `LISTEN` only sees future notifications).
- **Owner disconnects uncleanly** (crash, network loss) without the
  `PATCH /close` ever firing: watchers just stop receiving new frames; the
  session row never gets `exitedAt` set until/unless the owner reconnects
  and closes it properly. This matches the existing (pre-watch) behavior of
  `ptyEvents` archival — not a new failure mode introduced by this feature.

## CNPG operational note (deploy-time, not implemented here)

When this backend eventually runs against a CNPG-managed Postgres cluster:
- The `pg-listen` connection must target the cluster's `-rw` Service.
  Physical replicas (`-ro`/`-r`) cannot relay `NOTIFY` events issued on the
  primary — this is core Postgres replication behavior, not CNPG-specific.
- If a CNPG `Pooler` (PgBouncer) sits in front of this connection, it must
  run `poolMode: session` for it. Transaction-mode pooling can hand a
  client's `LISTEN` a different server connection between events, so it
  effectively stops delivering silently.

No CNPG manifests exist yet in this repo, so nothing to change today — this
is a flag for whoever writes the `Cluster`/`Pooler` YAML later.

## Testing

- `ws/broadcast.ts`: unit tests for subscribe/publish/unsubscribe/close-all
  against a fake `WebSocket`.
- `ws/pty-ingest.ts`: extend existing tests to assert `NOTIFY` is issued
  (via a mocked `db.transaction`) alongside the insert.
- `routes/sessions.ts` close handler: assert `NOTIFY` with `kind: "closed"`
  is issued after the update.
- `routes/pty-watch.ts` (new): unit tests mocking `db` and `broadcast`,
  covering backlog-then-live-frame ordering and 404 on unknown session.
- Frontend `usePtyWatch`: unit tests mirroring the existing
  `usePtySession.test.tsx` / `ptyStreaming.test.ts` patterns — mock
  `WebSocket`, assert backlog write order and no `term.onData` listener is
  attached.
