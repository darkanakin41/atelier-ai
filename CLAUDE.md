# Atelier — Claude Code instructions

Atelier is a Tauri 2 + React desktop app — a self-hosted Agent Development Environment. Pick a folder, pick an agent, launch it in an embedded terminal — local or over SSH to a remote host. A centralized backend (Fastify + Postgres, on a k8s homelab) syncs conversations, sessions, and workspace state across machines — see `docs/project-plan.md` for the vision (single source of truth across machines, provider-agnostic core) and the roadmap (2.0.0 centralized storage backend and 3.0.0 multi-machine are both **complete**; 4.0.0 tooling parity and 5.0.0 provider abstraction are not started).

## Documentation

Project documentation lives in `docs/`:

- `docs/project-plan.md` — vision, goals, non-goals, cross-cutting open questions, and the high-level roadmap
- `docs/architecture.md` — components, PTY lifecycle, state flow, agent invocation
- `docs/development.md` — prereqs, dev loop, gotchas, how to add agents / commands / components / plugins

**Planning lives in GitLab, not in docs.** Each version is a milestone; scope, status, checklists, and open questions are issues (epics group tasks via an `epic::<slug>` label). There are no per-phase docs — `docs/project-plan.md` keeps only the high-level shape and links to the milestones.

**Keep docs current as the project moves forward.** When a change alters how things fit together (a new Tauri command, a new agent shape, a new gotcha, a backend piece landing), update the relevant `docs/*.md` in the same change. The README and this file are entry points; `docs/` is the source of truth for "how does this actually work."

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
| `@atelier/web` | `apps/web/` | Vite + React 19 browser client (no Tauri), mirrors the desktop UI (SessionList, SessionView, Terminal, WorkspaceList) against the backend — evaluating the "client form factor" open question from `docs/project-plan.md` |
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
| SSH connection + remote fs | `apps/desktop/src-tauri/src/commands/ssh.rs`, `commands::remote_file` |
| Agent status hooks (install/uninstall) | `apps/desktop/src-tauri/src/commands/status_hooks.rs` |
| Agent status watch (local file + remote SSH poll) | `apps/desktop/src-tauri/src/commands/status_watch.rs`, `apps/desktop/src/lib/statusTransport.ts` |
| Backend routes | `apps/backend/src/routes/` |
| Backend DB schema | `apps/backend/src/db/schema.ts` |
| Shared types + schemas | `packages/shared/src/types/` |

Use the `@/*` path alias for `apps/desktop/src/*` imports (desktop only).
Use `@atelier/shared` for types shared across packages.

## Development

- `pnpm dev` (root) or `pnpm tauri:dev` (from `apps/desktop/`) — full desktop dev loop. Vite HMR for the frontend; Tauri rebuilds Rust on `src-tauri/**` changes.
- `pnpm dev:all` (root) — runs the backend dev server and the desktop app together via `concurrently`. Requires the backend `.env` and a reachable Postgres.
- The dev server pins port 1420 — don't start two `tauri dev` processes concurrently.
- For UI-only work, edit `apps/desktop/src/**` and Vite will hot-reload without recompiling Rust.
- Backend dev: `pnpm dev` from `apps/backend/` — runs `tsx watch` with auto-reload. Requires `DATABASE_URL` set (copy `.env.example` → `.env`).

## Conventions

- Default to writing **no comments**. Only add a comment when the *why* is non-obvious (a workaround, a subtle invariant, a constraint that would surprise a reader). Don't explain what well-named code already says.
- Don't add error handling, fallbacks, or validation for scenarios that can't happen. Trust internal call sites and framework guarantees. Only validate at boundaries (user input, OS calls, external IO).
- Prefer editing existing files over creating new ones. Don't introduce premature abstractions — three similar lines beats a half-baked helper.
- For Tauri commands: add them to the relevant module under `apps/desktop/src-tauri/src/commands/` (or a new module if none fits). Expose them via `tauri::generate_handler![...]` in `lib.rs`.
- For new agents: add an entry to `AGENTS` in `apps/desktop/src/lib/agents.ts`. On Windows, host the agent under `pwsh.exe -NoLogo -NoProfile -Command <agent>` so `.cmd` shims resolve.

