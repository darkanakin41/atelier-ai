# Development

Local setup, the dev loop, and known gotchas. Update this file whenever a new quirk shows up that would slow a fresh contributor down.

## Prerequisites

- Node 20+
- pnpm 11+ (`npm install -g pnpm`)
- Rust stable, MSVC toolchain (`rustup default stable-x86_64-pc-windows-msvc`)
- Visual Studio Build Tools 2022 with the **Desktop development with C++** workload (the Windows 11 SDK component is also required)
- WebView2 runtime (already shipped with Windows 11)

## First-time setup

```sh
pnpm install
```

```sh
pnpm tauri:dev          # desktop app (from apps/desktop/) — or pnpm dev from root
```

The first `pnpm tauri dev` downloads and compiles the full Rust dependency tree (~400 crates, a few minutes). Subsequent runs are incremental.

## Dev loop

- **Frontend changes** (`src/**`) — Vite HMR; no rebuild needed.
- **Rust changes** (`src-tauri/**`) — Tauri watches and recompiles. The app process is killed and re-spawned; the existing window closes.
- **Capability/permission changes** (`src-tauri/capabilities/**`) — also triggers a rebuild.
- **Dep changes** (`package.json` / `Cargo.toml`) — `pnpm install` for JS, automatic for Rust on next build.

## Make targets

`make` lists the targets. The checks run in a Docker (or rootless Podman) dev image, so they need neither Node nor Rust on the host: `make typecheck`, `make lint`, `make test`, `make e2e`, `make rust` (Linux `cargo check` and `cargo test --lib`), `make rust-windows` (the CI cross-check) and `make ci`. `make storybook` serves Storybook on port 6006. `make dev` and `make release-linux` run on the host, so they need the prerequisites above (on Linux, WebKitGTK instead of the Windows toolchain).

`make rust-windows` does not replace `pnpm check:rust` on Windows, below.

## Pre-merge checks

Before pushing, always:

```sh
pnpm typecheck
pnpm test
pnpm --filter @atelier/desktop lint
```

CI also runs the Playwright specs of `apps/desktop/e2e` on every pull request (`e2e-desktop`). They find elements by role and accessible name, so run `pnpm test:e2e` (or `make e2e`) when you rename a label or change a landmark.

**If the branch touches `apps/desktop/src-tauri/` (Rust source, `Cargo.toml`, or `Cargo.lock`), also run, on Windows:**

```sh
git fetch origin main && git merge origin/main   # or rebase — the check must run on the merged result
pnpm check:rust
```

This is a hard requirement, not a nicety. CI runs `cargo test --lib` on Linux only (`rust-test`), so it never runs the `#[cfg(windows)]` tests. CI does have a `rust-check-windows-cross` job now, but it's a *cross-compile* check, not a native one: the job cross-compiles `src-tauri` to `x86_64-pc-windows-gnu` from the Linux runner via mingw-w64 (`cfg` attributes evaluate against the target triple, not the host OS, so this does exercise `#[cfg(windows)]` code, unlike a plain Linux-native build). It can't catch MSVC-only failures and doesn't produce a runnable binary, so it's a backstop for the common case, not a substitute for the real thing. `pnpm check:rust` on an actual Windows host is still the only thing that authoritatively compiles that code, and remains required here.

