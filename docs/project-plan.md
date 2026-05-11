> Status: Phase 1 complete · Phase 2 not started

## Vision

A self-hosted Agent Development Environment running on the Kubernetes homelab. From any of my 3 computers I connect to the same backend and get the same conversations, memory, MCP servers, hooks, and skills — driving Claude Code (and later other providers) without being tied to a single machine.

## Problem

Claude Code today is a per-machine experience: state, history, MCP servers, and hooks live on whichever laptop I happen to be on. With 3 machines (including a remote one), that means duplicated config, lost context when switching, and no way to start a long-running agent on the remote box and check in from elsewhere.

## Goals

- **State sync** — conversations, memory, project context shared across all 3 machines
- **Unified UI** — one interface, replacing the Warp Terminal / Claude Desktop split
- **Remote execution** — agents run on the homelab; clients are thin
- **Shared tooling** — MCP servers, hooks, skills, settings managed once
- **Provider-agnostic core** — start with Claude Code, design so other LLMs can plug in later

## Non-goals (initial scope)

- Public/internet exposure — locked to my 3 machines
- Mobile or browser-from-anywhere access
- Multi-user / team collaboration

## Architecture (proposed)

- **Backend** — service on the k8s homelab. Holds conversation store, memory, MCP server registry, hook configs, agent runtime
- **Clients** — one per machine; talks to the backend over the homelab network
- **Provider layer** — abstraction so Claude Code is swappable for other agent backends later

## Tech stack (Phase 1)

Inspired by [terax-ai](https://github.com/crynta/terax-ai). Goal: light bundle, modern UI, easy auto-updates.

| Layer | Pick | Why |
| --- | --- | --- |
| Shell | Tauri 2 | ~10 MB bundle, native webview, built-in updater |
| Backend | Rust (thin) | Required by Tauri; Phase 1 only wraps the PTY |
| Frontend | React + TypeScript + Vite | Large ecosystem, fast dev loop |
| UI | shadcn/ui + Tailwind v4 | Polished components, full control |
| Terminal | xterm.js + WebGL addon | De-facto web terminal (VS Code, Hyper) |
| PTY | `portable-pty` (Rust) | Cross-platform, spawns the `claude` process |
| State | Zustand | Tiny, no boilerplate |
| Package mgr | pnpm | Fast, disk-efficient |

**Tradeoff:** Rust is new to me. Phase 1 surface is small (spawn PTY, pipe bytes), but worth tracking as a learning cost.

## Repository

- **Local path:** `G:\projects\node\atelier-ai`
- **Remote:** https://gitlab.local.darkanakin41.com/project/atelier-ai

## Getting started (Phase 1)

- [x] Init the repo at `G:\projects\node\atelier-ai`, push to GitLab
- [x] Scaffold Tauri with the React + TypeScript template (`pnpm create tauri-app`); verify the default window opens
- [x] Add Tailwind v4 + shadcn/ui; render one button to confirm the design system is wired
- [x] Drop xterm.js into a React component; first just echo typed input (no PTY)
- [x] Add `portable-pty` on the Rust side; expose a Tauri command that spawns `pwsh`, pipes stdout to the frontend, accepts stdin from xterm — full working terminal
- [x] Folder picker (Tauri dialog API) + agent dropdown (hardcoded `["Claude Code"]`); store selection in Zustand
- [x] Wire the launch: spawn `claude` (via `pwsh -Command claude`) with `cwd` set to the chosen folder

## Open questions

- Form factor for the client: web app, native desktop, terminal, or mix?
- How to bridge the `claude` CLI runtime into a headless k8s service
- Storage: Postgres? SQLite + replication? Object storage for transcripts?
- Auth between clients and backend (mTLS / Tailscale / homelab-internal only?)
- How to handle filesystem-bound agent work (the agent edits files — whose filesystem?)

## Roadmap (rough)

1. **Phase 1 — Local UI** — a UI running on a single machine, driving Claude Code locally. No backend, no sync, no remote execution.
   - Open a new terminal tab inside the UI
   - Pick a working folder
   - Pick the agent to use (Claude Code only for now)
   - Launch the selected agent in that folder with the chosen configuration
   - Goal: replace the Warp / Claude Desktop split with one interface I actually like using.
2. **Phase 2 — Backend split** — extract state and agent runtime into a service on the k8s homelab; the local UI becomes a client.
3. **Phase 3 — Multi-machine** — bring the other 2 computers in as clients, shared state.
4. **Phase 4 — Tooling parity** — MCP servers, hooks, skills managed centrally.
5. **Phase 5 — Provider abstraction** — second backend (e.g., another LLM) behind the same UI.
