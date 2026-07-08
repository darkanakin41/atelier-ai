# Web Session Viewer — Design

**Goal:** A standalone browser app (`apps/web`) that lets you browse workspaces, browse their sessions, and either watch a live session's terminal output in real time or replay a finished session's transcript. Read-only — no input, no auth, dev-server only for now.

**Context:** Live session mirroring (Postgres LISTEN/NOTIFY fan-out, watcher registry, `GET /sessions/:id/watch`) already exists on `main` — it shipped as a desktop-only feature (`WatchPopover`, `usePtyWatch`, a `"watch"` pane kind) via `feat: live session mirroring (watch a session in real time)`. This design adds a *second*, browser-based client on top of the same backend route. **No backend changes are required** — `GET /sessions/:id/watch`, `GET /workspaces`, `GET /workspaces/:id/sessions`, `GET /sessions/:id/transcript`, and `PtyWatchMessageSchema` (in `@atelier/shared`) are consumed as-is.

## Architecture

```
apps/backend (already shipped, untouched):
  GET /workspaces
  GET /workspaces/:workspaceId/sessions
  GET /sessions/:id/transcript
  GET /sessions/:id/watch  (WS: sends {type:"backlog",events}, then {type:"chunk",...} / {type:"closed"})

apps/web (new):
  lib/backendClient.ts  — native-fetch client (workspaces, sessions, transcript)
  lib/ptyWatch.ts       — fromBase64 + PtyWatcher (WS client for /sessions/:id/watch)
  components/Terminal.tsx — read-only xterm.js wrapper
  components/WorkspaceList.tsx → components/SessionList.tsx → components/SessionView.tsx
  App.tsx — client-side view-state routing across the three screens
```

A session's `exitedAt` field (already on `Session` from `@atelier/shared`) tells `SessionView` whether to fetch-and-replay a transcript once, or open a live watch socket.

## Reference: existing backend contracts this consumes

- `GET /workspaces` → `Workspace[]`
- `GET /workspaces/:workspaceId/sessions` → `Session[]` (`{id, workspaceId, startedAt, exitedAt, exitCode}`)
- `GET /sessions/:id/transcript` → `{ts: string, data: string}[]` (base64-encoded chunks, ordered by `ts`)
- `GET /sessions/:id/watch` (WebSocket) → sends one `{type:"backlog", events: {ts,data}[]}` frame, then any number of `{type:"chunk", ts, data}` frames, then optionally `{type:"closed"}` before the socket closes. Validated against `PtyWatchMessageSchema` from `@atelier/shared` (`packages/shared/src/types/pty.ts`) — note the schema only recognizes `ts`/`data`/`type`; the actual `chunk` wire frame also carries an internal `eventId` used server-side for dedup, but `.parse` strips unknown keys, so the client never sees or needs it.

The desktop app's `apps/desktop/src/lib/ptyStreaming.ts` (`PtyWatcher`, `fromBase64`) and `usePtyWatch.ts` are the reference implementation for the watch-socket protocol — the web app's `lib/ptyWatch.ts` follows the same message handling (backlog → write each event in order, chunk → write, closed → mark ended) but is a plain WebSocket client taking a full URL directly, since the web app has no Tauri `useBackend` store to read a base URL from.

## Web app (`apps/web`, new package)

**Stack:** React 19 + Vite + TypeScript + Tailwind v4 (via `@tailwindcss/vite`), no shadcn/radix — this is a small internal viewer with three screens, not a design-system surface, so a bare Tailwind setup is enough (avoids reproducing the desktop's full component library for no consumer). `@xterm/xterm` + `@xterm/addon-fit` for terminal rendering, read-only (no `onData`, no `disableStdin` toggling needed since there's never input).

**`lib/backendClient.ts`:** a small client using native `fetch` (the desktop's `backendClient.ts` is built on `@tauri-apps/plugin-http`, unavailable in a browser, so this isn't sharable — a parallel ~20-line file, not duplicated business logic). Exposes `getWorkspaces()`, `getSessions(workspaceId)`, `getTranscript(sessionId)`, typed against `@atelier/shared`'s `Workspace`/`Session` types. Base URL comes from `import.meta.env.VITE_BACKEND_URL ?? "http://localhost:3000"` (matches the desktop's `DEFAULT_URL`).

**`lib/ptyWatch.ts`:** `fromBase64(base64: string): Uint8Array` (byte-for-byte port of the desktop's) and a `PtyWatcher` class: `connect(wsUrl: string, onMessage: (raw: string) => void, onClose?: () => void): Promise<void>` and `close(): void` — same shape as the desktop's `PtyWatcher.connect`/`close`, minus the `useBackend` lookup (the caller builds the full `ws://…/sessions/:id/watch` URL from the same base URL `backendClient` uses).

**Views (three, client-side view-state — no router dependency, a small `useState`-based screen stack is enough for three screens and avoids adding `react-router` for no real routing need):**
1. **`WorkspaceList`** — `GET /workspaces`, click → selects a workspace.
2. **`SessionList`** — `GET /workspaces/:id/sessions`; sessions with `exitedAt === null` are marked "live" and sorted first; click → selects a session. Back button returns to `WorkspaceList`.
3. **`SessionView`** — branches on the selected session's `exitedAt`:
   - **Exited:** one-shot `getTranscript(id)`, decode+write each event into the terminal on mount, no WebSocket.
   - **Live:** builds `ws://<backend host>/sessions/:id/watch` and uses `PtyWatcher`; backlog events are written in order on connect, then chunks stream in as they arrive; a `"closed"` message appends a `[session ended]` line (matches the desktop's `usePtyWatch` convention) — no reconnect, no flip to replay (the full transcript is already in the terminal buffer at that point).
   Back button returns to `SessionList`.

**Auth:** none — matches the backend's current no-auth state everywhere. Explicitly out of scope, not a regression introduced here.

**Hosting:** dev-server only (`pnpm --filter @atelier/web dev`). No production build/serve story in this spec.

## Testing

- `lib/backendClient.ts` — unit tests with mocked global `fetch`: each method builds the right URL/method and returns parsed JSON; a non-ok response throws.
- `lib/ptyWatch.ts` — unit tests with a mocked `WebSocket` global (same pattern as `apps/desktop/src/lib/ptyStreaming.test.ts`): `connect` resolves on open, invokes `onMessage` per frame, `onClose` fires on an unexpected close but not after a deliberate `close()`; `fromBase64` round-trips.
- `components/Terminal.tsx` — a thin wrapper test mocking `@xterm/xterm`/`@xterm/addon-fit` (same mocking pattern as the desktop's `Terminal.test.tsx`), asserting `write` is called with decoded bytes and the terminal is disposed on unmount.
- `components/WorkspaceList.tsx`, `SessionList.tsx` — render + interaction tests with `@testing-library/react`, mocking `backendClient`: list rendering, empty state, click → callback invoked with the right id, live-vs-exited badge/sort order in `SessionList`.
- `components/SessionView.tsx` — mocks both `backendClient.getTranscript` and `PtyWatcher`; asserts the exited path calls `getTranscript` and never opens a socket, and the live path calls `PtyWatcher.connect` and never calls `getTranscript`.

## Out of scope

- Any backend change — the watch/transcript/session-list routes already exist and are untouched.
- Auth/access control.
- Production build/deploy of `apps/web`.
- Session input/control from the web app (strictly view-only, matching the existing mirroring feature's intent).
- Routing via URL (browser back/forward, deep links) — the three-screen stack is in-memory state only.
