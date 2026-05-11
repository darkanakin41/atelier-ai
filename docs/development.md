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
pnpm tauri dev
```

The first `pnpm tauri dev` downloads and compiles the full Rust dependency tree (~400 crates, a few minutes). Subsequent runs are incremental.

## Dev loop

- **Frontend changes** (`src/**`) — Vite HMR; no rebuild needed.
- **Rust changes** (`src-tauri/**`) — Tauri watches and recompiles. The app process is killed and re-spawned; the existing window closes.
- **Capability/permission changes** (`src-tauri/capabilities/**`) — also triggers a rebuild.
- **Dep changes** (`package.json` / `Cargo.toml`) — `pnpm install` for JS, automatic for Rust on next build.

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

### shadcn CLI prompts even with `-y`

`pnpm dlx shadcn@latest init` and `add` open interactive prompts (preset choice, "reinstall existing components?") that `-y` does not skip. The flag combination that works for our setup is:

```sh
pnpm dlx shadcn@latest add <component> --no-reinstall
```

For `init`, we used `-t vite -b radix -p nova -y -f --no-reinstall` once at scaffold time — see `components.json`.

## Adding things

### A new agent

Edit `src/store/session.ts` and add an entry to the `AGENTS` map:

```ts
export const AGENTS = {
  claude: { ... },
  newagent: {
    label: "New Agent",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "newagent"],
  },
};
```

The `AgentId` union and the dropdown in `SessionBar` pick up the new entry automatically. Wrap the command with `pwsh -Command <agent>` on Windows so PATH/`.cmd` resolution works.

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
