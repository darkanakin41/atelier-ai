# Agent launch controls (model / plan mode / flags) — design

> GitLab #39. Expose launch-time controls (model, plan mode, extra flags) and thread them
> into `buildCommand`, with per-workspace defaults that pre-fill a per-launch override.

## Goal

Let the user pick a model, toggle plan mode, and pass extra `claude` flags from the UI
instead of editing config or memorizing CLI flags. Zero-config launch stays byte-for-byte
unchanged. Runs entirely through the existing terminal/PTY path (interactive Claude Code TUI)
— no Agent SDK (see [[project-agent-sdk-billing]]).

## Scope

**In**
- Launch controls: model selection, plan-mode toggle, free-form extra args.
- Three-tier cascade: **global default** (Settings) → seeds **per-workspace default** → pre-fills **per-launch override**.
- Threading through `buildCommand` (local + remote SSH).
- Sensible defaults so zero-config launch is unchanged.
- Unit tests for `buildCommand`, the resolver, both store actions, blueprint round-trip, and the UI molecule.

**Out**
- Multi-provider / Codex support (deferred to 5.0.0 provider abstraction).
- Backend sync of launch defaults — local-only for now, like `env` (could sync later with 3.0.0).

## Data model

```ts
// agents.ts
export type LaunchOptions = {
  model?: string;      // alias ("opus"|"sonnet"|"haiku") or full ID; empty/undefined = Default (omit --model)
  planMode?: boolean;  // true -> --permission-mode plan
  extraArgs?: string;  // free-form, appended raw
};
```

- `Settings.defaultLaunchOptions?: LaunchOptions` — **global** default, persisted in
  `settings.json` via `useSettings`. Mirrors the existing `defaultAgentId` pattern: it seeds
  the New Workspace form, it does **not** retroactively change existing workspaces. Local-only
  for now (unlike `defaultAgentId`, not synced to backend prefs — keeps scope tight).
- `Workspace.launchDefaults?: LaunchOptions` — per-workspace default, **local-only**, like
  `env`. Persisted in `workspaces.json`; **excluded from `toBackendPatch`**. Initialized from
  `settings.defaultLaunchOptions` at creation.
- `Session.launchOptions?: LaunchOptions` — resolved options for that agent pane. Carried in
  the pane-tree leaf **and** the restorable blueprint so it survives relaunch (epoch bump)
  and app restart.

Cascade is by-seed, not by-runtime-fallback: the global value seeds the workspace default at
creation; the workspace default seeds/pre-fills the per-launch popover; the popover's resolved
result is stored on the `Session` and is what `buildCommand` receives. `resolveLaunchOptions`
only reconciles the workspace-default + per-launch-override pair at launch.

## Command building (TDD core)

Extend `buildCommand` with an optional 5th param:

```ts
buildCommand(agentId, folder, remoteHost?, statusPath?, launch?: LaunchOptions): CommandSpec
```

Because `launch` is optional and last, every existing call site stays valid → **default launch
is structurally byte-for-byte unchanged** when it is absent or empty.

Suffix is composed in a fixed order:

```
claude [--model <model>] [--permission-mode plan] [<extraArgs>]
```

- **Local:** with no options, the agent's last arg stays exactly `"claude"`. With any option
  set, the last arg becomes a single composed string passed to `pwsh -Command`, e.g.
  `"claude --model sonnet --permission-mode plan --verbose"`.
- **Remote:** the inner `claude` inside the base64'd bash script becomes
  `claude --model sonnet --permission-mode plan <extraArgs>`. Existing `cd '<folder>' &&`
  prefix and base64 transport are unchanged.
- **`extraArgs` is appended raw** (not tokenized) — preserves the user's own quoting and keeps
  the logic simple. The raw string is the user's responsibility to quote correctly.

A small pure resolver, with its own tests:

```ts
resolveLaunchOptions(defaults?: LaunchOptions, override?: LaunchOptions): LaunchOptions
// per-field: override value wins when set; otherwise fall back to defaults.
```

## UI

- **`LaunchControls` molecule** (reusable): model select (Default / Opus / Sonnet / Haiku /
  Custom… → text field), plan-mode toggle, extra-args input. Controlled via
  `value: LaunchOptions` + `onChange`. Each field has an id/label (a11y).
- **Per-launch popover:** the "+ New session" button becomes a split-button.
  - Plain "+" click **and Ctrl+Shift+T stay instant** — add an agent pane using the workspace
    defaults, no popover (fast path preserved).
  - The caret "▾" opens a popover with `LaunchControls` pre-filled from `launchDefaults`, a
    **"Save as workspace default"** affordance, and a Launch button. The resolved options are
    stored on the new `Session`.
- **Global default editing:** a "Default launch options" group on the Settings screen's
  **General** tab (next to "Default agent"), reusing `LaunchControls`, bound to
  `settings.defaultLaunchOptions`.
- **Per-workspace default editing:** a collapsible "Launch defaults (optional)" `LaunchControls`
  in the New Workspace form (initialized from the global default), plus the popover's
  "Save as workspace default".

`LaunchControls` is the single reused component across all three surfaces (Settings global,
New Workspace per-workspace, launch popover override).

## Touch-points

| File | Change |
| --- | --- |
| `src/lib/agents.ts` | `LaunchOptions` type, `buildCommand` 5th param, `resolveLaunchOptions` |
| `src/lib/workspaceTypes.ts` | `Session.launchOptions?` |
| `src/lib/sessionRestore.ts` | carry `launchOptions` through `toBlueprint`/`rehydrate` |
| `src/store/workspaces.ts` | `Workspace.launchDefaults?`, `updateLaunchDefaults` action, keep out of `toBackendPatch`, seed from global on `create` |
| `src/store/settings.ts` | `Settings.defaultLaunchOptions?` + persist in `update`/`load` |
| `src/components/organisms/SettingsScreen.tsx` | "Default launch options" group in the General tab |
| `src/App.tsx` | pass `session.launchOptions` into `buildCommand`; split-button + popover wiring |
| `src/components/molecules/LaunchControls.tsx` | new — reused in 3 surfaces |
| `src/components/NewWorkspacePage.tsx` | collapsible launch-defaults section, seeded from global |

## Relaunch / persistence

- `launchDefaults` persists in `workspaces.json` (local-only).
- Relaunch via `resetSession` keeps the same `Session` object (only bumps `epoch`), so
  `launchOptions` carry over automatically.
- App-restart restore depends on the blueprint carrying `launchOptions` (sessionRestore change).

## Testing

- `agents.test.ts`: default-unchanged (existing tests pass as-is); local model / plan /
  extraArgs / combined ordering; remote decoded-script assertions; custom-ID passthrough.
- `resolveLaunchOptions`: override wins, fallback to defaults, empty/undefined handling.
- workspaces store: `updateLaunchDefaults`; `create` seeds `launchDefaults` from the global default; blueprint round-trips `launchOptions`.
- settings store: `defaultLaunchOptions` persists/loads.
- `LaunchControls`: custom-field reveal on "Custom…", toggle, extra-args onChange contract.

## Acceptance criteria

- Launching with a chosen model/plan/flags produces the expected command args (asserted local + remote).
- Default launch behaviour is byte-for-byte unchanged when no options are set.
- `pnpm -r typecheck && pnpm -r test` green; `/ready-for-review` gate before the MR.