`pnpm check:rust` runs `cargo check` *and* `cargo test --lib` (#454) — a plain `cargo check` never executes test bodies, so a test that panics or a stale fixture (e.g. one that drifted out of sync with a struct's required fields) can ship silently otherwise, exactly as happened in #454.

Merging main in first is the part that actually matters. A Rust break can be *semantic*: `v1.118.0` shipped a `main` that didn't build because one branch removed the `webview2-com` / `windows` deps from `Cargo.toml` while another added `#[cfg(windows)]` code using them. Neither branch was broken on its own, git found no textual conflict, and both pipelines were green — only the merged result failed with `error[E0433]: cannot find module or crate 'webview2_com'`. Checking a stale branch would not have caught it.

## Gotchas

### pnpm 11 blocks postinstall scripts

When you add a dep whose `postinstall` is needed (e.g. `esbuild`, `msw`), pnpm 11 refuses to run it until you allow it. Symptoms:

```
[ERR_PNPM_IGNORED_BUILDS] Ignored build scripts: esbuild@0.27.7
Run "pnpm approve-builds" to pick which dependencies should be allowed to run scripts.
```

`pnpm install` exits with code 1 in this state, which then breaks any tool that runs `pnpm install` as a pre-step (including `pnpm tauri dev`).

**Fix:** edit `pnpm-workspace.yaml` and set the package under `allowBuilds:` to `true` (or `false` if its postinstall isn't actually needed). Re-run `pnpm install`.

### PATH refresh after Rust install

A fresh PowerShell session won't see `cargo` / `rustc` until either the shell is reopened or `$env:Path` is rebuilt:

```powershell
$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
```

If `pnpm tauri dev` fails with `failed to run command cargo metadata ... program not found`, refresh PATH or open a new terminal.

### Port 1420

Tauri pins the dev server to port 1420 with `strictPort: true`. Running two `pnpm tauri dev` processes at once gives `Port 1420 is already in use` — the second one will exit. Kill the existing dev process first.

### WebView2 black screen on maximize

Maximizing the window could black out the *entire* webview on Windows. The cause
is Chromium's native window-occlusion calculation (WebView2) blanking the surface
on the occlusion change — not a WebGL context loss, so the GPU/WebGL renderer can
stay on. Fixed by appending `CalculateNativeWinOcclusion` to the disabled-features
list in `tauri.conf.json` → `app.windows[].additionalBrowserArgs`. Note that
setting `additionalBrowserArgs` **replaces** Tauri's default
(`--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection`), so keep those
when adding to it.

### Console windows flash on Windows during a session

On Windows you may see small console windows flash open and closed while a session is running, often in bursts — most noticeably when the agent runs several git commands in a row. **This is not Atelier.** Atelier's local git status/diff run in-process via libgit2 (no subprocess — see `commands/workspace_tools.rs`), and every subprocess it *does* spawn (`ssh`) sets `CREATE_NO_WINDOW`. Modifying a watched file triggers the watcher → git refresh with no window, so the file list is not the cause.

The flashes come from the **agent running inside the terminal**: Claude Code's Bash/PowerShell tool spawns child processes (e.g. `git.exe`) on Windows without `windowsHide` / `CREATE_NO_WINDOW`, so the OS allocates a visible console per invocation — hence the bursts during git-heavy steps.

There is no fix or setting on our side, and none in Claude Code today (the experimental `CLAUDE_CODE_USE_POWERSHELL_TOOL` has the same missing flag). Track upstream: [claude-code#58606](https://github.com/anthropics/claude-code/issues/58606) (most on-point — Bash/PowerShell conhost flash), plus [#40334](https://github.com/anthropics/claude-code/issues/40334), [#38882](https://github.com/anthropics/claude-code/issues/38882), [#28138](https://github.com/anthropics/claude-code/issues/28138). Switching git auth from HTTPS to SSH removes the Git Credential Manager spawns, trimming part of the burst.

### Closing the window doesn't quit the app anymore (tray/background support)

Since 3.0.0, closing the main window hides it to a system tray icon instead of exiting the process (`src-tauri/src/lib.rs`'s `on_window_event` intercepts `CloseRequested`) — this is required for relay-launch to reach a machine whose window isn't open. The only way to actually exit is the tray icon's "Quit" item. During dev, `taskkill /IM atelier-ai.exe /F` (or Task Manager's "End task") kills **every** process with that image name — including a separately-running production install, if you have one — since Windows doesn't distinguish them by path. Prefer quitting via the tray icon, or `taskkill /PID <pid> /F` against the specific dev process if you need to force it.

### shadcn CLI

`pnpm dlx shadcn@latest add <component> -y` works for adding new components — it skips prompts and silently skips files that already exist. The `--no-reinstall` flag mentioned in older notes is gone in current versions.

For `init`, we used `-t vite -b radix -p nova -y -f` once at scaffold time — see `components.json`.

## Adding things

### A new agent

1. **Add the `AgentId` variant and `AGENTS` entry** in `apps/desktop/src/lib/agents.ts`:

   ```ts
   export type AgentId = "claude" | "opencode" | "newagent";

   export const AGENTS: Record<AgentId, { ... }> = {
     claude: { ... },
     opencode: { ... },
     newagent: {
       label: "New Agent",
       command: "pwsh.exe",
       args: ["-NoLogo", "-NoProfile", "-Command", "newagent"],
       capabilities: { supportsModel: true, supportsPlanMode: false },
     },
   };
   ```

   Wrap the command with `pwsh -Command <agent>` on Windows so PATH/`.cmd` resolution works. On Linux and macOS, `buildCommand` ignores that prefix and runs the last arg in the user's login shell instead. Set `capabilities` to whatever launch flags the CLI actually supports — `buildLaunchArgs` in the same file gates `--model`/`--permission-mode plan` on these flags, and `LaunchControls` hides the Plan Mode toggle when `supportsPlanMode` is `false`. This `AGENTS` entry carries capabilities only — it has no field for status-integration family; that's wired separately in step 2.

2. **Wire deterministic status detection** in `apps/desktop/src-tauri/src/commands/status_integration.rs`. Pick the family that matches the new agent's harness and add one `family_for` match arm pointing at a new config const — `ensure_status_integration`/`remove_status_integration` themselves never change, only the data:
   - If it writes lifecycle events into a JSON hook-array config file (like Claude Code and Codex), add a `JsonHookConfig` const (path components + `ManagedEvent` mappings) and a `"newagent" => Family::JsonHooks(&NEWAGENT_HOOKS)` arm in `family_for`.
   - If it has a JS plugin system (like OpenCode), add a `JsPluginConfig` const (plugin dir components + event names) and a `"newagent" => Family::JsPlugin(&NEWAGENT_PLUGIN)` arm instead.

   `family_for`'s `match agent_id { ... }` is independent of the `AGENTS` map in `agents.ts` — adding an `AGENTS` entry alone does nothing for status detection; you must also add the `family_for` arm here (`CODEX_HOOKS` is a worked example: a second agent added to the `JsonHooks` family with zero new install/uninstall logic). `usePtySession` calls `ensure_status_integration(agentId, host)` automatically before every `pty_start` for `kind === "agent"` sessions, so once `family_for` has an arm for the new `agentId` there is no manual per-agent setup step for the user.

3. **Nothing else needs to change.** `LaunchControls`, `AgentPicker` (New workspace dialog, project screen), `WorkspaceContextMenu`, and the Settings default-agent picker all read `AGENTS` (via `Object.entries(AGENTS)` or the `AgentId` union) generically, so the new agent shows up in every picker automatically.

4. **If the new agent mints its own session id** (rather than accepting one Atelier assigns, the way Claude accepts `--session-id`), it can't use `sessionResume`/`ClaudeSessionArg` — that path only works when Atelier can dictate the id upfront. Instead, give it `discoverSessionFlag` (the flag that resumes an *existing* session by id) and a Rust command that discovers the agent's own most-recently-active session id from wherever it stores them on disk, called from `usePtySession.ts`'s async launch effect right before spawn (not from `buildCommand`, which stays synchronous). See Pi's integration for the pattern: `AGENTS.pi.capabilities.discoverSessionFlag` in `agents.ts`, `commands::pi_session::discover_pi_session` in Rust, and the discovery step in `usePtySession.ts`.

5. **If Atelier should install it**, add an entry to `apps/desktop/src/lib/agentRecipes.json`: the docs link, the version rules the vendor installer supports, and per platform (`posix`, `windows`) an `install` command per rule (`{version}` is the pinned version) and an optional `update` command. Without a platform entry the agent is a manual install there; `manualCommand` is the hint shown instead. The Rust side embeds the same file (`commands/agent_sync.rs`), so the review dialog shows exactly what runs. Add the installer's binary folder to `INSTALL_DIRS` in `commands/agents.rs` when it is not on a non-login PATH.

### A new Tauri command

1. Add a `#[tauri::command]` function in `src-tauri/src/lib.rs`.
2. Add it to `tauri::generate_handler![...]` in `run()`.
3. From the frontend, call `invoke("your_command", { ...args })`.

Custom commands don't need a capability entry — only plugin commands and core APIs do.

### A new keyboard shortcut

1. Add an entry to `SHORTCUTS` in `apps/desktop/src/lib/shortcuts.ts`: a unique `id`, a `label`, a `scope` (picks its group in the shortcuts modal) and `keys` (e.g. `["Ctrl+Shift+Y"]`, alternatives allowed). The registry test fails on a duplicate chord or on Ctrl+Alt + a character key (letter, digit, symbol), since Ctrl+Alt is AltGr on non-US layouts; Ctrl+Alt + a named key such as an arrow is fine.
2. Handle it: app-wide actions go in `useGlobalShortcuts` (`if (is("your-id")) { ... }`). If the action can't run in the current state, return `unavailable("why")` rather than `false`. Keys that act only inside a focused terminal go in `Terminal.tsx`'s key handler via `matchesShortcut`.
3. Entries handled outside the registry or that aren't real chords (mouse gestures, mode keys like `hjkl`) get `displayOnly: true`: they just show up in `ShortcutsModal` and are never matched.
4. Show the chord in any tooltip or palette hint with `withShortcut(label, id)` / `shortcutHint(id)`. Never hard-code the chord text.
5. Before binding a plain `Ctrl+<letter>`, remember a focused terminal routes modifier chords to the app first, and those letters are shell control bytes. Prefer `Ctrl+Shift+<letter>`, or add the chord to the `shell-keys` entry if the terminal must keep it.

### A new shadcn component

```sh
pnpm dlx shadcn@latest add <name> --no-reinstall
```

Components land in `src/components/ui/`. Import via `@/components/ui/<name>`.

### Menus

A menu opened from a button (e.g. a "…" overflow) is a `DropdownMenu` (`ui/dropdown-menu`); a right-click menu is a `ContextMenu` (`ui/context-menu`). Don't build menus as a `Popover` full of buttons — Radix menus give `role="menu"`, arrow keys, Home/End, typeahead, Esc and focus return for free. Both primitives share their item/separator/shortcut classes from `src/lib/menuStyles.ts`, so restyle there. When the same items appear in both kinds (the workspace menu: sidebar right-click and toolbar button), render them once against `MENU_PRIMITIVES[kind]` from `src/lib/menuPrimitives.ts` — see `WorkspaceContextMenu`'s `kind` prop.

### Focus, type floor and contrast

Don't remove a control's focus outline without a replacement: use the `focus-ring` utility (`index.css`) instead of ad-hoc `ring-*` classes. On a search box wrapper it lights up while the borderless `outline-none` field inside has focus.

Informative text is `text-xs` or larger. Icon buttons are at least 24x24px: every `IconButton` size draws that box, so don't shrink it with a class (use a negative margin when a row must not grow). `text-micro` is reserved for keyboard-hint badges (`Kbd`, `ShortcutKeys`, the palette's `<kbd>`s) and avatar initials. A key hint must clear 4.5:1 on the surface it sits on, so don't fade it with `opacity-*`. Don't use `--primary-dim` as a text colour; it's for borders and fills.

A built-in theme's accent (`--primary`) must clear 4.5:1 as text on `--background`, `--card` and the worst-case surface (`--accent`, the mix closest to the theme's foreground, which covers `--popover` and `--secondary`), and on the `bg-primary/10` tint over `--card`; `--primary-foreground` on it must clear 4.5:1 too. `themeVars.test.ts` enforces this for themed built-ins and `cssTokenContrast.test.ts` for the authored `:root`/`.dark`/`.dev` values. Fix a failing theme by lightening/darkening its `accent` in `terminalThemes.ts` at the same hue.

Filled buttons use `bg-primary-fill`, not `bg-primary`. Themes and dev mode set `--primary-fill` equal to `--primary`; only the default crimson splits them, because no single crimson carries light text at 4.5:1 and also reads at 4.5:1 as text on the near-black ground. Stronger tints (`--primary-glow`, `bg-primary/20`) are not gated, so a chip on one takes `--foreground` text, not `--primary`.

### A new Tauri plugin

1. Add the Rust crate (e.g. `tauri-plugin-something = "2"`) to `src-tauri/Cargo.toml`.
2. Register it in `src-tauri/src/lib.rs` with `.plugin(tauri_plugin_something::init())`.
3. Add `"something:default"` to `src-tauri/capabilities/default.json` permissions.
4. Add the JS package: `pnpm add @tauri-apps/plugin-something`.

## Machines screen

Remote hosts are explicitly registered, not auto-discovered — no host is
registered by default. `store/sshHosts.ts` (`useSshHosts`, persisted via
`LazyStore("ssh-hosts.json")`) is the single source of truth for every host
list in the app (Machines screen, Usage, the New workspace dialog's machine
picker).

`organisms/MachinesScreen.tsx` is a list and a detail. The list
(`MachineList`, built by `lib/machineList.ts`'s `buildMachineEntries`) shows
this machine first, then each host with its status dot, `user@host:port`, and
a badge when it is unreachable or has sessions waiting. With no host it shows
`NoRemoteMachines` (Add machine, Import from `~/.ssh/config`). "Add machine"
opens `SshHostDialog`; "Import" opens `ImportSshHostsDialog`, which calls
`read_ssh_hosts` and lets the user check off the not-yet-registered hosts.

The page header switches between **Machines** and **Profiles**
(`SegmentedControl`). Profiles (`MachineProfilesView`) lists the machine
profiles and edits the selected one in `ProfileEditor`: name, description,
its agents, each with a version rule (Latest, Stable or Pinned) and the
command that installs it, and its MCP connectors, picked from the connector
catalog. "New connector…" and each row's Edit open `ConnectorDialog`, which
edits the catalog entry and stores its secret values in the OS keychain.
Editing a profile installs nothing. See architecture.md → "Machine profiles
and sync" and "MCP connectors".

The `MachineDetail` header holds the machine's **Profile** select (one
profile per machine, this machine included) and the **Sync N items** button.
Sync opens `SyncReviewDialog`, which lists each exact command; a confirmed
sync runs in `store/machineSync.ts` while the user keeps working elsewhere.
The machine list shows each machine's profile and "N differ", "In sync" or
"Syncing". The Agents and Connectors tabs each carry their count of
differences.

`MachineDetail` has six tabs:

- **Overview** — reachability (from `useMachineReachability`), system and
  agent summary (from `detect_machine_agents`), the differences from the
  profile (`MachineDriftCard`; during and after a sync, `SyncRunBanner` and
  `MachineSyncRunCard`), and the workspaces on the machine with "New
  workspace here". An unreachable host shows the SSH cause and
  "Retry connection" instead of Sync.
- **Connection** — `SshHostForm` inline (alias/hostname/user/port/identity
  file). Its **Test connection** runs `test_ssh_connection` (see
  architecture.md → "SSH host identity file and connection test"). Saving
  never depends on the test; an invalid identity file blocks the save
  (`validate_ssh_identity_file`). "Remove machine" asks for confirmation and
  names the workspaces that lose their machine.
- **Agents** — the installed agent CLIs with version and path. With a
  profile, each row shows the profile's rule, and an installed Latest or
  Stable agent offers **Update** (through the same review).
- **Accounts** — the machine's current Claude login and its managed Claude
  accounts (name + absolute config folder, passed to a pane as
  `CLAUDE_CONFIG_DIR`). Adding one only records it; sign in by launching a
  session with it. Removing one leaves the folder on disk. See "Claude
  accounts" in `architecture.md`.
- **Connectors** — `MachineConnectorsTab`: the user-scope MCP servers of
  every Claude account on the machine (`useMachineConnectors`), one row per
  connector (`lib/connectorRows.ts`) with its transport, command or URL,
  where its secrets live, and its state: In sync, Missing, Differs, Needs
  sign-in, Can't sync or Not in profile. A row offers Sync, Add to profile,
  or Remove for a catalog connector no longer in the profile. Tests and
  stories mock every connector command; never run them against a real
  `~/.claude.json` or keychain.
- **Defaults** — the default agent and the workspace root folder for new
  workspaces on this machine. A host stores them on its `SshHost`
  (`defaultAgentId`, `workspaceRoot`); this machine uses
  `settings.defaultAgentId` and `settings.localWorkspaceRoot`.
  `NewWorkspaceDialog` reads them through `lib/machineDefaults.ts`.

- **Settings → Usage tab.** Per-account Claude usage (tokens / est. cost /
  sessions / model breakdown) across the same machines, grouped by account email
  (`UsageTab` → `read_*_usage`). A window switcher (Today / 7d / 30d / All) filters
  client-side over cached day-buckets — no re-fetch. Cost is estimated from
  `lib/modelPricing.ts` and is meaningless on flat-rate Max plans (labeled "est.").

- **Settings → Integrations tab.** Manages ticket-provider connections
  (`IntegrationsTab` → backend `/connections`). Each `ConnectionRow` has Test
  (`/connections/:id/test`) and Remove; the add form creates one with a write-only
  PAT (password field, never read back). The PAT only needs the **`read_api`**
  scope (the connector is read-only — issues read + `GET /user` for Test); the token's
  user also needs Reporter/Guest access to the target projects/groups. These
  connections are what a Board space binds to — see Board Spaces in `architecture.md`.
