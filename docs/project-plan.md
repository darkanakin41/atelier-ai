# Project plan

> Status: 1.5.0 complete · 2.0.0 not started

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

- Public / internet exposure — locked to my 3 machines
- Mobile or browser-from-anywhere access
- Multi-user / team collaboration

## Target architecture

- **Backend** — service on the k8s homelab. Holds conversation store, memory, MCP server registry, hook configs, agent runtime
- **Clients** — one per machine; talks to the backend over the homelab network
- **Provider layer** — abstraction so Claude Code is swappable for other agent backends later

## Repository

- **Local path:** `G:\projects\node\atelier-ai`
- **Remote:** https://gitlab.local.darkanakin41.com/project/atelier-ai

## Roadmap

Phases use semver names (major bump = architectural shift, minor bump = sub-milestone). Each one has its own file under [`phases/`](phases/) with scope, status, checklists, and phase-specific open questions.

| Version | Title | Status | Doc |
| --- | --- | --- | --- |
| 1.0.0 | Local UI | complete | [`phases/1.0.0.md`](phases/1.0.0.md) |
| 1.1.0 | Workspaces | complete | [`phases/1.1.0.md`](phases/1.1.0.md) |
| 1.2.0 | Multi-session workspaces | complete | [`phases/1.2.0.md`](phases/1.2.0.md) |
| 1.3.0 | Remote machines (SSH) | complete | [`phases/1.3.0.md`](phases/1.3.0.md) |
| 1.4.0 | Workspace launcher page | complete | [`phases/1.4.0.md`](phases/1.4.0.md) |
| 1.5.0 | Phosphor command UI | complete | [`phases/1.5.0.md`](phases/1.5.0.md) |
| 2.0.0 | Centralized storage backend | not started | [`phases/2.0.0.md`](phases/2.0.0.md) |
| 3.0.0 | Multi-machine | not started | [`phases/3.0.0.md`](phases/3.0.0.md) |
| 4.0.0 | Tooling parity | not started | [`phases/4.0.0.md`](phases/4.0.0.md) |
| 5.0.0 | Provider abstraction | not started | [`phases/5.0.0.md`](phases/5.0.0.md) |

## Cross-cutting open questions

Phase-specific questions live in each phase doc. These span multiple phases.

- **Client form factor.** Native desktop is the 1.0.0 choice. Worth revisiting before 3.0.0 — does a web client make sense for the remote machine, or do we stick with native everywhere? In 2.0.0 agents stay local so Tauri is unchanged; re-evaluate at 3.0.0.
- **Naming and identity.** As soon as we have a backend, we have a single source-of-truth identity for "my workspaces" / "my agent runs" / "my tools." Need a consistent model that doesn't have to be re-thought at every phase boundary.
