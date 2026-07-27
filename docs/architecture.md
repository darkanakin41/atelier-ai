# Architecture

How Atelier is wired together. Update this file whenever the structure changes.

## Stack

- Tauri 2 (Rust) on the desktop side
- React 19 + TypeScript + Vite on the frontend
- Tailwind v4 + shadcn/ui (radix-nova preset, neutral base)
- xterm.js (WebGL renderer) for the terminal
- `portable-pty` for spawning/streaming the agent process
- Zustand for state
- Node.js + Fastify + Drizzle ORM on the backend
- PostgreSQL for backend storage
- pnpm 11 for packages (monorepo: `apps/*` + `packages/*`)

## Monorepo layout

| Package | Path | Role |
| --- | --- | --- |
| `@atelier/desktop` | `apps/desktop/` | Tauri 2 + React desktop app |
| `@atelier/web` | `apps/web/` | Vite + React 19 browser client (no Tauri), mirrors the desktop UI (SessionList, SessionView, Terminal, WorkspaceList) against the backend — evaluating whether a web client makes sense alongside native |
| `@atelier/backend` | `apps/backend/` | Fastify REST + WebSocket storage service |
| `@atelier/shared` | `packages/shared/` | TypeScript types + Zod schemas shared by desktop and backend |

## Where things live

| Concern | Path |
| --- | --- |
| Atoms (primitives, ShadCN wrappers) | `apps/desktop/src/components/atoms/` |
| Molecules (small atom compositions) | `apps/desktop/src/components/molecules/` |
| Organisms (self-contained UI blocks) | `apps/desktop/src/components/organisms/` |
| Templates (page-level layouts) | `apps/desktop/src/components/templates/` |
| Zustand stores | `apps/desktop/src/store/` |
| Utility helpers (cn, etc.) | `apps/desktop/src/lib/` |
| Tauri commands + plugin registration | `apps/desktop/src-tauri/src/lib.rs` |
| Rust deps | `apps/desktop/src-tauri/Cargo.toml` |
| Permission grants | `apps/desktop/src-tauri/capabilities/default.json` |
| Agent definitions | `apps/desktop/src/lib/agents.ts` (the `AGENTS` map) |
| Workspace persistence | `apps/desktop/src/store/workspaces.ts` |
| Backend routes | `apps/backend/src/routes/` |
| Backend DB schema | `apps/backend/src/db/schema.ts` |
| Shared types + schemas | `packages/shared/src/types/` |
| SSH connection + remote fs | `apps/desktop/src-tauri/src/commands/ssh.rs`, `commands::remote_file` |
| Agent status hooks (install/uninstall) | `apps/desktop/src-tauri/src/commands/status_hooks.rs` |
| Agent status watch (local file + remote SSH poll) | `apps/desktop/src-tauri/src/commands/status_watch.rs`, `apps/desktop/src/lib/statusTransport.ts` |
| Status-event schema | `packages/shared/src/types/statusEvent.ts` |
| Deterministic backend session id (ptyId → UUID) | `apps/desktop/src/lib/ptyBackendSessionId.ts` |
| Local status-event backend push | `apps/desktop/src/lib/statusEventBackendPush.ts` |

## High-level

```mermaid
flowchart LR
    subgraph Desktop [Desktop — Tauri 2]
        subgraph Frontend [React + Vite]
            UI[Sidebar / Dialogs / Settings]
            WS[useWorkspaces store]
            SET[useSettings store]
            BE[useBackend store]
            Term[Terminal]
        end

        subgraph Rust [Tauri / Rust]
            PTY[PTY commands\npty_start/attach/write/resize/kill]
            Map[HashMap&lt;id, PtySession&gt;]
            Reader[reader thread per id]
        end
    end

    subgraph Backend [Backend — Node.js / Fastify]
        REST[REST\n/workspaces · /sessions · /preferences]
        WSIngest[WS\n/sessions/:id/stream]
        DB[(PostgreSQL\nworkspaces · sessions\npty_events · preferences)]
    end

    UI --> WS
    UI --> SET
    WS <-->|HTTP + local cache fallback| REST
    SET <-->|GET/PUT /preferences| REST
    BE -->|health probe| REST
    Term -- invoke --> PTY
    PTY --> Map
    Map <--> Child[Agent process]
    Map --> Reader
    Reader -- raw bytes (per-session channel) --> Term
    Term -->|PtyStreamer WS| WSIngest
    WSIngest --> DB
    REST --> DB
```

## Components

### Desktop frontend (`apps/desktop/src/`)

| File | Role |
| --- | --- |
| `App.tsx` | Top-level shell. Loads backend URL, workspace list, and settings on mount; starts 30 s connectivity probe. Renders the launcher page or active workspace panes. |
| `components/organisms/Sidebar.tsx` | Workspace list, active-state indicator, rename/delete. |
| `components/organisms/NewWorkspacePage.tsx` | Launcher: creation form + recent workspaces. Shown when `activeId` is undefined. |
| `components/organisms/SettingsModal.tsx` | Settings dialog: terminal font size, default agent, backend URL input + connection status. |
| `components/RemoteFolderPicker.tsx` | Editable path bar + directory listing via `remote_ls`. |
| `components/SessionPane.tsx` | Single pane: slim header (split right/down, fullscreen toggle, reset-with-confirm, export, close) + `Terminal`. A draggable + droppable leaf via `@dnd-kit/core`: dropping on another pane's edge (top/bottom/left/right) splits in that direction regardless of the target's current axis, dropping on its center swaps the two panes, and a live `PaneDropZone` overlay previews the landing zone (`lib/dropZone.ts` computes the zone, `lib/paneTree.ts`'s `dropLeaf` performs the tree mutation). |
| `components/Terminal.tsx` | xterm.js host scoped to a `sessionId`. Receives raw output bytes over a per-session channel; `pty-exit` is filtered by id. Creates a `PtyStreamer` for transcript forwarding. |
| `store/workspaces.ts` | Zustand store: workspace CRUD against the backend REST API; tauri-plugin-store as local cache; `pendingSync` queue for offline mutations. |
| `store/backend.ts` | Backend URL (persisted in `config.json`), `online` flag, `BackendClient` instance, 30 s health probe. |
| `store/settings.ts` | Terminal font size, terminal theme, + default agent; loaded from tauri-plugin-store and merged with backend preferences on startup; `workspace.default_agent` synced to backend on change. |
| `lib/terminalThemes.ts` | Curated xterm `ITheme` palettes (`TERMINAL_THEMES`) + `getTerminalTheme(id)` with default fallback; selected via `settings.terminalTheme`, applied live in `Terminal`. |
| `lib/backendClient.ts` | Typed HTTP client (`makeBackendClient`). Requests go through `@tauri-apps/plugin-http` (`fetch` proxied via Rust) so the browser same-origin policy / CORS does not apply to the WebView — this is what lets the app reach a remote backend on a different origin. All requests use `AbortSignal.timeout(5000)`; throws on non-ok; 204 → `undefined`. |
| `lib/ptyStreaming.ts` | `PtyStreamer` class: POST session → open WS → forward PTY chunks as `{ ts, data: base64 }`; PATCH session closed on exit. All operations best-effort (no-op if offline). |
| `lib/usePtySession.ts` | React hook: tries `pty_attach` first (reattach to an already-running session, e.g. after a background-unmount), falling back to `pty_start` with a per-session byte `Channel` for output; wires the `pty-exit` event; drives `PtyStreamer`. |
| `lib/rendererPool.ts` | `RendererPool`: bounds live WebGL contexts. Visible panes acquire a pooled `WebglAddon` (≤ cap, LRU by focus recency); hidden panes release theirs. Pure bookkeeping; attach/dispose injected as callbacks. |
| `lib/copyMode.ts` | Pure keyboard copy-mode state machine: `enterCopyMode`, `reduceCopyMode` (hjkl/arrows, `g`/`G`, `0`/`$`, visual `v`, `y`, exit), `mapCopyKey`, `selectionRange`. `Terminal` maps the cursor cell to xterm buffer coords and renders it via `term.select()`. |
| `lib/agents.ts` | `AGENTS` map + `buildCommand(agentId, folder, remoteHost?)`. |
| `components/ui/*` | shadcn primitives. |
| `lib/utils.ts` | `cn` helper. |

Preview-grab markup (Milestone E): after grabbing an element in the preview pane,
`GrabConfirmationSheet` can annotate the captured crop before it is delivered.
`lib/markupShapes.ts` defines the three shapes (rect, arrow, freehand), the single
`MARKUP_STROKE` styling both renderers share, and the SVG path builder;
`lib/useMarkupEditor.ts` owns the editing state (the *sheet* calls it, so it can read
`shapes` for export); `MarkupToolbar` + `ScreenshotMarkupCanvas` are the tool row and the
SVG drawing surface; `lib/compositeMarkup.ts` replays the shapes onto a canvas to burn them
into the PNG. Two things are load-bearing:

- **One compositing path.** Save Screenshot, Copy Image, Copy and Attach all resolve their
  bytes through the sheet's `annotatedForDelivery`, so they can never disagree. With no
  shapes it returns the crop untouched (no re-encode). With shapes it re-runs
  `BrowserGrabScreenshotSchema` against a **recomputed** `byteSize` — `toDataURL`
  re-encodes from RGBA and can push a crop that fitted `GRAB_BUDGET.maxScreenshotBytes`
  past it. Over budget errors and delivers the raw crop; there is deliberately no
  downscale, lower-quality re-encode, or dropping of marks to make it fit. Because that
  banner describes the payload just delivered, the sheet — not `PreviewPaneBody` — decides
  when a stale banner is cleared.
- **No height cap while annotating.** The overlay maps pointer coordinates through the
  `<img>`'s bounding rect, which only matches the `<svg>`'s while the image is free to take
  its natural aspect ratio. That is why the collapsed preview's `max-h-48` is dropped (and
  the sheet widened to `sm:max-w-2xl`) rather than kept, when Annotate is on. The collapsed
  preview shows the raw crop while the marks it hides are still exported, so the toggle reads
  `Annotate (N)` once marks exist — that count is what keeps the collapsed state honest.

