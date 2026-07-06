# Atelier

A self-hosted Agent Development Environment.

Atelier is a desktop app for driving Claude Code (and later other agents) the same way from any machine. 1.x is a single-machine local app: pick a folder, pick an agent, launch it in an embedded terminal. Future versions extract the runtime to a Kubernetes backend so state and tooling sync across multiple computers.

> Status: 2.0.0 (centralized storage backend) complete. 2.1.0 (backlog) and 2.2.0 (Board Spaces) in progress.

## Stack

- **Shell:** Tauri 2 (Rust)
- **Frontend:** React 19, TypeScript, Vite
- **UI:** Tailwind v4, shadcn/ui (radix-nova preset, neutral base)
- **Terminal:** xterm.js with the WebGL renderer
- **PTY:** `portable-pty` (Rust)
- **State:** Zustand
- **Backend:** Node.js + Fastify + Drizzle ORM, PostgreSQL storage (2.0.0+)
- **Package manager:** pnpm 11

## Prerequisites

- Node 20+
- pnpm 11+
- Rust (stable, MSVC toolchain on Windows)
- On Windows: Visual Studio Build Tools 2022 with the C++ workload

## Develop

```sh
pnpm install
pnpm dev
```

The first `pnpm dev` compiles the full Rust dependency tree (a few minutes). Subsequent runs are incremental and fast.

## Build

```sh
pnpm build:desktop:linux
pnpm build:desktop:windows
```

Output bundles land in `apps/desktop/src-tauri/target/release/bundle/`.

## Project layout

pnpm monorepo:

```
apps/
  desktop/        Tauri 2 + React desktop app (@atelier/desktop)
    src/          React components (Atomic Design), Zustand stores, lib/
    src-tauri/    Rust: Tauri commands, Cargo.toml, capabilities/
  backend/        Fastify REST + WebSocket storage service (@atelier/backend, 2.0.0+)
packages/
  shared/         TypeScript types + Zod schemas shared across packages (@atelier/shared)
docs/
  project-plan.md Vision, goals, non-goals, cross-cutting questions, high-level roadmap
  architecture.md How the pieces fit, PTY lifecycle, agent invocation
  development.md  Dev loop, gotchas, how to add agents / commands / plugins
```

## Documentation

See `docs/` for in-depth references:

- [`docs/project-plan.md`](docs/project-plan.md) — vision and high-level roadmap
- [GitLab milestones](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/milestones) — per-version scope, status, and open questions (issues)
- [`docs/architecture.md`](docs/architecture.md) — system architecture and runtime flow
- [`docs/development.md`](docs/development.md) — local setup, dev loop, gotchas, how-to recipes

## Competitors/references

* [crynta/terax-ai](https://github.com/crynta/terax-ai)
* [stablyai/orca](https://github.com/stablyai/orca)
* [ogulcancelik/herdr](https://github.com/ogulcancelik/herdr)
* [Conductor](https://www.conductor.build/) — macOS app for parallel Claude Code + Codex agents, each in an isolated git worktree (built-in diff viewer, PR creation, run/preview)
