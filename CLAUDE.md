# Atelier — Claude Code instructions

Coding standards and agent-workflow rules for this repo. For what Atelier *is*, its stack, monorepo layout, and how the pieces fit together, see `README.md` and `docs/` (below) — this file intentionally doesn't restate them.

## Documentation

Project documentation lives in `docs/`:

- `docs/vision.md` — the short "what and why" (vision, problem)
- `docs/architecture.md` — stack, monorepo layout, a "where things live" quick reference, components, PTY lifecycle, state flow, agent invocation
- `docs/development.md` — prereqs, dev loop, gotchas, how to add agents / commands / components / plugins
- `docs/releasing.md` — the release pipeline, in-app updates, and the updater signing key

**Planning lives entirely in GitHub, not in docs.** Each version is a milestone; goals, scope, status, checklists, and open questions are issues. There is no roadmap or plan document in `docs/` — check the [milestones](https://github.com/darkanakin41/atelier-ai/milestones) for that.

**Keep docs current as the project moves forward.** When a change alters how things fit together (a new Tauri command, a new agent shape, a new gotcha, a backend piece landing), update the relevant `docs/*.md` in the same change. The README and this file are entry points; `docs/` is the source of truth for "how does this actually work."

Use the `@/*` path alias for `apps/desktop/src/*` imports (desktop only).
Use `@atelier/shared` for types shared across packages.

## Conventions

- Default to writing **no comments**. Only add a comment when the *why* is non-obvious (a workaround, a subtle invariant, a constraint that would surprise a reader). Don't explain what well-named code already says.
- Don't add error handling, fallbacks, or validation for scenarios that can't happen. Trust internal call sites and framework guarantees. Only validate at boundaries (user input, OS calls, external IO).
- Prefer editing existing files over creating new ones. Don't introduce premature abstractions — three similar lines beats a half-baked helper.
- For Tauri commands: add them to the relevant module under `apps/desktop/src-tauri/src/commands/` (or a new module if none fits). Expose them via `tauri::generate_handler![...]` in `lib.rs`.
- **Any branch touching `apps/desktop/src-tauri/` must merge `origin/main` and then pass `pnpm check:rust` on Windows before the PR is opened or merged.** CI only cross-compiles Rust from Linux (`rust-check-windows-cross`), which cannot catch MSVC-only failures, so this local run is the only authoritative gate. See "Pre-merge checks" in `docs/development.md`.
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
apps/desktop/src/components/atoms/       # Smallest indivisible UI primitives — ShadCN primitives (button, dialog, tabs, …),
                                         #   StatusDot, Chip, Eyebrow, IconButton
apps/desktop/src/components/molecules/   # Small compositions of atoms — StatCard, Breadcrumb,
                                         #   SegmentedControl, ToggleRow
apps/desktop/src/components/organisms/   # Larger self-contained sections — CommandPalette, Dashboard,
                                         #   CodeViewer, FileExplorer, SettingsScreen
```

`apps/desktop/src/components/ui/` holds ShadCN compound primitives (button, context-menu, dialog, dropdown-menu, input, label, select, sonner, tabs); these follow ShadCN's own conventions and are exempt from the one-component-per-file rule. There is no `templates/` folder — no page-level layout with named slots (e.g. an `AppShell`) currently exists — and there are no `src/components/layout/`, `src/components/charts/`, or `src/components/icons/` folders. If a template-shaped component is ever introduced, create `templates/` for it then.

**Known exception:** a handful of components — `RemoteFolderPicker.tsx`, `SessionPane.tsx`, `Sidebar.tsx`, `Terminal.tsx`, `WorkspacePanel.tsx` — live directly under `apps/desktop/src/components/`, not in any Atomic Design folder. These predate the Atomic Design migration; new components should still go into `atoms/`, `molecules/`, or `organisms/` per the decision guide below rather than the repo root.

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

## Out of scope for now

- Multi-provider abstraction (only Claude Code for now)
- Mobile client
- **Agent-driven control of Atelier.** Atelier is a tool an agent runs *inside*; agents must not be able to drive Atelier itself (no socket/CLI/MCP control surface for creating workspaces/panes, reading other panes' output, or waiting on session state). The human stays in control of the app. Don't propose features in this direction.