### Desktop backend (`apps/desktop/src-tauri/`)

| File | Role |
| --- | --- |
| `src/lib.rs` | Tauri builder, plugin registration, PTY commands keyed by session id, reader threads. |
| `Cargo.toml` | Rust deps. |
| `capabilities/default.json` | Permissions granted to the main window. |

Account-detection commands (`src/commands/claude_account.rs`):

- `read_local_claude_account` / `read_remote_claude_account(host)` — report the
  logged-in Claude account for a machine by reading `oauthAccount`
  (email / organization / display name) from `~/.claude.json` and parsing it with
  `serde_json`. Local reads the file directly; remote streams it over the
  encrypted SSH channel (`cat`) and runs the **same** parser — robust to
  pretty-printed JSON, which a hand-rolled grep was not. Each resolves to `ok` /
  `not_logged_in` / `not_installed`, or the remote command errors on connection
  failure.

- `read_local_usage` / `read_remote_usage(host)` — Claude usage for a machine,
  parsed from `~/.claude/projects/**/*.jsonl` with `serde_json` into day×model
  token/session buckets (`commands/usage.rs`). A persisted per-file `(size,mtime)`
  cache (`UsageCache` managed state → `app_data_dir/usage-cache.json`) means each
  refresh only transfers/parses changed files: remote lists metadata via `find
  -printf`, then `cat`s only stale files (marker-delimited) in one SSH round trip.

- `read_local_rate_limits` / `read_remote_rate_limits(host)` — real Claude
  rate-limit windows (`commands/rate_limits.rs`), read from the undocumented
  `/api/oauth/usage` endpoint the Claude Code CLI itself calls. The OAuth
  access token is read from `~/.claude/.credentials.json` (local: directly;
  remote: streamed over SSH via the same `cat`+marker helpers as
  `commands/usage.rs`), but the actual HTTP request is always made from the
  local machine — auth is by bearer token, not source IP, so a remote-sourced
  token works identically to a local one and no outbound call is needed from
  the remote host. Degrades to a typed `Unavailable { reason }` (never a hard
  error) on a missing/API-key-only token, a network failure, or a non-2xx/
  malformed response, since the endpoint is unversioned and can change without
  notice. Feeds `useUsageWarning` (prefers this over the peak-day heuristic
  when available) and a per-machine badge in `UsageTab`.

Grab-screenshot delivery (`src/commands/fs.rs`):

- `write_atelier_binary_file(folder, rel_path, base64_data)` /
  `remote_write_atelier_binary_file(host, …)` — write a preview-grab screenshot
  into `<folder>/.atelier/screenshots/` so the Attach markdown can point the
  agent at a real file. Both return the workspace-relative path actually
  written: an existing name gains a `-2`/`-3` suffix rather than being
  overwritten. The local one reuses `ensure_gitignore_entry` (`.atelier/`); the
  remote one exists because the agent runs on the far side (`remoteBashScript`
  cwds into the *remote* folder), where a locally written path is unopenable,
  and `remote_write_text_file`'s `cat >` would corrupt PNG bytes. Its command
  (`remote_write_binary_command`) preflights `command -v base64 … || exit 127`
  **before any redirection** — redirection creates the target file before the
  command on its left runs, so without it a host lacking `base64` would leave a
  zero-byte PNG — and decodes into `<path>.tmp`, renaming only on success. Exit
  127 is classified as a `missing_remote_tool` AppError naming the host; nothing
  is written and no markdown referencing a file is sent. It also ensures the
  `.atelier/` `.gitignore` entry in the same round trip — `ensure_gitignore_entry`
  is local-fs only, and a screenshot of whatever was on screen must not become an
  untracked file an agent can `git add -A`. Written files are never swept
  automatically — an agent may read one long after the attach.

### Backend service (`apps/backend/src/`)

