# Server-side Skills — store, merge, and install from the right drawer

**Date:** 2026-06-01
**Status:** Design approved, pre-implementation
**Depends on:** backend app deployed (2.0.0+ line)

## Summary

Add a third tab — `skills` — to the workspace right drawer (alongside `tools`
and `files`). The tab shows a single list that **merges** skills stored on the
backend server with skills present locally (both user-level `~/.claude/skills/`
and project-level `<folder>/.claude/skills/`). Selecting a skill opens an
in-panel detail screen that surfaces per-location status and the contextual
actions: install, update, or upload.

"Install" writes a skill's full file tree to disk so the workspace's Claude
Code agent discovers it. There is no mechanism to push a skill into a running
PTY — a skill becomes available because its files exist on disk.

## Goals

- Store full skill folders (not just `SKILL.md`) on the backend.
- Show a unified, name-keyed list merging server + local skills.
- From a per-skill detail screen, install/update a server skill locally, or
  upload a local-only skill to the server.

## Non-goals (deferred)

- In-app skill *editing* / authoring.
- Deleting a skill from the server.
- Drag-and-drop onto the terminal (click-to-act only for v1).
- Editing a skill on the server / pushing local→server *updates* (Upload is
  for server-absent skills only; Update only ever pulls server→local).

## Concepts

A Claude Code skill is a directory: a required `SKILL.md` (with `name` +
`description` frontmatter) plus optional supporting files (`references/*`,
scripts, templates). v1 stores and installs the **whole tree**.

A skill can exist in up to three places, tracked independently (axis C):

- **Server** — the backend store (shared across machines).
- **User-level local** — `~/.claude/skills/<name>/` (global to the machine).
- **Project-level local** — `<workspace folder>/.claude/skills/<name>/`.

For a **remote** workspace (`remoteHost` set), "local" means the remote host:
both user-level and project-level paths resolve on that machine, and installs
write there over SSH.

## Data model (backend — Drizzle / PostgreSQL)

Two tables in `apps/backend/src/db/schema.ts`:

```
skills
  id            uuid pk default random
  name          text not null unique
  description   text not null            -- denormalized from SKILL.md frontmatter
  content_hash  text not null            -- hash over sorted (rel_path, content) set
  created_at    timestamptz not null default now
  updated_at    timestamptz not null default now

skill_files
  id            bigserial pk
  skill_id      uuid not null fk -> skills.id (on delete cascade)
  rel_path      text not null            -- path relative to the skill root, e.g. "SKILL.md", "references/x.md"
  content       bytea not null
  mode          integer                  -- unix file mode, for executable supporting scripts
```

`content_hash` is the comparison key for "identical vs differ" so the merge can
decide a row's state without shipping file bodies. `description` is denormalized
so the list renders from `GET /skills` alone.

## Shared types (`@atelier/shared`)

Zod schemas + inferred types in `packages/shared/src/types/`:

- `SkillFile` — `{ relPath, content (base64), mode? }`
- `Skill` — `{ id, name, description, contentHash }` (list shape)
- `SkillTree` — `Skill & { files: SkillFile[] }` (detail shape)
- `SkillLocationStatus` — `{ present: boolean; hash: string | null }`
- `MergedSkill` — `{ name; description; server?: SkillLocationStatus;
  user?: SkillLocationStatus; project?: SkillLocationStatus; badge }`
- `SkillBadge` — `'available' | 'installed' | 'update' | 'local'`

Test each schema: valid payload, each rejection path, optional/nullable fields.

## Backend routes (`apps/backend/src/routes/skills.ts`)

- `GET /skills` — list `{ name, description, contentHash }` for every server skill.
- `GET /skills/:name` — full `SkillTree` (files, base64-encoded content).
- `POST /skills` — create a new server skill from an uploaded tree. **409** if
  the name already exists (Upload targets server-absent skills only).

Deferred: `PUT /skills/:name` (server-side edit), `DELETE /skills/:name`.

Route tests mirror the existing `*.test.ts` pattern under `apps/backend/src/routes/`.

## Rust / Tauri commands (`apps/desktop/src-tauri`)

Local + remote (SSH) filesystem side, mirroring the existing `read_*` /
`read_remote_*` split:

- `read_local_skills(folder)` / `read_remote_skills(host, folder)` — enumerate
  `~/.claude/skills/` **and** `<folder>/.claude/skills/`; per skill per location
  return `{ name, description, hash }`. `description` parsed from `SKILL.md`
  frontmatter; `hash` computed identically to the backend `content_hash`.