### Testing

Every new module must be accompanied by unit tests. This is not optional.

- **Pure functions and utilities** (`src/lib/`, `packages/shared/`) — test all non-trivial branches. Aim for full branch coverage.
- **Zustand stores** — test each action: use `vi.hoisted` + class mocks for `LazyStore`, call actions via `store.getState()`, assert on state and mock call args.
- **React components with logic** (organisms, stateful molecules) — test rendering, user interactions, and callback contracts using `@testing-library/react`. Mock store dependencies with `vi.mock` + `vi.hoisted`.
- **Zod schemas** (`packages/shared/src/types/`) — test valid payloads, each rejection path, and nullable/optional fields.
- **Skip** tests for: pure JSX with no branching logic, trivial re-exports, ShadCN compound components, and Tauri IPC wrappers (those need integration tests outside unit scope).

When extracting a private helper out of a component to make it testable (e.g. `parseDiff` from `GitDiffViewer`), put it in `src/lib/` and import it back. Don't leave testable logic buried inside a component.

Test file naming: `<module>.test.ts` / `<Component>.test.tsx` alongside the source file. Use `vi.hoisted` for any mock values referenced inside `vi.mock` factories. Use `LazyStore: class { ... }` (not arrow functions) when mocking constructors.

### Accessibility

Every native form field (`<input>`, `<textarea>`, `<select>`) must have:
- An `id` or `name` attribute.
- An associated label — either a `<label htmlFor="…">` or an `aria-label` / `aria-labelledby` attribute.

### D.R.Y. — extract duplication immediately

When the same logic, data shape, or visual pattern appears in two or more places, extract it rather than duplicating it — whether that's a utility function, a hook, a Rust helper, or a UI component.

- Before writing new code, search the codebase for something that already does the same thing — reuse it.
- If two callsites share the same logic or shape, extract a shared abstraction on the spot rather than deferring it.
- **This rule overrides the default "rule of three" guidance: in this project, duplication = extract immediately.**

### UI: Atomic Design

All UI components are organised by Atomic Design level:

```
apps/desktop/src/components/atoms/       # Smallest indivisible UI primitives — ShadCN primitives (badge, button, card, …),
                                         #   StatusDot, GlowCard, PulseDot, BrandIcons
apps/desktop/src/components/molecules/   # Small compositions of atoms — ActivityPill, SessionStatusBadge,
                                         #   StatCard, PermissionList
apps/desktop/src/components/organisms/   # Larger self-contained sections — SessionRow, ClaudeMdEditor,
                                         #   CommandPalette, Header, Sidebar, PermissionGate, charts/*
apps/desktop/src/components/templates/   # Page-level layouts with named slots — AppShell
```

`apps/desktop/src/components/ui/` holds ShadCN compound primitives (button, context-menu, dialog, input, label, select, sonner, tabs); these follow ShadCN's own conventions and are exempt from the one-component-per-file rule. There are no `src/components/layout/`, `src/components/charts/`, or `src/components/icons/` folders — everything else has been migrated to Atomic Design levels.

Decision guide:
- Renders raw HTML / a single visual element with no internal composition → **atom**
- Combines 2–3 atoms into a small reusable unit → **molecule**
- A complete UI block with its own state or significant layout (rows, cards, lists, alerts, charts) → **organism**
- Reusable page skeleton with named slots → **template**

Component-specific types and variant definitions live in the same file as their component. Pure data utilities (formatters, constants, mappers) go under `apps/desktop/src/lib/`, not in the component tree.

### UI: one component per file

Each `.tsx` file must export exactly one React component. Do not define multiple named components (`function Foo`, `const Foo = …`) in the same file.

- Extract every secondary component to its own file in the appropriate Atomic Design folder.
- Tiny render helpers that are purely presentational (< 5 lines, no props interface, never reused) may be written as plain functions inside the same file — but if in doubt, extract.
- **Exception:** ShadCN compound-component files (`Card`, `Table`, `Select`, `Tabs`, `Tooltip`, `Skeleton`, etc.) follow ShadCN's own conventions and may keep their sub-parts together.