| File | Role |
| --- | --- |
| `index.ts` | Fastify app entry point. Registers CORS (`@fastify/cors`, `origin: true` — reflects the request origin), the WebSocket plugin, and all route modules. Binds on `HOST:PORT` from env. |
| `routes/workspaces.ts` | `GET/POST /workspaces`, `PATCH/DELETE /workspaces/:id`. |
| `routes/sessions.ts` | `POST /sessions`, `PATCH /sessions/:id/close`, `POST /sessions/:id/take-control`, `GET /sessions/:id/transcript`, `GET /sessions/search?q=` — full-text search over `sessions.search_text` (see below). |
| `routes/preferences.ts` | `GET /preferences`, `PUT /preferences/:key`. |
| `routes/connections.ts` | `GET/POST/PATCH/DELETE /connections` + `POST /connections/:id/test`. Token write-only (never returned). |
| `routes/tickets.ts` | `POST /tickets/list`, `POST /tickets/get` — load the connection and dispatch to the provider connector. |
| `routes/machines.ts` | `GET /machines` (with a computed `online` field), `POST /machines` (pairing, server-mints `id`). See Machine identity below. |
| `routes/activityDigest.ts` | `GET /activity/digest?since=` — cross-machine "what happened while I was away" query (see `db/activityDigest.ts`). |
| `connectors/` | `TicketConnector` interface + GitLab adapter + registry (ports & adapters; see Board Spaces below). |
| `ws/pty-ingest.ts` | WebSocket handler at `/sessions/:id/stream`. Accepts `{ ts, data: base64 }` frames and appends to `pty_events` raw/unmodified — that insert is explicitly out of scope for redaction (24h retention, see #168). Each frame is also ANSI-stripped (`lib/stripAnsi.ts`), passed through `redact()` (`lib/redact.ts` — fixed regex patterns for AWS/GitHub/GitLab/Slack keys, PEM private key blocks, JWTs, and generic `.env`-style `KEY=value` secrets, each masked as `[redacted:<type>]`), and batched (`ws/searchTextBuffer.ts`, by time or size threshold) into `sessions.search_text`, flushed on socket close. Because `redact()` runs per flush batch rather than over the full accumulated stream, a secret split across two flushes (e.g. a PEM block whose BEGIN/END lines land in different batches) is only partially redacted — a known v1 limitation, not fixed by a carry-over buffer. The live terminal stream to the connected client is untouched by this pass. |
| `ws/machine-control.ts` | WebSocket handler at `/machines/:id/control`. 1:1 machine→socket registry (`registerControlSocket`, `isMachineOnline`, `sendCommand`) — see Machine identity below. |
| `db/schema.ts` | Drizzle table definitions (`workspaces`, `sessions`, `pty_events`, `preferences`, `skills`, `skill_files`, `connections`, `machines`). `sessions.search_text` (Drizzle-managed) is paired with a generated `search_vector` tsvector column + GIN index added directly in the migration SQL — deliberately not modeled in `schema.ts`, since it's only ever read via the raw SQL in `db/sessionSearch.ts`, never through the query builder. |
| `db/sessionSearch.ts` | `appendSearchText(sessionId, text)` (batched append from `ws/pty-ingest.ts`), `searchSessions(query)` — `plainto_tsquery`/`ts_rank`/`ts_headline` (empty `StartSel`/`StopSel`, so snippets are plain text) against `search_vector`, backing `GET /sessions/search`. |
| `db/machines.ts` | `machineExists`. |
| `db/activityDigest.ts` | `getActivityDigest(since)` — joins `sessions`/`workspaces`/`machines` with each session's last `pty_events` timestamp; the still-open/idle branch is additionally gated on `since` so an already-idle session isn't re-returned on every call. Rows are categorized in TS via the exported `categorizeDigestRow` (not a SQL `CASE`, so the finished/errored/awaitingInput boundary logic is unit-testable against real inputs) as `finished`/`errored` (from `exitedAt`/`exitCode` — reliable) or `awaitingInput` (a still-open session idle for `AWAITING_INPUT_IDLE_MINUTES`, a weak proxy — there's no persisted OSC/status marker for "actually waiting on you" vs. "quietly running"). Backs `GET /activity/digest`. |
| `db/client.ts` | Drizzle + pg client initialised from `DATABASE_URL`. |

### Shared (`packages/shared/src/`)

| File | Role |
| --- | --- |
| `types/workspace.ts` | `WorkspaceSchema`, `CreateWorkspaceSchema`, `UpdateWorkspaceSchema` (Zod). |
| `types/session.ts` | `SessionSchema`, `CreateSessionSchema`, `TakeControlRequestSchema`, `SessionSearchQuerySchema`, `SessionSearchResultSchema`. |
| `types/machine.ts` | `MachineSchema`, `PairMachineSchema`. |
| `types/activityDigest.ts` | `ActivityDigestQuerySchema`, `ActivityCategorySchema` (`finished`/`errored`/`awaitingInput`), `ActivityDigestEntrySchema`. |
| `types/machine-control.ts` | `MachineControlCommandSchema`/`MachineControlEventSchema` — the launch/write-input/resize/kill wire protocol between the backend and a machine's control socket. `writeInput`, `resize`, and `killSession` are all wired end-to-end: the backend's `sendCommand` pushes them down the control socket, and `MachineControlClient` dispatches each to the relay-launched session's local PTY via `pty_write`/`pty_resize`/`pty_kill`. |
| `types/ticket.ts` | Normalized `TicketSchema` + `TicketRefSchema` — the only ticket shape the desktop knows. |
| `types/connection.ts` | `ConnectionSchema` (token-free), `CreateConnectionSchema` (token write-only), `ProviderSchema`. |
| `types/board.ts` | `ListTicketsRequestSchema`, `GetTicketRequestSchema`, `BoardDescriptorSchema` (opaque `query`). |

## PTY lifecycle

The Rust side keeps a `Mutex<HashMap<String, PtySession>>` so multiple PTYs run in parallel, each addressed by a session id minted on the frontend.

1. **Open workspace.** The store generates a fresh `sessionId` (uuid) and inserts a runtime entry.
2. **Terminal mounts**, keyed on `ptyId` (`<sessionId>:<epoch>`, computed by `lib/workspaceTypes.ts`'s `ptyIdFor`). Creates xterm and attaches `FitAddon`. The `WebglAddon` is acquired through a bounded **renderer pool** (`lib/rendererPool.ts`, cap 16) only while the pane is visible — fullscreen siblings (`display:none`, still mounted) release their WebGL context and fall back to xterm's DOM renderer, so live GL contexts never exceed WebView2's ~16 limit regardless of pane count. The `visible` prop is computed in `App` and threaded through `SessionPane`. `App.tsx` only mounts the **active workspace's** pane tree at all — see "Switching workspaces" below.
3. **Exit listener armed.** Calls `listen("pty-exit", ...)`, filtering by `payload.id === ptyId`. Output is not a global event — see step 4.
4. **Attach-or-start.** `usePtySession` first calls `pty_attach(id, onData)` with a fresh `Channel<ArrayBuffer>` addressed by the stable `ptyId`. If a live Rust session already exists for that id (the pane was unmounted only because its workspace was backgrounded — see below), Rust swaps the session's channel in place and the frontend skips straight to "connected" (no account-swap, no new child). Only when `pty_attach` reports no live session does the hook fall through to `pty_start` with `{ id, command, args, cwd, rows, cols }` plus a channel of its own. Because `ptyId` (not a per-mount uuid) is the Rust map key, React StrictMode's mount → cleanup → mount cycle addresses the *same* key from both mounts; the microtask yield at the top of `usePtySession`'s effect lets the phantom (first) mount's cleanup finish — and, since nothing has attached/started yet at that point, its conditional `pty_kill` is a no-op — before the live (second) mount ever calls attach/start.
5. **Rust side** (on a genuine `pty_start`) opens a PTY pair, spawns the child on the slave side, inserts `{ writer, master, channel }` into the map (`channel` is an `Arc<Mutex<Channel>>`, swappable by `pty_attach`), and spawns a reader thread that forwards each `&buf[..n]` read as raw bytes over whichever channel is currently attached (`InvokeResponseBody::Raw`) — no `from_utf8_lossy`, so multi-byte chars split across a read boundary stay intact for xterm's streaming decoder.
6. **`PtyStreamer.start(workspaceId)`** — POSTs a session to the backend, opens a WebSocket to `/sessions/:id/stream`.
7. **Bidirectional flow.** xterm `onData` → `invoke("pty_write")` → Rust writer. PTY output → reader thread → attached channel (raw bytes) → xterm `write(Uint8Array)` + `PtyStreamer.forward(bytes)` → WS frame to backend.
   - **Input quirks (`lib/terminalInput.ts`).** Two behaviors a raw xterm doesn't give Claude Code for free, both handled in `Terminal`'s key handler and injected via `term.input(...)`: Shift+Enter sends `ESC+CR` (`\x1b\r`, the soft newline Claude's `/terminal-setup` binds for non-kitty terminals) instead of a bare CR that would submit. Ctrl+V forwards the `\x16` control byte so Claude reads the OS clipboard image itself — but only when an image is actually present: WebView2 never exposes clipboard images to the DOM `paste` event, so presence is checked via the `clipboard-manager` plugin's `readImage()` (rejects when there's no image). The handler doesn't `preventDefault`, so a text clipboard still pastes through the browser's normal path.
   - **Copy mode (`lib/copyMode.ts`).** Ctrl+Shift+Space enters a keyboard copy mode: while active the key handler routes keys through the pure `reduceCopyMode` state machine (vim/arrow motion, `v` visual select, `y` yank, `Esc`/`q` exit) instead of the PTY, rendering the selection with `term.select()` and copying via the clipboard plugin on yank. Scoped to the visible viewport (scrollback navigation is a later refinement).
8. **Exit.** Reader hits EOF, emits `pty-exit`. `PtyStreamer.close(exitCode)` PATCHes the session. Terminal prints `[process exited]`.
9. **Delete / quit.** Terminal unmounts. Cleanup calls `pty_kill` only if the session's `ptyId` no longer appears in any workspace's layout (closed, reset, or the workspace itself removed) — see "Switching workspaces" below for the case where it deliberately does *not* kill.

Pane titles can automatically derive from the first user message in the session's Claude Code transcript (located at `~/.claude/projects/<encoded-cwd>/<uuid>.jsonl`). The Rust module `commands::session_title` watches the transcript directory for a new `.jsonl` file, scans it for the first non-empty `{"type":"user"}` message, and emits a `"session-title"` Tauri event. The frontend's `usePtySession` hook applies this derived title via its `onTitle` callback option. Derivation applies only to local agent sessions, happens once, and never overrides a manual pane rename (`session.name`).

The **Context** tab in `WorkspacePanel` (a read-only inspector of the focused pane's live transcript) reuses the same `<encoded-cwd>/<claudeSessionId>.jsonl` path convention via `commands::context_inspector`, which shares `session_title`'s `projects_dir` helper. `read_session_context(cwd, claudeSessionId)` parses the transcript into the last 20 user/assistant turns (role + truncated text) and the distinct file paths referenced by `tool_use` blocks (`file_path`/`path`/`notebook_path` input keys), returning an empty snapshot rather than erroring when the transcript doesn't exist yet. `context_watch_start`/`context_watch_stop` watch that one file for changes and emit a `"context-changed"` Tauri event (mirroring `session_title`'s watch-then-emit split, including its `pending_registry` stop-before-start race handling); the frontend's `lib/useSessionContext.ts` hook re-invokes `read_session_context` on that event rather than polling on a timer. The tab also shows the workspace's active skills by reusing `store/skills.ts`'s already-computed `mergeSkills` rows — no separate skill-resolution logic. Local-only for now (no remote-host transcript support); purely observational, like every other inspector panel — it never writes back to the session or drives Atelier itself.

### OSC marker protocols (live cwd + shell-ready)

`commands::pty`'s reader thread (PTY lifecycle step 5) also runs every chunk through `commands::osc::OscScanner`, a small byte-level state machine that recognizes two OSC (Operating System Command) escape sequences riding the PTY stream, independent of xterm's own rendering of that same stream:

- **OSC 7** (`ESC ] 7 ; file://host/path BEL|ST`) — the shell's live working directory. Emits a `pty-cwd` Tauri event (`{ id, cwd }`); the frontend's `usePtySession` hook exposes it via the `onCwdChange` option, and `App.tsx` wires it to `useWorkspaces().updateLiveCwd(workspaceId, sessionId, cwd)`, which sets the runtime-only `Session.liveCwd` field (not persisted to the restore blueprint — a restart re-derives it from the workspace's static `folder`).
- **OSC 777** (`ESC ] 777 ; ready BEL|ST`) — a private "shell is ready" marker, fired once. We use 777 rather than the more common OSC 133 prompt-boundary convention because some shells' own integrations (starship, bash-preexec) already emit 133 for purposes we don't control; a private sequence number can't collide with a real shell's own markers. Emits a `pty-ready` event; `usePtySession` exposes it via `onShellReady`, and `App.tsx` wires it to `useWorkspaces().markShellReady(workspaceId, sessionId)`, which sets the runtime-only `Session.shellReady` flag — the first concrete consumer of the signal, with the marker's original motivation (gating a future command-injection feature) left to build on top of this.

Both markers are only ever present because Atelier's own shell wrapper prologue emits them — `lib/agents.ts` prepends `PWSH_OSC_PROLOGUE` (local, pwsh: overrides the `prompt` function, chaining to the original, so cwd tracks every prompt render) or `REMOTE_OSC_PROLOGUE` (remote, bash/zsh over SSH: sets `PROMPT_COMMAND`) ahead of every `buildCommand`/`buildTerminalCommand` launch line. The scanner itself is transport-agnostic (it just watches bytes), so this works transparently over SSH. One accepted limitation: for an **agent** pane, `claude`/`opencode` takes over the foreground immediately after the prologue's initial marker, so only the *first* cwd is captured — the hosting shell, not the agent, owns further `cd`s once launched. Terminal panes (`buildTerminalCommand`) track cwd live for the whole session since the prompt function re-fires on every command. `OscScanner::new(is_remote)` disambiguates OSC 7's host field: a local (Windows) session treats a leading `/<drive-letter>:` path as a local drive path and anything else as a UNC path (`\\host\path`); a remote (POSIX/SSH) session keeps the path as-is regardless of host, since POSIX shells commonly stamp their own hostname into OSC 7 even for an ordinary local path.

## State and key flow

The session id minted on workspace open is the stable logical identity: the store, the active-session focus events (`focus-terminal:<sessionId>`), and the pane's drag-and-drop key all use it. The **PTY id** layered on top is `<sessionId>:<epoch>` — the React remount key, the xterm instance identity, *and* the Rust PTY map key (`pty-exit`/`pty-cwd`/`pty-ready` payloads are keyed by it too). Resetting a session (`resetSession`) bumps its `epoch`, which changes the pane's React key and `ptyId`, remounting `Terminal` with a fresh PTY while the logical session id stays put — the epoch suffix isolates the new PTY from the torn-down one so stale output can't bleed into the fresh terminal, and it also means the pre-reset `ptyId` no longer appears in any layout, so its `Terminal` unmount kills the old PTY rather than mistaking it for a background-unmount (see below).

### Switching workspaces (unmount frontend, keep PTY alive)

`App.tsx` only mounts the **active** workspace's pane tree — switching away unmounts every `SessionPane`/`Terminal` instance in the previous workspace (xterm, WebGL, `ResizeObserver`, dnd-kit hooks, Tauri listeners all torn down), so load no longer grows monotonically with every workspace ever opened in a session. The underlying Rust PTY is not affected: `usePtySession`'s cleanup only calls `pty_kill` when the session's `ptyId` has actually disappeared from every workspace's layout (closed, reset, or the workspace removed) — a plain backgrounding leaves the layout, and thus the id, untouched, so cleanup skips the kill and the child process keeps running unattended. Switching back remounts the pane, `usePtySession` calls `pty_attach` (see PTY lifecycle step 4) to reattach to the still-live session instead of spawning a duplicate, and the existing scrollback-replay path (`scrollback_read` on mount, before live output) repopulates the fresh xterm buffer. Scrollback persistence itself runs in the Rust reader thread (`append_bytes_blocking` in `commands/scrollback.rs`), not in the frontend's `onData` handler, so it keeps writing every chunk to disk regardless of whether a pane is backgrounded — nothing produced while unmounted is lost from the replay.

Fullscreen is a transient view-only state held in `App` (`fullscreenSessionId`, not persisted): it is passed to `PaneTreeView` as `fullscreenId`, which sizes that pane's wrapper to the full container (and hides the resize handles) while the sibling panes get `display:none` (the `hidden` prop) — sibling panes stay mounted (unlike the workspace-switch case above) since they're still part of the same active workspace; their PTYs and scrollback survive. Unmounting them instead would kill their PTYs. Toggling it off restores the split.

### Pane layout (recursive tree)

A workspace's layout is a recursive tree (`WorkspaceLayout { root: PaneNode | null, activeSessionId }`). A `PaneNode` is either a `LeafNode` (one `Session`) or a `SplitNode` (a `direction`, an ordered `children` array, and a parallel `sizes` array summing to 1). All tree mutations are pure functions in `lib/paneTree.ts` (`splitLeaf`, `removeLeaf`, `moveLeaf`, `resizeChild`, plus `collectLeaves`/`findLeaf`/`replaceSession`), reusing the per-split helpers in `lib/paneSizes.ts`. `components/organisms/PaneTreeView.tsx` **flattens** the tree (via `lib/paneLayout.ts`) into one absolutely-positioned wrapper per leaf — keyed by `sessionId` — inside a single `relative` container, plus a `ResizeHandle` overlay per split boundary; each wrapper's geometry is a `{pct, px}` rect computed from the `sizes` (the `px` term carries the inter-pane gaps). Rendering flat (rather than nesting panes inside split `<div>`s) keeps every pane at a stable position in the React tree, so splitting or collapsing only changes CSS geometry and never reparents — a reparent would unmount the `SessionPane`/`Terminal` and restart its PTY. Splitting a pane in its parent's direction inserts a sibling (halving the split pane's space); splitting in the opposite direction nests a new split. Drag-moving a pane onto another (`@dnd-kit/core` draggable+droppable leaves) removes it from its branch — collapsing a single-child split — and re-tiles it next to the target, equalizing both affected splits. Panes are created via per-pane **Split Right / Split Down** controls (or `Ctrl+Alt+→`/`Ctrl+Alt+↓`); there is no workspace-level split-direction toggle. Layouts persist as a serialized tree blueprint (`lib/sessionRestore.ts`) with a migration from the legacy 1.2.0 flat shape.

`Session.kind` is `"agent" | "terminal" | "watch" | "script" | "preview" | "file" | "log"`. `lib/resolveSessionCommand.ts` maps a kind to the command/args/cwd its PTY launches with — `agent` goes through `buildCommand` (session resume, launch options, status file), `terminal` gets the plain shell, `script`/`log` run a stored invocation (`scriptCommand`/`logCommand` + args/cwd on the `Session`), and `watch`/`preview`/`file` never spawn a process. A **log** pane (added in v1.3, ticket #180) is a non-interactive tail/watch command (e.g. `pnpm test --watch`, `tail -f build.log`) configured at creation time the same way a script pane's invocation is built (`components/WorkspacePanel.tsx`'s `runInvocation`, wrapping the typed command through the OS run-config or an ssh tunnel for remote workspaces) via `components/molecules/AddLogPaneField.tsx` and `useWorkspaces().addLogSession`. It reuses the same `portable-pty`-backed spawn/stream plumbing as every other pane kind — the only difference is on the frontend: `Terminal` sets `disableStdin: true` for `kind === "log"` (same mechanism as `watch`), so no keystroke is ever forwarded to `pty_write` and the pane is purely a read-only viewport. Unlike `watch`/`script`/`preview`/`file` — which `store/workspaces.ts`'s `persistSessions` deliberately prunes from the restore blueprint, since their backing session or command isn't persisted — a `log` pane's invocation IS persisted (`logCommand`/`logArgs`/`logCwd` round-trip through `lib/sessionRestore.ts`), so it relaunches across an app restart exactly like an `agent` or `terminal` pane.

Workspace list: canonical state is the backend; tauri-plugin-store is the local cache. On mutation the store updates locally first (optimistic), then calls the backend. On failure the mutation is queued in `pendingSync` and replayed on the next successful health probe (every 30 s).

Settings: `terminalFontSize` and `terminalTheme` are local-only. `defaultAgentId` is mirrored to `workspace.default_agent` in the backend preferences table on every change.

Session restore: a workspace's pane arrangement persists locally as a status-free **blueprint** (`{ sessions: {kind,name}[], direction, activeIndex }`) under the `saved-sessions` key. `load()` reads blueprints into an in-memory `restorable` map but mounts nothing — boot lands on the launcher, no agents start. Opening a workspace (`open`) rehydrates its blueprint once: `rehydrate()` mints fresh session ids with `status: "working"`, the panes mount, the agents relaunch, and the blueprint is consumed. `persistSessions` writes `restorable[id] ?? toBlueprint(live[id])` per workspace, so a workspace you never open keeps its stored blueprint while opened ones derive theirs from live panes. Pure helpers live in `lib/sessionRestore.ts`; a one-time migration reads the legacy `workspace-layouts` key when `saved-sessions` is absent. Restored agent panes resume their Claude Code conversation: each agent-kind session carries a stable `claudeSessionId` (separate from the churning `sessionId`, minted once and carried through the blueprint unchanged) plus `claudeSessionStarted`. `buildCommand` passes `--session-id <id>` on a pane's first-ever launch and `--resume <id>` on every relaunch after that, so a rehydrated pane continues the same Claude conversation rather than starting blank; only terminal scrollback is not replayed. `claudeSessionStarted` only flips once a submitted turn actually completes (`Terminal`'s `onFirstSubmit` waits for a `done`/`blocked` event after `submitted`, not the raw Enter keypress) — a pane killed mid-turn, or one where the user only navigated a menu, writes no resumable transcript, so resuming it would fail. `resetSession` rotates `claudeSessionId` and clears `claudeSessionStarted`, so a manual reset starts a genuinely new conversation. Focusing a pane updates the blueprint's active pane via a trailing-debounced write (`scheduleFocusPersist`, 800 ms), so restore reopens the pane you were last looking at without writing to disk on every click.

Pi (pi.dev) resumes sessions differently from Claude: instead of Atelier pre-assigning a session id (Claude's `supportsSessionResume` + `ClaudeSessionArg` path), Pi mints its own id and only exposes a resume flag for an *existing* session. `AgentCapabilities.discoverSessionFlag` marks this discover-based mode; the actual id is found by reading Pi's own session directory (`commands::pi_session::discover_pi_session`, picking the newest file by modified time — mirroring Pi's own session-resolution rule) right before spawn, inside `usePtySession.ts`'s async launch effect, not inside `buildCommand` (which stays synchronous). A generic, agent-agnostic `agentSessionStarted` flag (parallel to `claudeSessionStarted` but with no id counterpart) gates whether a relaunch even attempts discovery. This mechanism is local-only — a Pi session over SSH always starts fresh. Known limitation: two Pi panes in the same workspace folder will both discover and resume the same newest session on relaunch — there's no per-pane disambiguation, since Pi's own session id can't be tied to a specific Atelier pane beyond "the newest one for this cwd."

## Agent status

Each session carries a semantic status — `Session.status: SessionStatus` (`"blocked" | "working" | "done" | "idle" | "exited"`):

- `working` — actively generating · `blocked` — awaiting input/approval · `done` — turn finished, unseen · `idle` — done and seen · `exited` — process ended.

The flow is: **detect → event → reduce → render.**

- **Detect (`lib/usePtySession.ts`).** The hook is the only place with side effects. On a short debounce after output settles (`CLASSIFY_DEBOUNCE_MS`), it reads the **rendered xterm screen** (`term.buffer.active`, the visible viewport) and classifies its *layout* via `classifyScreen` (`lib/classifyScreen.ts`) into `working | blocked | done`, then emits the corresponding event (`started`/`blocked`/`done`) — deduped so an unchanged screen re-emits nothing. `classifyScreen` is a structural port of herdr's `claude_code.rs`: a two-border prompt box with `❯` between them is the idle composer (`done`), not a blocking selection; interrupt chrome (`esc to interrupt`), a spinner glyph + ellipsis, or an `N … still running` status line on the last line above the box means `working`; an `enter to select · esc to cancel · navigate` form below the last rule means `blocked`. Classifying the rendered screen (not raw chunks) removes ANSI stripping and the cross-chunk fragility, and keeps `done` from firing while working chrome is on screen. Enter emits `submitted`. It reports these as a single `onEvent(event)` callback; the timer is cleared on unmount/exit. Shell sessions (`kind: "terminal"`) only ever go `working`/`exited`.
- **Reduce (`lib/sessionStatus.ts`).** `reduceStatus(current, event, kind)` is a pure state machine — the single source of truth for transitions. `done → idle` ("seen") fires only on a `focused` event, which `App` emits when the user clicks a pane.
- **Store.** `applySessionEvent(workspaceId, sessionId, event)` runs the reducer and writes the result; status is ephemeral (not persisted).
- **Render.** `StatusDot` (per pane) and `WorkspaceAvatar` (Sidebar) render the five states. The Sidebar collapses a workspace's sessions to one badge via `aggregateStatus(sessions)` with priority `blocked > done > working > idle` (exited ignored unless all exited), so a blocked session is never hidden behind a working one. `SessionPane` also rings the pane (amber for `blocked`, blue for `done`) so the waiting session stands out in a split.

### Deterministic status side-channel

`usePtySession` invokes the Tauri command `ensure_status_integration(agentId, host)` automatically before every `pty_start`, but only for `kind === "agent"` sessions (`Terminal` passes `agentSession: kind === "agent"`) — plain terminals and one-off script runs (`kind: "script"` panes) never trigger it. There is no manual per-agent setup step or Settings toggle. The Rust dispatcher (`commands::status_integration`) maps `agentId` to a `Family` enum whose variants carry the per-agent config as data (`Family::JsonHooks(&'static JsonHookConfig)` / `Family::JsPlugin(&'static JsPluginConfig)`) — adding an agent to an existing family (e.g. Codex below) is a new `const` config, not new match-arm logic:

- **`JsonHooks`** (Claude Code, Codex) — `commands::status_hooks::install` merges lifecycle hook entries into the harness's own hook-config file (`~/.claude/settings.json` for Claude, `~/.codex/hooks.json` for Codex — same JSON hook-array shape, just a different path and event names), local or over the remote host's equivalent path (injected lazily on first remote launch via the SSH launch script). Claude's hooks map `UserPromptSubmit → working`, `Stop → done`, `Notification(permission_prompt) → blocked`; Codex's map `Stop → done`, `PermissionRequest → blocked` (Codex event names are illustrative — wired to prove the family generalizes, not verified against a live Codex install). Each hook appends a `{ ts, event }` JSONL line to a per-session file whose path Atelier supplies via `ATELIER_STATUS_FILE` (local: child environment variable; remote: exported in the SSH launch script).
- **`JsPlugin`** (OpenCode) — `commands::status_plugin_js::install` writes a small JS plugin file to `~/.config/opencode/plugins/atelier-status.js` (or the remote equivalent) that listens for OpenCode's own lifecycle events (`session.idle → done`, `permission.asked → blocked`) and appends the same `{ ts, event }` JSONL shape to `ATELIER_STATUS_FILE`.

Both families converge on the same per-session status file, so the watcher/poll pipeline below is agent-agnostic.

Atelier observes that file for changes:

```
Local:  notify watcher (commands/status_watch.rs) → status-event Tauri event → usePtySession.onEvent
Remote: 1 s SSH poll                              → status-event Tauri event → usePtySession.onEvent
```

Both paths feed the same `onEvent → applySessionEvent → reduceStatus` pipeline already used by `classifyScreen`. When `ensure_status_integration` succeeds for a session, `classifyScreen` is skipped — the hook/plugin source is authoritative. If the install fails, `classifyScreen` is the fallback for Claude only; OpenCode (and any future non-Claude agent) never runs it, since it's tuned to Claude's exact TUI rendering.

### Backend-first status delivery

Status events (`started`/`blocked`/`done`/`tool`) also get pushed to the backend, so a paired machine that didn't launch a session can see its live status — the local file/`status_watch.rs` path above is unchanged and remains the permanent per-event fallback whenever the backend push fails.

- **Shared schema.** `packages/shared/src/types/statusEvent.ts` — `StatusEventBodySchema` (the POST body: `event`/`ts`/`toolName?`/`toolTarget?`) and `StatusEventSchema` (the persisted/broadcast shape, `id`/`sessionId`/`ts`/`event`/`toolName`/`toolTarget`), sharing `STATUS_EVENT_KINDS` with `sessionStatus.ts`.
- **Backend.** `POST /sessions/:id/status-event` (`apps/backend/src/routes/sessions.ts`) inserts into `sessionStatusEvents` (`apps/backend/src/db/schema.ts`) and `notify`s a `statusEvent` kind (`apps/backend/src/db/listener.ts`). `ws/broadcast.ts`'s `processNotification` handles that kind the same way it handles `chunk` — it loads the row and fans it out via `sendToWatchers` — reusing the **same** per-session watcher registry as PTY-chunk broadcasts, so status events are multiplexed onto the existing `/sessions/:id/watch` socket rather than a new endpoint. The wire frame is `PtyWatchStatusEventMessageSchema` (`packages/shared/src/types/pty.ts`), a new member of the `PtyWatchMessageSchema` discriminated union.
- **Local push (`apps/desktop/src/lib/globalStatusListener.ts` + `statusEventBackendPush.ts`).** Every locally-observed status event — from the unmodified, always-firing `status_watch.rs` file-watcher path — is best-effort forwarded to the backend from the one `status-event` Tauri listener kept alive for the app's whole lifetime, so a backgrounded pane's status still reaches the backend even though its own `usePtySession` subscription has already torn down.
- **Remote push (`apps/desktop/src-tauri/src/commands/status_hooks.rs`, `hook_command_remote`).** On a remote SSH install, the hook command itself attempts a direct `curl` POST to `$ATELIER_BACKEND_URL/sessions/$ATELIER_BACKEND_SESSION_ID/status-event` (short `--connect-timeout`/`--max-time`), falling back to the existing unconditional local-file append on any failure — missing env vars, unreachable backend, or an HTTP error.
- **Shared session id, no registry.** Both push paths need the backend's session UUID for a pane whose `ptyId` is all they have. `apps/desktop/src/lib/ptyBackendSessionId.ts`'s `derivePtyBackendSessionId(ptyId)` deterministically hashes the ptyId into a UUID, so the local push path and the remote launch-command builder can each compute the same id independently, with no shared registry or async round trip.
- **Backend URL/session id reach the remote host via the launch script.** `WorkspacePaneLayer.tsx` computes `derivePtyBackendSessionId(ptyId)` and reads the current `useBackend` URL at render time — before the SSH launch command is even built — and `resolveSessionCommand.ts`/`agents.ts`'s `buildCommand` embed them as `export ATELIER_BACKEND_SESSION_ID=...`/`export ATELIER_BACKEND_URL='...'` lines in the remote launch script. Both are recomputed fresh on every launch; there is no stale install-time config.
- **Consuming side (`lib/usePtyWatch.ts`).** A pane watching a session launched on another paired machine (`SessionKind === "watch"`) now handles the `statusEvent` broadcast frame, correlating it through the same `applyStatusEvent` helper the local hook path uses, and reports it up via `onEvent`. `sessionStatus.ts`'s `reduceStatus` runs the same switch for `"watch"` as for `"agent"` instead of a frozen no-op — a watched session's displayed status now reflects reality instead of staying stuck at whatever it was when the watch connection opened.

### Subagent tree

Claude Code's Task tool spawns subagents, but none of the deterministic hook events above (`UserPromptSubmit`/`Stop`/`Notification`) carry subagent-level granularity — a Task invocation and its completion never touch `ATELIER_STATUS_FILE`. Instead, `lib/subagentTree.ts`'s `parseSubagentTree` heuristically parses the same rendered-screen text `classifyScreen` already relies on, looking for the tool-call chrome Claude Code renders around a Task call (`⏺ Task(<description>)` followed by a `⎿ Done/Error/…` result line). It's a pure, full re-derivation on each debounced classify tick (not an incremental event stream): given the whole scrollback (not just the visible viewport, since a subagent's spawn/result lines commonly scroll off-screen before it finishes), it returns the complete current `SubagentNode[]` — `{ label, status: "running" | "done" | "failed", detail? }` — deduped by label (no stable id is rendered, so two invocations sharing a description collapse into one entry).

`usePtySession.ts` gates this scan to `agentSession && agentId === "claude"` (`trackSubagents`), reuses the existing `CLASSIFY_DEBOUNCE_MS` timer alongside `classifyScreen`'s own reclassify, and also runs one scan right after scrollback replay so a restored pane's already-present Task markers populate without waiting for new output. Each tick calls `options.onSubagentTree?.(nodes)`; `Terminal.tsx` wires that straight into `useSubagents` (`store/subagents.ts`, keyed by the stable logical `sessionId`, not the pty id) via `setTree`, which is a no-op when the derived tree is structurally unchanged (`subagentTreesEqual`) to avoid re-render churn.

Render is read-only, in the right drawer's new **agents** tab (`components/WorkspacePanel.tsx`, alongside `tools`/`files`/`skills`/`claude.md`) — the `SubagentTree` organism (`components/organisms/SubagentTree.tsx`, rows via `molecules/SubagentRow.tsx`) lists the active pane's subagents, reusing `StatusDot`'s existing color palette. A subagent has no persisted "waiting" state of its own — a `running` node renders as **waiting** only when the parent session's own status is currently `blocked` (`lib/subagentTree.ts`'s `subagentDisplayStatus`), reusing that existing signal instead of a second detector for the same condition. Like `classifyScreen`, this is a best-effort heuristic tied to Claude Code's current TUI rendering, not a protocol — a wrapped/truncated description line or a future rendering change can miss an entry.

### Notifications

Status *transitions* (not just current state) are consumed by `useNotificationWatcher` (mounted once in `App`). It subscribes to `useWorkspaces`, runs `diffTransitions(prev.layouts, next.layouts)` — edge detection, so a re-fired `blocked` event never re-notifies — and for each session that entered `blocked`/`done` calls `shouldNotify(...)` (`lib/notifications.ts`, pure). The decision is workspace- and focus-aware: it suppresses the workspace you're actively viewing, sends an in-app `sonner` toast when the window is focused, and an OS notification via `tauri-plugin-notification` when it isn't (configurable). All toggles live in the local `useSettings.notifications` prefs (per-machine, not backend-synced); the optional sound is a Web Audio beep. Window focus is tracked through Tauri's `onFocusChanged`.

This local watcher only sees *this machine's* live panes. `ActivityDigestPanel` (`components/organisms/`, mounted once in `App`) is the cross-machine counterpart: on mount it calls `useActivityDigest.fetch()`, which asks the backend's `GET /activity/digest?since=` for what happened on *any* paired machine — including ones not currently open — since a locally-persisted `activityLastSeenAt` timestamp (`tauri-plugin-store`, falls back to a 24h lookback on first run). Detection is necessarily coarser than the live heuristic: `finished`/`errored` come straight from `sessions.exitedAt`/`exitCode`; `awaitingInput` is a weak idle-time proxy (no OSC/status marker is persisted in `pty_events` to say a session is actually sitting at a prompt). The panel is a dismissible overlay, not a new page. A successful fetch immediately advances `activityLastSeenAt` to now (dismiss only hides the current panel, it doesn't touch the timestamp) — combined with the awaitingInput branch's own `since` bound in `db/activityDigest.ts`, this is what keeps an already-idle session from resurfacing on every launch. Only relevant once the backend is configured (`useBackend.url !== DEFAULT_URL`); a no-op otherwise.

## Agent invocation

Agents are defined in `apps/desktop/src/lib/agents.ts`'s `AGENTS` map (`AgentId = "claude" | "opencode"`):

```ts
export const AGENTS: Record<AgentId, {
  label: string;
  command: string;
  args: string[];
  capabilities: AgentCapabilities;
}> = {
  claude: {
    label: "Claude Code",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "claude"],
    capabilities: { supportsModel: true, supportsPlanMode: true },
  },
  opencode: {
    label: "OpenCode",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "opencode tui"],
    capabilities: { supportsModel: true, supportsPlanMode: false },
  },
};
```

`AGENTS` only carries launch/capability data; it has no say in status-integration family selection. That selection lives entirely in the Rust dispatcher (`commands::status_integration`), matched on the `agentId` string — see "Deterministic status side-channel" above.

On Windows the agent is hosted inside `pwsh` so PATH resolution finds `.cmd` shims. `portable-pty`'s `CommandBuilder` uses `CreateProcess` which doesn't search PATH for `.cmd` extensions directly.

Each entry carries `capabilities` (which launch flags the CLI supports — `supportsModel`, `supportsPlanMode`). `buildLaunchArgs` in `agents.ts` gates `--model`/`--permission-mode plan` per agent using `capabilities`, and `components/molecules/LaunchControls.tsx` reads `capabilities.supportsPlanMode` to hide the Plan Mode toggle for agents that don't support it (OpenCode today). Every agent picker — `NewWorkspacePage`, `WorkspaceContextMenu`, and Settings' default-agent picker — iterates `Object.entries(AGENTS)` generically, so a new `AGENTS` entry needs no picker-side changes. Deterministic status detection is wired separately, entirely on the Rust side — see Deterministic status side-channel, above.

Remote agents are launched over `ssh -t` with a base64-encoded inner script. The agent runs through the user's **interactive login shell** (`exec "$SHELL" -l -i -c …`), not a plain `bash -l -c`: an interactive shell sources the rc file (e.g. `~/.zshrc`) where ssh-agent is commonly registered, so git-over-SSH inside the agent reaches the agent the same way a manual `ssh` session does. A non-interactive `bash -l -c` never sources that rc and would leave `SSH_AUTH_SOCK` unset. The remote terminal pane already `exec`s into `$SHELL -l` for the same reason.

### Launch controls

Agent sessions can carry `LaunchOptions` (model / plan mode / extra flags). The cascade is
global default (`settings.defaultLaunchOptions`) → per-workspace default (`workspace.launchDefaults`,
local-only) → per-launch override (the "+" split-button popover). The resolved options are stored
on the `Session` and appended to the `claude` invocation by `buildCommand` (local `pwsh -Command`
string and the remote base64 bash script). Default launch (no options) is byte-for-byte unchanged.

## Multi-root workspaces (v1)

A workspace can declare secondary root folders alongside its primary `folder` — for monorepo/microservice work spanning several directories (e.g. `frontend/`, `backend/`, `shared-proto/`) without forcing one pane per folder. No agent CLI supports multiple roots natively, so Atelier synthesizes a merged launch context itself rather than changing what `cwd` the agent process runs in.

- **Data model.** `Workspace.folders?: string[]` (`store/workspaces.ts`) is optional and local-only, same tier as `env`/`setup`/`run` — not synced to the backend. `folder` remains the single primary/launch folder, unchanged in meaning: OSC live-cwd tracking, ticket-file writes (`write_ticket_file`), and the PTY's actual `cwd` all still key off it alone. Multi-root behavior only activates when `folders` is present with length > 1; a lone secondary folder is stored but does not trigger context synthesis.
- **UI.** Secondary folders are picked in `NewWorkspacePage` (`components/molecules/SecondaryFoldersField.tsx`), local machine only — not offered for remote/SSH workspaces.
- **Context synthesis.** `lib/multiRootContext.ts`'s `buildMultiRootContext(folder, folders)` reads each root's `CLAUDE.md` (via `local_read_file`, the same command `ClaudeMdEditor` uses) and concatenates them, each section headed `## Context from <folder>`. A missing `CLAUDE.md` in any root is skipped silently. With `folders` empty/undefined it returns the primary folder's raw content alone (or `""`), matching `ClaudeMdEditor`'s existing single-folder read exactly.
- **Wiring.** `lib/useMultiRootContext.ts` is a small hook (used by `WorkspacePaneLayer`) that fetches and caches the synthesized string whenever `folders.length > 1`, keyed by folder set. `lib/resolveSessionCommand.ts` passes it to `buildCommand` (`lib/agents.ts`) only when that gate holds; `buildCommand` prepends it ahead of the session's `initialPrompt` (same mechanism ticket instructions already use — never replacing it) via a new optional trailing `combinedContext` parameter. Launch mechanics are otherwise unchanged; the PTY's `cwd` stays the primary `folder`.

**Explicitly deferred (not implemented):**
- OSC live-cwd root-awareness — `osc.rs` is untouched; `liveCwd` still only reflects the primary folder.
- Remote/SSH multi-root — `ssh.rs` is untouched; `folders` only applies to local, single-host workspaces.
- Per-root Setup/Run/ticket-file targeting — those commands only ever target the primary `folder`.
- Any backend/sync schema change — `folders` stays local-only, like `env`/`setup` today.

## Skills

Skills are Claude Code skill folders (a `SKILL.md` with `name`/`description` frontmatter plus optional supporting files) stored on the backend and installable into a workspace's Claude Code from the right drawer's `skills` tab. Requires the deployed backend.

- **Backend storage.** `skills` (name, description, `content_hash`) + `skill_files` (one row per file, `rel_path` + `bytea` content) tables. Routes in `apps/backend/src/routes/skills.ts`: `GET /skills` (list), `GET /skills/:name` (full tree, base64), `POST /skills` (create, 409 on duplicate name — Upload is for server-absent skills only).
- **Filesystem side (Rust).** `apps/desktop/src-tauri/src/commands/skills.rs` enumerates, reads, and writes skill trees under `<base>/.claude/skills/<name>/`, where `<base>` is `~` (user scope) or the workspace folder (project scope). Local commands (`read_local_skills`, `read_local_skill_tree`, `write_local_skill_tree`) and SSH equivalents (`read_remote_*`, `write_remote_skill_tree`, tar-streamed) — the machine is chosen automatically from the workspace's `remoteHost`.
- **Content hash.** A canonical SHA-256 over each file's `u64_LE(len(relPath)) ‖ relPath ‖ u64_LE(len(content)) ‖ content` (files sorted by `relPath`, `mode` excluded). Implemented identically in `apps/backend/src/lib/skillHash.ts` and `skills.rs`; **byte-for-byte parity is enforced** by a shared fixture (`packages/shared/src/fixtures/skillHashVector.json`) asserted on both sides. The hash decides install state.
- **Drawer merge model.** The `skills` tab merges server + local (user and project) skills by name (`apps/desktop/src/lib/mergeSkills.ts`), deriving a badge — `available` / `installed` / `update` / `local`. A list row is name + description + badge; clicking opens an in-panel detail screen (`SkillDetail`) with per-location status and contextual Install / Update (server→local) / Upload (local→server) actions. State lives in `apps/desktop/src/store/skills.ts`.
- **Caching.** The store keeps a per-workspace cache keyed by `folder|remoteHost`. Opening the tab calls `view(...)`, which serves the cached rows instantly and, if the entry is older than the 5-minute TTL, revalidates in the background (a late fetch is discarded unless its key still matches `currentKey`, so switching workspaces mid-fetch never clobbers the view). The list header's refresh button calls `refresh(...)`, which always bypasses the cache.

Design + plan: `docs/superpowers/specs/2026-06-01-server-side-skills-design.md`, `docs/superpowers/plans/2026-06-01-server-side-skills.md`.

## Board Spaces (ticketing integration, 2.2.0)

A **Space** is polymorphic: `Workspace.type` is `"workbench"` (the agent/terminal panes described above — the default) or `"board"` (a ticket browser with no folder/PTY). Legacy persisted workspaces predate the field, so `migrateWorkspace` backfills `type: "workbench"` at the top of `load()` before any `.type` access. Board spaces are **local-only** — they never sync to the backend: `createBoard`/`updateBoardQuery` skip it, `load()` pushes only workbenches and re-appends local boards after the backend merge, and `remove()`/`syncPending` exclude them.

The design is **generic core + per-provider adapter**, with a **backend proxy** holding the credentials:

- **Narrow waist.** The desktop only knows the normalized `Ticket` (`packages/shared/src/types/ticket.ts`): `{ id, key, title, description, status, url, assignee?, labels[], parent?, children[] }`. A board's query is an **opaque** `Record<string, unknown>` the core never interprets — each provider adapter validates its own params.
- **Backend connectors (ports & adapters).** `apps/backend/src/connectors/`: a `TicketConnector` interface (`validateQuery`, `listTickets`, `getTicket`, `testConnection`), a GitLab adapter (`gitlab.ts` — owns `GitLabQuerySchema`, the pure `normalizeIssue`, `x-next-page` pagination, `PRIVATE-TOKEN` header), and a `registry.ts` (`getConnector(provider)`). Adding Jira/Linear = one adapter file + one registry entry; zero desktop/core changes.
- **Credentials.** A provider PAT lives server-side in the `connections` table; it is **write-only** — a `publicColumns` projection omits the `token` from every `/connections` response. The desktop holds only a `connectionId`. Routes: `/connections` CRUD + `/connections/:id/test`, and `/tickets/list` + `/tickets/get` (which load the connection server-side and dispatch to the connector). User-built queries → 400; missing connection → 404.
- **Frontend.** `lib/backendClient.ts` gains `listTickets`/`getTicket` + connection CRUD/`testConnection`. `BoardView` (organism, `draft | saved`) is the unified create+view surface: a query rail (`QueryForm` → `GitLabBoardForm`), a debounced live ticket list (`TicketRow`), and a detail panel (`TicketDetail`, links parent/child refs, http(s)-guarded external link). A `type: "board"` space renders `BoardView` instead of the pane tree in `App.tsx`. `BoardDraftPanel` (the New-Space "Board" tab) picks a connection then hosts `BoardView` in draft mode; Save → `createBoard` → `open`. `IntegrationsTab` (Settings) manages connections (`ConnectionRow` with Test/Remove + an add form; the PAT is a write-only password field).
- **Send to agent.** `composeTicketMarkdown(ticket)` (`lib/ticketMarkdown.ts`) produces `{ relPath: ".atelier/TICKET-<sanitizedKey>.md", content, instruction }`. The store's `sendTicketToAgent` (local-only) writes the file via the Rust `write_atelier_file` command (creates `.atelier/`, idempotently gitignores it, rejects `..`/absolute paths), opens the target workbench, and seeds an agent session whose `Session.initialPrompt` is the short pointer (`Read ./.atelier/TICKET-<key>.md and start working on it.`). `buildCommand` appends that prompt as a **positional** `claude` arg — pwsh double-quoted (backtick-escaped `` " ` $ ``) locally, bash single-quoted inside the base64 remote script. It is injected on first launch only — `nodeToBlueprint` omits it, so a restart never replays it.

## Cross-session scratch memory (`.atelier/scratch-memory.md`, 2.1.0)

A durable, agent- and user-editable notes file per workspace folder, sitting between CLAUDE.md (user-authored config) and per-session transcripts. It is **not** committed — `write_atelier_file` (the same folder-agnostic Rust command Board Spaces' `write_ticket_file` was renamed to) idempotently gitignores `.atelier/` on first write, so scratch memory shares that lifecycle.

- **Context injection.** `addSessionOfKind` (`store/workspaces.ts`) unconditionally appends a fixed one-line pointer — `Check ./.atelier/scratch-memory.md for durable notes from past sessions before starting, if it exists.` — to every new **agent**-kind session's `Session.initialPrompt` (`composeAgentInitialPrompt`). When a ticket instruction is also present (`sendTicketToAgent`), it's concatenated first, pointer after. It only fires on session creation; `resetSession` (resume) leaves the session's existing `initialPrompt` untouched.
- **Staleness/size.** No auto-summarization, rotation, or TTL — the existing read commands' `MAX_FILE_BYTES` (512 KB, `commands/fs.rs`) is the hard ceiling; curation is manual via the editor.
- **UI.** `ClaudeMdEditor` (organism) gained a 4th tab for `scratch-memory.md`, whose `relPath` is `.atelier/scratch-memory.md` (relative to the workspace folder, not the workspace root, unlike the other three files). Its local saves route through `write_atelier_file` instead of `write_text_file` so the gitignore entry gets ensured; remote saves are unchanged (`remote_write_text_file`).

## Machine identity

Each of the 3 personal machines gets a stable identity in the shared backend, via explicit pairing (not auto-registration from hostname) — the first launch on a new machine shows `MachinePairingDialog`, which reads the OS hostname (Rust `get_hostname` command, shells out to `hostname` since no plugin exposes it) and calls `POST /machines` with a user-chosen name. The backend mints `id` (deliberately not client-minted, unlike `workspaces`/`connections` — pairing is inherently an online, server-arbitrated operation). The result persists in the desktop's `config.json` (`store/machine.ts`, alongside `backendUrl`). `GET /machines` computes an `online` field directly from the control-socket registry (`isMachineOnline`, below) — no separate heartbeat or timestamp heuristic.

`workspaces.homeMachineId` binds a local (non-`remoteHost`) workspace to whichever machine created it — `store/workspaces.ts`'s `create` action sets it to `useMachine.getState().machineId` (null for SSH workspaces, always launchable from anywhere; also null if unpaired). `store/machines.ts` (plural — distinct from `store/machine.ts`'s single own-identity store) caches `GET /machines` for the launcher UI to resolve a home machine's name/online status. `App.tsx` derives `canLaunchWorkspace` (`lib/workspaceMachine.ts`) to gate the New terminal/New session/LaunchPopover affordances (and their keyboard shortcuts) to the home machine — watching an existing session via `WatchPopover` stays available regardless, since that already works from any machine. `WorkspaceRow` shows a passive `HomeMachineIcon` when a workspace is homed elsewhere.

`sessions.ownerMachineId`/`controllerMachineId` let a session's input eventually be exclusively controlled by one machine at a time; relay-launch (below) is the first thing to actually populate them.

Each paired machine now also holds a persistent **control socket** — `GET /machines/:id/control` (`apps/backend/src/ws/machine-control.ts`), registered from the desktop's `MachineControlClient` (`apps/desktop/src/lib/MachineControlClient.ts`) once paired against a configured backend. Unlike the per-session watcher registry in `broadcast.ts` (many sockets fan out per session), this is a 1:1 `Map<machineId, WebSocket>` — a machine only ever runs one desktop instance against a given backend; a second connection for the same id supersedes (and closes) the first. `sendCommand(machineId, command)` and `isMachineOnline(machineId)` are exported for relay-launch to call. The client reconnects with exponential backoff on an unexpected drop (unlike `PtyWatcher`, which just stops delivering frames) — a dropped control connection directly gates whether other machines can reach this one. If the backend no longer recognizes a machine id (e.g. its DB was reset), it closes that machine's control socket with code `1008`; `MachineControlClient` treats this as terminal (no reconnect) and clears the desktop's local pairing so `MachinePairingDialog` reappears — the same recovery path a REST-heartbeat 404 used to trigger before the heartbeat was removed.

**Relay launch** lets machine B trigger a session on machine A's workspace and watch it live, reusing the existing session-creation/ingest/watch plumbing end to end — the only new wire path is the control-socket round trip that tells A to spawn locally. `POST /workspaces/:id/relay-launch` (`apps/backend/src/routes/workspaces.ts`) resolves the workspace's `homeMachineId` (400 if null — SSH workspaces are launchable directly from anywhere already), checks `isMachineOnline` (409 if not), then `sendCommand`s A a `launchWorkspace{requestId, workspaceId, requestingMachineId}` over its control socket and awaits a matching `launchAck`/`launchError` via `awaitLaunchAck(requestId, targetMachineId)` (`ws/machine-control.ts`'s `pendingLaunches` map, 15s timeout → 504) — the message handler only resolves a pending entry from the socket registered for `targetMachineId`, not from whichever socket happens to deliver a frame with a matching `requestId` — closing the case where a machine connected on its own control socket could resolve someone else's pending launch by echoing a matching `requestId` (impersonating the target machine's socket itself is a separate, still-open gap under the accepted no-auth baseline, since a control socket's machine identity is just an unauthenticated URL param). On A, `MachineControlClient.handleCommand` resolves the workspace locally, calls `buildCommand`, and spawns it headlessly via the new `spawnSession.ts` (a standalone mint→start-pty→wire-`PtyStreamer` function, deliberately **not** extracted from `usePtySession.ts` — that hook's effect is tightly coupled to a mounted `XTerm` instance in ways a headless relay session has no use for, so duplicating the small mint/start/wire chain carried far less regression risk than surgically pulling a shared core out of it) — the resulting session carries explicit `ownerMachineId: A`/`controllerMachineId: B`. A acks with the new session's id, sends it back over the control socket, and shows a passive toast ("Hosting a remote session") rather than a full pane. B's `App.tsx` (`requestRemoteLaunch`) then watches that session exactly as it would any other (`addWatchSession`), and is already the controller since `controllerMachineId` was set at creation. The launcher header shows "Request remote launch" instead of a plain "Homed on \<machine\>" label when the home machine is online (`resolveHomeMachine(...).online`), disabled when this machine isn't paired (nothing to send as `requestingMachineId`); offline stays a disabled label since relaying to an unreachable machine can't work.

**Relay input + exclusive control** lets a watcher drive a relay-launched session instead of only observing it, gated so exactly one machine ("the controller") may send input at a time. `GET /sessions/:id/watch` (`apps/backend/src/ws/pty-watch.ts`) now accepts an optional `?machineId=` query param — the desktop client passes its own paired id; the read-only web viewer passes none. Each connection tracks the session's `controllerMachineId` **in memory** (seeded once from the initial `getSession` read, then kept current by intercepting `controlChanged` broadcasts meant for this socket — see below), rather than re-reading the DB per keystroke: that avoids both a query per input frame and a real ordering hazard (concurrent frames' DB reads can resolve out of order and reorder typed input). A watcher sends `{type:"input", data}` frames (`PtyWatchInputSchema`); the route checks the sender's `machineId` against that in-memory value and either relays it to the owner machine's control socket as a `writeInput` command (`sendCommand(ownerMachineId, {type:"writeInput", ...})`) or replies `{type:"controlDenied"}` — best-effort like every other cross-machine relay in this app, so an offline owner just silently drops the input rather than surfacing a new error frame. On the owning machine, `MachineControlClient` now tracks a `Map<backend sessionId, local ptySessionId>` (populated when `spawnSession` returns, cleared on pty exit) so a `writeInput` command can find the right local PTY to write to via `tauriTransport.write`.

The `backlog` and `controlChanged` frames never carry the session's raw `ownerMachineId`/`controllerMachineId` to the client — only a per-connection `isController: boolean` plus `ownerMachineId` **when this connection is the controller** (needed to release control back to the owner). Shipping the raw ids to every watcher would hand any watcher exactly the value it needs to reconnect with a spoofed `?machineId=` and gain input access, defeating exclusive control outright — `pty-watch.ts`'s existing outbound-message filter (already used to dedup backlog/live chunk delivery) intercepts `controlChanged` frames from `broadcast.ts` and rewrites them into this personalized shape before they reach the socket, so `broadcast.ts` itself is untouched and keeps broadcasting one shared, non-personalized message.

`POST /sessions/:id/take-control` (`apps/backend/src/routes/sessions.ts`, delegating to `db/sessions.ts`'s `takeControl`) reassigns `controllerMachineId` to any paired machine (validated via `machineExists`, same no-auth-baseline gate as relay-launch) and `NOTIFY`s a new `controlChanged` kind (`db/listener.ts`), fanned out to every watcher of that session via `broadcast.ts` — unlike a `chunk`/`closed` notification, `controlChanged` does **not** close the watcher sockets, just informs them. "Releasing" control reuses this same endpoint with no dedicated release route: the current controller simply calls take-control naming the session's `ownerMachineId` (which it alone was told), handing control back the same way take-control hands it to anyone else. **Auto-revert**: when the current controller's watch socket disconnects, `db/sessions.ts`'s `revertControlToOwner` atomically reassigns `controllerMachineId` back to `ownerMachineId` (conditioned on the disconnecting machine still being the controller, so a take-control race can't be clobbered) and fires the same `controlChanged` NOTIFY. `takeControl` and `revertControlToOwner` share a `setController` transaction helper (update + conditional NOTIFY) rather than duplicating that shape.

On the desktop, `usePtyWatch` tracks control state from the backlog/`controlChanged` frames, wires `term.onData` to `PtyWatcher.sendInput` only while this machine is the controller, and reports state up via an `onControlChange` callback threaded through `Terminal` → `SessionPane`. `SessionPane` renders a new `ControlHandoffBar` organism above a watch pane's terminal — "Watching (read-only)" + "Take control", or "In control" + "Release control" — calling `backendClient.takeControl` for either action.

**Tray/background support** keeps the app reachable (control socket connected) even when its window isn't open — a prerequisite for relay-launch actually working against a machine nobody's looking at. `apps/desktop/src-tauri/src/lib.rs` registers a system tray icon (`tray-icon` Cargo feature) with a "Show Atelier" / "Quit" menu, plus an `on_window_event` hook that intercepts every `CloseRequested` and calls `window.hide()` + `api.prevent_close()` instead of letting the window (and, since it's the only window, the process) close — so the X button always backgrounds the app rather than exiting it. The tray icon's left-click and its "Show Atelier" item both unminimize/show/focus the main window. Because hiding the window never terminates anything, the previous close-time "Agents are still running, quit anyway?" confirm dialog no longer applies to the X button; that check moved to the tray's "Quit" item instead, which is the only path that actually exits — a Rust-side `app.emit("tray://quit-requested", ())` asks the frontend (`App.tsx`) to run the same busy-check-and-confirm flow it used to run on close, then `getCurrentWindow().destroy()`s the window (which bypasses the hide-intercept, since `destroy()` doesn't fire `CloseRequested`) to actually exit.

Multi-machine support (machine identity/pairing, workspace-machine binding, the per-machine control socket, relay launch, relay input/exclusive control, and tray/background support above) is in place. Current scope and what's still open live in [GitLab milestones](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/milestones), not here.
