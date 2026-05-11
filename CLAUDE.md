# Atelier — Claude Code instructions

Atelier is a Tauri 2 + React desktop app — a self-hosted Agent Development Environment. The 1.x line is a single-machine local app: pick a folder, pick an agent, launch it in an embedded terminal. The long-term goal is a k8s-hosted backend with thin clients per machine (2.0.0+), but that work has not started.

## Documentation

Project documentation lives in `docs/`:

- `docs/project-plan.md` — vision, goals, non-goals, cross-cutting open questions, and the index of phases
- `docs/phases/<semver>.md` — one file per phase, named with its semver tag (e.g. `1.0.0.md`, `1.1.0.md`, `2.0.0.md`)
- `docs/architecture.md` — components, PTY lifecycle, state flow, agent invocation
- `docs/development.md` — prereqs, dev loop, gotchas, how to add agents / commands / components / plugins

**Keep docs current as the project moves forward.** When a change alters how things fit together (a new Tauri command, a new agent shape, a new gotcha, a 2.0.0 piece landing), update the relevant `docs/*.md` in the same change. The README and this file are entry points; `docs/` is the source of truth for "how does this actually work."

## Stack

- Tauri 2 (Rust) on the desktop side
- React 19 + TypeScript + Vite on the frontend
- Tailwind v4 + shadcn/ui (radix-nova preset, neutral base)
- xterm.js (WebGL renderer) for the terminal
- `portable-pty` for spawning/streaming the agent process
- Zustand for state
- pnpm 11 for packages

## Where things live

| Concern | Path |
| --- | --- |
| React components | `src/components/` |
| shadcn primitives | `src/components/ui/` |
| Zustand stores | `src/store/` |
| Utility helpers (cn, etc.) | `src/lib/` |
| Tauri commands + plugin registration | `src-tauri/src/lib.rs` |
| Rust deps | `src-tauri/Cargo.toml` |
| Permission grants | `src-tauri/capabilities/default.json` |
| Agent definitions | `src/lib/agents.ts` (the `AGENTS` map) |
| Workspace persistence | `src/store/workspaces.ts` (writes `workspaces.json` via `tauri-plugin-store`) |

Use the `@/*` path alias for `src/*` imports.

## Development

- `pnpm tauri dev` — full dev loop. Vite HMR for the frontend; Tauri rebuilds Rust on `src-tauri/**` changes.
- The dev server pins port 1420 — don't start two `tauri dev` processes concurrently.
- For UI-only work, edit `src/**` and Vite will hot-reload without recompiling Rust.

## Conventions

- Default to writing **no comments**. Only add a comment when the *why* is non-obvious (a workaround, a subtle invariant, a constraint that would surprise a reader). Don't explain what well-named code already says.
- Don't add error handling, fallbacks, or validation for scenarios that can't happen. Trust internal call sites and framework guarantees. Only validate at boundaries (user input, OS calls, external IO).
- Prefer editing existing files over creating new ones. Don't introduce premature abstractions — three similar lines beats a half-baked helper.
- For Tauri commands: keep them as plain functions in `src-tauri/src/lib.rs` unless the file gets long enough to justify a module split. Expose them via `tauri::generate_handler![...]`.
- For new agents: add an entry to `AGENTS` in `src/lib/agents.ts`. On Windows, host the agent under `pwsh.exe -NoLogo -NoProfile -Command <agent>` so `.cmd` shims resolve.

## Quirks worth knowing

- **pnpm 11 ignored builds.** New deps with postinstall scripts (esbuild, msw, etc.) are blocked until approved in `pnpm-workspace.yaml` under `allowBuilds:`. If `pnpm install` exits 1 with `[ERR_PNPM_IGNORED_BUILDS]`, set the listed package to `true` (or `false` if it's not needed) in that file and re-run.
- **PATH refresh after Rust install.** A fresh PowerShell session won't see `cargo`/`rustc` until either (a) the shell is reopened or (b) `$env:Path` is rebuilt from Machine + User env vars. Tauri dev fails with `program not found` if launched from a stale shell.
- **shadcn CLI.** The init has already run with `-t vite -b radix -p nova`. New components can be added with `pnpm dlx shadcn@latest add <name> -y` — `-y` skips the prompts and silently skips files that already exist.

## Architecture notes

- The Rust side owns one PTY at a time. `pty_start` spawns a child via `portable-pty`, streams its output back through the `pty-data` Tauri event, and accepts input via the `pty_write` command. Resize via `pty_resize`, kill via `pty_kill`.
- The frontend Terminal component is keyed on `sessionKey` from the session store — clicking Launch bumps the key, which remounts the terminal and starts a fresh PTY (the old one is killed during unmount).
- 1.1.0 supports multiple workspaces with one terminal each, running concurrently. Multi-terminal per workspace is deferred.

## Out of scope for now

- Backend services, sync, remote execution — 2.0.0+
- Multi-provider abstraction (only Claude Code for now)
- Mobile / web client
