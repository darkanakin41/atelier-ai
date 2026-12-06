# Atelier

A self-hosted Agent Development Environment.

Atelier is a desktop app for driving Claude Code (and later other agents) — pick a folder, pick an agent, launch it in an embedded terminal, local or over SSH.

> Current scope, status, and roadmap live in [GitHub milestones](https://github.com/darkanakin41/atelier-ai/milestones) and [issues](https://github.com/darkanakin41/atelier-ai/issues) — not here.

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
pnpm dev
```

The first `pnpm dev` compiles the full Rust dependency tree (a few minutes). Subsequent runs are incremental and fast.

## Build

```sh
pnpm build:desktop:linux
pnpm build:desktop:windows
```

Output bundles land in `apps/desktop/src-tauri/target/release/bundle/`.

Releases ship from CI to [GitHub releases](https://github.com/darkanakin41/atelier-ai/releases), and installed apps update from there: see [`docs/releasing.md`](docs/releasing.md).

## Project layout

pnpm monorepo:

```
apps/
  desktop/        Tauri 2 + React desktop app (@atelier/desktop)
    src/          React components (Atomic Design), Zustand stores, lib/
    src-tauri/    Rust: Tauri commands, Cargo.toml, capabilities/
packages/
  shared/         TypeScript types + Zod schemas shared across packages (@atelier/shared)
docs/
  vision.md        The short "what and why" (vision, problem)
  architecture.md  How the pieces fit, PTY lifecycle, agent invocation
  development.md   Dev loop, gotchas, how to add agents / commands / plugins
```

## Documentation

See `docs/` for in-depth references:

- [`docs/vision.md`](docs/vision.md) — the short "what and why"
- [GitHub milestones](https://github.com/darkanakin41/atelier-ai/milestones) — scope, status, roadmap, and open questions (issues) — the only source for planning
- [`docs/architecture.md`](docs/architecture.md) — system architecture and runtime flow
- [`docs/development.md`](docs/development.md) — local setup, dev loop, gotchas, how-to recipes

## Competitors/references

* [crynta/terax-ai](https://github.com/crynta/terax-ai)
* [stablyai/orca](https://github.com/stablyai/orca)
* [ogulcancelik/herdr](https://github.com/ogulcancelik/herdr)
* [Conductor](https://www.conductor.build/) — macOS app for parallel Claude Code + Codex agents, each in an isolated git worktree (built-in diff viewer, PR creation, run/preview)

## Licence

Apache-2.0, see [LICENSE](LICENSE).
