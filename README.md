# Atelier

A self-hosted Agent Development Environment.

Atelier is a desktop app for driving Claude Code (and later other agents) the same way from any machine. 1.x is a single-machine local app: pick a folder, pick an agent, launch it in an embedded terminal. Future versions extract the runtime to a Kubernetes backend so state and tooling sync across multiple computers.

> Status: 1.1.0 shipped (workspaces). 2.0.0 (k8s backend split) not started.

## Stack

- **Shell:** Tauri 2 (Rust)
- **Frontend:** React 19, TypeScript, Vite
- **UI:** Tailwind v4, shadcn/ui (radix-nova preset, neutral base)
- **Terminal:** xterm.js with the WebGL renderer
- **PTY:** `portable-pty` (Rust)
- **State:** Zustand
- **Package manager:** pnpm 11

## Prerequisites

- Node 20+
- pnpm 11+
- Rust (stable, MSVC toolchain on Windows)
- On Windows: Visual Studio Build Tools 2022 with the C++ workload

## Develop

```sh
pnpm install
pnpm tauri dev
```

The first `pnpm tauri dev` compiles the full Rust dependency tree (a few minutes). Subsequent runs are incremental and fast.

## Build

```sh
pnpm tauri build
```

Output bundles land in `src-tauri/target/release/bundle/`.

## Project layout

```
src/
  components/     React components (Terminal, SessionBar, ui/*)
  store/          Zustand stores
  lib/            Utilities (cn helper, etc.)
src-tauri/
  src/lib.rs      Tauri commands and plugin registration
  Cargo.toml      Rust dependencies
  capabilities/   Tauri permission grants
docs/
  project-plan.md Vision, goals, non-goals, cross-cutting questions, roadmap index
  phases/         One file per phase (scope, status, checklist, open questions)
  architecture.md How the pieces fit, PTY lifecycle, agent invocation
  development.md  Dev loop, gotchas, how to add agents / commands / plugins
```

## Documentation

See `docs/` for in-depth references:

- [`docs/project-plan.md`](docs/project-plan.md) — vision and roadmap index
- [`docs/phases/`](docs/phases) — per-phase scope, status, and open questions
- [`docs/architecture.md`](docs/architecture.md) — system architecture and runtime flow
- [`docs/development.md`](docs/development.md) — local setup, dev loop, gotchas, how-to recipes
