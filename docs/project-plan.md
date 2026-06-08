# Project plan

> Status: 2.0.0 complete · 3.0.0 not started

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

Planning lives in GitLab. Each version is a [milestone](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/milestones); scope, status, checklists, and open questions are tracked as issues (epics group their tasks via an `epic::<slug>` label). This doc keeps only the high-level shape.

| Version | Title | Status |
| --- | --- | --- |
| 1.0.0 | Local UI | complete |
| 1.1.0 | Workspaces | complete |
| 1.2.0 | Multi-session workspaces | complete |
| 1.3.0 | Remote machines (SSH) | complete |
| 1.4.0 | Workspace launcher page | complete |
| 1.5.0 | Phosphor command UI | complete |
| 2.0.0 | Centralized storage backend | complete |
| 2.1.0 | Backlog (un-phased open work) | in progress |
| 2.2.0 | Board Spaces (ticketing integration) | in progress |
| 3.0.0 | Multi-machine | not started |
| 4.0.0 | Tooling parity | not started |
| 5.0.0 | Provider abstraction | not started |

## Cross-cutting open questions

Per-version questions are tracked as `Decide —` issues under each milestone in GitLab. These span multiple versions.

- **Client form factor.** Native desktop is the 1.0.0 choice. Worth revisiting before 3.0.0 — does a web client make sense for the remote machine, or do we stick with native everywhere? In 2.0.0 agents stay local so Tauri is unchanged; re-evaluate at 3.0.0.
- **Naming and identity.** As soon as we have a backend, we have a single source-of-truth identity for "my workspaces" / "my agent runs" / "my tools." Need a consistent model that doesn't have to be re-thought at every phase boundary.