When adding a new component that lives alongside an existing one in a page file, move it out before committing.

### Parallelising work with subagents

When a task decomposes into independent subtasks (different files, different features, no shared state), spawn parallel subagents rather than working sequentially. Each subagent should receive a self-contained prompt with full context. Collect all results before moving on to dependent work.

Example pattern:
> Sequential: plan → subagent A (page X) + subagent B (page Y) running in parallel → verify both → commit

Do not spawn subagents for tasks that share state mid-flight (e.g. two agents editing the same file), or for trivial single-file changes.

## Quirks worth knowing

- **pnpm 11 ignored builds.** New deps with postinstall scripts (esbuild, msw, etc.) are blocked until approved in `pnpm-workspace.yaml` under `allowBuilds:`. If `pnpm install` exits 1 with `[ERR_PNPM_IGNORED_BUILDS]`, set the listed package to `true` (or `false` if it's not needed) in that file and re-run.
- **PATH refresh after Rust install.** A fresh PowerShell session won't see `cargo`/`rustc` until either (a) the shell is reopened or (b) `$env:Path` is rebuilt from Machine + User env vars. Tauri dev fails with `program not found` if launched from a stale shell.
- **shadcn CLI.** The init has already run with `-t vite -b radix -p nova`. New components can be added with `pnpm dlx shadcn@latest add <name> -y` — `-y` skips the prompts and silently skips files that already exist.

## Architecture notes

- The Rust side keeps a `Mutex<HashMap<String, PtySession>>` (`commands::pty::PtyMap`), so multiple PTYs run concurrently, one per pane/session id. `pty_start` spawns a child via `portable-pty`, streams its output back over a per-session Tauri `Channel` (not a global event), and accepts input via the `pty_write` command. Resize via `pty_resize`, kill via `pty_kill`.
- The frontend Terminal component is keyed on `sessionKey` from the session store — clicking Launch bumps the key, which remounts the terminal and starts a fresh PTY (the old one is killed during unmount).
- Tauri commands live in `src-tauri/src/commands/*` modules (e.g. `commands::pty`, `commands::ssh`, `commands::fs`), registered via `tauri::generate_handler![...]` in `lib.rs`.
- 1.2.0 shipped multi-session workspaces (split panes): a workspace can host multiple concurrent panes/terminals, not just one.
- **Agent status hooks** (`status_hooks.rs`) install env-gated Claude Code hooks (`UserPromptSubmit`→started, `Stop`→done, `Notification`/`permission_prompt`→blocked, `PreToolUse`→tool, captured via a `--status-hook-tool` relay for tool name/target) into `~/.claude/settings.json`, locally or on a remote host over SSH. `status_watch.rs` tails the resulting JSONL status file — a `notify` file watcher locally, a 1s multiplexed-SSH `tail` poll loop remotely — and both emit the same `status-event` Tauri event consumed by `statusTransport.ts` and the sidebar/workspace-row UI.
- **SSH remote sessions** (`commands::ssh`): host parsing from `~/.ssh/config`, connection-multiplexed exec, remote `ls`, and remote status watching (shipped in 1.3.0).
- **Backend sync** (`apps/backend`, shipped in 2.0.0/3.0.0): Fastify + Postgres service holding sessions/workspaces/machines, with a `db/listener.ts` (Postgres LISTEN/NOTIFY) + `ws/broadcast.ts` push path to paired clients, and a raw PTY-output ingest/watch pipeline (`ws/pty-ingest.ts`, `db/ptyEvents.ts`) for cross-machine session streaming and take-control. It does not yet carry agent status events (started/blocked/done/tool) — those still only flow through the local file + `status_watch.rs` path.

## Out of scope for now

- Multi-provider abstraction (only Claude Code for now)
- Mobile client
- **Agent-driven control of Atelier.** Atelier is a tool an agent runs *inside*; agents must not be able to drive Atelier itself (no socket/CLI/MCP control surface for creating workspaces/panes, reading other panes' output, or waiting on session state). The human stays in control of the app. Don't propose features in this direction.
