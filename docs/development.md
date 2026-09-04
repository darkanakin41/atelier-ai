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

## Pre-merge checks

Before pushing, always:

```sh
pnpm typecheck
pnpm test
pnpm --filter @atelier/desktop lint
```

**If the branch touches `apps/desktop/src-tauri/` (Rust source, `Cargo.toml`, or `Cargo.lock`), also run, on Windows:**

```sh
git fetch origin main && git merge origin/main   # or rebase — the check must run on the merged result
pnpm check:rust
```

This is a hard requirement, not a nicety: **CI never compiles Rust.** The `rust:check` job in `.gitlab-ci.yml` is commented out (the runner fleet can't handle the ~600-crate dependency graph), and even re-enabled it would run on Linux — which strips `#[cfg(windows)]` blocks at parse time and would compile a broken Windows build clean. `pnpm check:rust` on a Windows host is the only thing that compiles that code.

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

On Windows you may see small console windows flash open and closed while a session is running, often in bursts — most noticeably when the agent runs several git commands in a row. **This is not Atelier.** Atelier's local git status/diff run in-process via libgit2 (no subprocess — see `commands/workspace_tools.rs`), and every subprocess it *does* spawn (`ssh`, JetBrains launch) sets `CREATE_NO_WINDOW`. Modifying a watched file triggers the watcher → git refresh with no window, so the file list is not the cause.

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

   Wrap the command with `pwsh -Command <agent>` on Windows so PATH/`.cmd` resolution works. Set `capabilities` to whatever launch flags the CLI actually supports — `buildLaunchArgs` in the same file gates `--model`/`--permission-mode plan` on these flags, and `LaunchControls` hides the Plan Mode toggle when `supportsPlanMode` is `false`. This `AGENTS` entry carries capabilities only — it has no field for status-integration family; that's wired separately in step 2.

2. **Wire deterministic status detection** in `apps/desktop/src-tauri/src/commands/status_integration.rs`. Pick the family that matches the new agent's harness and add one `family_for` match arm pointing at a new config const — `ensure_status_integration`/`remove_status_integration` themselves never change, only the data:
   - If it writes lifecycle events into a JSON hook-array config file (like Claude Code and Codex), add a `JsonHookConfig` const (path components + `ManagedEvent` mappings) and a `"newagent" => Family::JsonHooks(&NEWAGENT_HOOKS)` arm in `family_for`.
   - If it has a JS plugin system (like OpenCode), add a `JsPluginConfig` const (plugin dir components + event names) and a `"newagent" => Family::JsPlugin(&NEWAGENT_PLUGIN)` arm instead.

   `family_for`'s `match agent_id { ... }` is independent of the `AGENTS` map in `agents.ts` — adding an `AGENTS` entry alone does nothing for status detection; you must also add the `family_for` arm here (`CODEX_HOOKS` is a worked example: a second agent added to the `JsonHooks` family with zero new install/uninstall logic). `usePtySession` calls `ensure_status_integration(agentId, host)` automatically before every `pty_start` for `kind === "agent"` sessions, so once `family_for` has an arm for the new `agentId` there is no manual per-agent setup step for the user.

3. **Nothing else needs to change.** `LaunchControls`, `NewWorkspacePage`, `WorkspaceContextMenu`, and the Settings default-agent picker all read `AGENTS` (via `Object.entries(AGENTS)` or the `AgentId` union) generically, so the new agent shows up in every picker automatically.

4. **If the new agent mints its own session id** (rather than accepting one Atelier assigns, the way Claude accepts `--session-id`), it can't use `supportsSessionResume`/`ClaudeSessionArg` — that path only works when Atelier can dictate the id upfront. Instead, give it `discoverSessionFlag` (the flag that resumes an *existing* session by id) and a Rust command that discovers the agent's own most-recently-active session id from wherever it stores them on disk, called from `usePtySession.ts`'s async launch effect right before spawn (not from `buildCommand`, which stays synchronous). See Pi's integration for the pattern: `AGENTS.pi.capabilities.discoverSessionFlag` in `agents.ts`, `commands::pi_session::discover_pi_session` in Rust, and the discovery step in `usePtySession.ts`.

### A new Tauri command

1. Add a `#[tauri::command]` function in `src-tauri/src/lib.rs`.
2. Add it to `tauri::generate_handler![...]` in `run()`.
3. From the frontend, call `invoke("your_command", { ...args })`.

Custom commands don't need a capability entry — only plugin commands and core APIs do.

### A new shadcn component

```sh
pnpm dlx shadcn@latest add <name> --no-reinstall
```

Components land in `src/components/ui/`. Import via `@/components/ui/<name>`.

### A new Tauri plugin

1. Add the Rust crate (e.g. `tauri-plugin-something = "2"`) to `src-tauri/Cargo.toml`.
2. Register it in `src-tauri/src/lib.rs` with `.plugin(tauri_plugin_something::init())`.
3. Add `"something:default"` to `src-tauri/capabilities/default.json` permissions.
4. Add the JS package: `pnpm add @tauri-apps/plugin-something`.

### A new backend route

1. Create `apps/backend/src/routes/<name>.ts` — export a Fastify plugin function.
2. Register it in `apps/backend/src/app.ts` with `app.register(...)`.
3. Add the corresponding typed methods to `apps/desktop/src/lib/backendClient.ts`.
4. Add Zod schemas for request/response bodies to `packages/shared/src/types/` if shared with the frontend.

### A new ticket-provider adapter (Jira, Linear, …)

The Board Spaces ticketing layer is ports & adapters — a new provider is a backend-only change:

1. Add the provider to `ProviderSchema` in `packages/shared/src/types/connection.ts` (`z.enum([...])`).
2. Create `apps/backend/src/connectors/<provider>.ts` exporting a `TicketConnector`: a private Zod schema for *that provider's* query params (`validateQuery`), `listTickets`/`getTicket` that call the provider API and map results into the normalized `Ticket` (export a pure `normalize*` for tests), and `testConnection`.
3. Register it in `apps/backend/src/connectors/registry.ts`.
4. Add a per-provider query-builder form on the desktop — `apps/desktop/src/components/organisms/<Provider>BoardForm.tsx` — and route to it in `QueryForm.tsx` (`switch (provider)`).

The normalized `Ticket`, the opaque board `query`, the `/tickets` routes, `BoardView`, and the send-to-agent flow are all provider-agnostic and need no changes.

## Settings → SSH Hosts tab

Remote hosts are explicitly registered, not auto-discovered — no host is
registered by default. `store/sshHosts.ts` (`useSshHosts`, persisted via
`LazyStore("ssh-hosts.json")`) is the single source of truth for every host
list in the app (Machines tab, Usage tab, New Workspace host picker). The
`SshHostsTab` organism manages the registry: "Add host" opens `SshHostDialog`
for manual entry (alias/hostname/user/port, edit and remove supported);
"Import from SSH config" opens `ImportSshHostsDialog`, which calls
`read_ssh_hosts` to parse `~/.ssh/config` and lets the user check off which
of the not-yet-registered hosts to import.

## Settings → Machines tab

Lists this machine plus every registered SSH host (from the registry above)
and shows each one's logged-in Claude account. The `MachineAccounts` organism
fans detection out concurrently so a slow/dead host never blocks the list;
the Refresh button re-runs detection (it no longer re-fetches the host list —
that comes from the registry). Indicators: green = logged in, amber = not
logged in, grey = Claude Code not installed, red = connection failed.

- **Settings → Usage tab.** Per-account Claude usage (tokens / est. cost /
  sessions / model breakdown) across the same machines, grouped by account email
  (`UsageTab` → `read_*_usage`). A window switcher (Today / 7d / 30d / All) filters
  client-side over cached day-buckets — no re-fetch. Cost is estimated from
  `lib/modelPricing.ts` and is meaningless on flat-rate Max plans (labeled "est.").

- **Settings → Integrations tab.** Manages ticket-provider connections
  (`IntegrationsTab` → backend `/connections`). Each `ConnectionRow` has Test
  (`/connections/:id/test`) and Remove; the add form creates one with a write-only
  PAT (password field, never read back). The GitLab PAT only needs the **`read_api`**
  scope (the connector is read-only — issues read + `GET /user` for Test); the token's
  user also needs Reporter/Guest access to the target projects/groups. These
  connections are what a Board space binds to — see Board Spaces in `architecture.md`.