- `read_skill_tree(scope, folder, name)` / remote variant — read one local
  skill's full tree (for Upload).
- `write_skill_tree(scope, folder, name, files)` / `write_remote_skill_tree(...)`
  — materialize a skill's files into the chosen location (`scope` = `user` |
  `project`). Install (target absent) and Update (target differs) use the same
  command; Update overwrites the existing tree.

`scope` selects `~/.claude/skills/<name>/` vs `<folder>/.claude/skills/<name>/`.
The machine (local vs remote) is chosen automatically from the workspace's
`remoteHost`, not by the user.

**Hash parity** is a hard invariant: the Rust hash and the backend
`content_hash` must agree byte-for-byte over the same tree, or every row shows a
false `update`. Define the algorithm once in the spec and assert it in tests on
both sides: sort files by `rel_path`; for each, hash `rel_path` bytes + `0x00` +
content bytes; fold into a single SHA-256. `mode` is **not** part of the hash.

## Merge logic + badge states

The frontend joins `GET /skills` against `read_local_skills` (or the remote
variant), keyed by skill **name**. Per name, derive the badge from the highest-
priority local presence (project takes precedence over user for the summary
badge; the detail screen shows all locations):

| Badge | Condition |
|---|---|
| `available` | on server, absent at every local location |
| `installed` | present locally and local hash == server hash |
| `update` | present locally and local hash != server hash |
| `local` | present locally, absent on server |

## UI (Atomic Design)

- **Tab** — add `"skills"` to `TABS` in `WorkspacePanel.tsx`. The skills tab,
  like the files tab, stays mounted so detail-screen state survives tab
  switches.
- **`SkillBadge`** (atom) — colored pill for the four badge states.
- **`SkillRow`** (molecule) — name + description + `SkillBadge`. No action
  buttons. Clicking opens the detail screen.
- **`SkillList`** (organism) — filterable list of `SkillRow`, reusing the
  existing drawer filter input pattern.
- **`SkillDetail`** (organism) — opens in-panel like `CodeViewer` (back to
  list). Shows three location rows (Server / User / Project) each with status,
  and contextual buttons, each enabled only when applicable:
  - **Install to user** — server→`~`, when user-level absent.
  - **Install to project** — server→`<folder>`, when project-level absent.
  - **Update** (per location) — server→local, when that location differs.
  - **Upload to server** — local→server, when not on server (disabled once present).
- **Store** — `apps/desktop/src/store/skills.ts` (Zustand) holds the merged
  list + loading/error state + actions (`refresh`, `install`, `update`,
  `upload`). Follow the project's LazyStore test pattern. Selectors must not
  return new literals (apply fallbacks outside the selector).

### Mockup (list → detail)

```
┌─ tools · files · skills ─────────────┐    ┌─ ← back ─────────────────────────┐
│ ⌕ filter…                            │    │  pdf-tools                       │
│                                      │    │  Extract & fill PDF forms        │
│  pdf-tools          [Update]         │    │ ──────────────────────────────── │
│  Extract & fill PDF forms            │    │  Server      ✓ (hash a1b2)        │
│                                      │    │  User    ~/  ✗ not installed      │
│  brainstorming      [Installed]      │    │  Project ./  ⚠ differs            │
│  Turn ideas into specs               │    │ ──────────────────────────────── │
│                                      │    │  [Install to user]               │
│  my-helper          [Local]          │    │  [Update project]                │
│  (local only — uploadable)           │    │  [Upload to server]  (disabled)  │
└──────────────────────────────────────┘    └──────────────────────────────────┘
```

## Testing

- **Shared schemas** — valid + each rejection path + optional fields.
- **Backend routes** — list/get/create, including the 409-on-duplicate path.
- **Rust commands** — enumerate, read-tree, write-tree (install vs overwrite),
  scope resolution, and **hash parity** against a fixed fixture tree.
- **Frontend** — merge/badge derivation (pure function in `src/lib/`, unit
  tested across all four states), `SkillList`/`SkillDetail` rendering +
  button-enablement contracts, and the `skills` store actions.

## Open questions

- None blocking. Remote-host install error surfaces (SSH failures) reuse the
  existing `parseError` + transient-banner pattern already used for remote reads.
