# Architecture

How Atelier is wired together. Update this file whenever the structure changes.

## High-level

```mermaid
flowchart LR
    subgraph Frontend [React + Vite]
        UI[SessionBar / Terminal] --> Store[Zustand session store]
        UI <--> XTerm[xterm.js]
    end

    subgraph Backend [Tauri 2 + Rust]
        Cmd[Tauri commands\npty_start/write/resize/kill]
        PTY[portable-pty master]
        Reader[reader thread]
    end

    Child[Agent process\n e.g. pwsh -Command claude]

    UI -- invoke --> Cmd
    Cmd -- spawn --> PTY
    PTY <--> Child
    PTY --> Reader
    Reader -- emit pty-data --> UI
    UI -- listen pty-data --> XTerm
```

## Phase 1 scope

A single-machine desktop app. One terminal pane. No backend, no sync, no remote execution. The user picks a folder, picks an agent, and the embedded terminal runs that agent in that folder.

## Components

### Frontend (`src/`)

| File | Role |
| --- | --- |
| `App.tsx` | Top-level shell. Mounts `SessionBar` and conditionally mounts `Terminal` keyed on the session store's `sessionKey`. |
| `components/SessionBar.tsx` | Folder picker (Tauri dialog), agent dropdown, Launch button. |
| `components/Terminal.tsx` | xterm.js host. On mount, calls `pty_start`, listens to `pty-data`, forwards `onData` to `pty_write` and `onResize` to `pty_resize`. On unmount, calls `pty_kill`. |
| `store/session.ts` | Zustand store: selected folder, selected agent, `sessionKey`. Defines the `AGENTS` map. |
| `components/ui/*` | shadcn primitives. |
| `lib/utils.ts` | `cn` helper. |

### Backend (`src-tauri/`)

| File | Role |
| --- | --- |
| `src/lib.rs` | Tauri builder, plugin registration, PTY commands, reader thread. |
| `Cargo.toml` | Rust deps. |
| `capabilities/default.json` | Permissions granted to the main window. |

## PTY lifecycle

1. **Launch click.** `useSession.launch()` increments `sessionKey`.
2. **Terminal mounts** (keyed on `sessionKey`). It creates an xterm instance, opens it on a DOM ref, attaches the `FitAddon` and `WebglAddon`.
3. **Listeners armed.** It calls `listen("pty-data", ...)` and `listen("pty-exit", ...)` before starting the PTY, so no early output is dropped.
4. **`pty_start` invoked** with `{ command, args, cwd, rows, cols }`.
5. **Rust side** opens a PTY pair via `native_pty_system().openpty(...)`, spawns the child on the slave side, takes a writer and a cloned reader from the master, stores writer + master in app state, and spawns a thread that reads from the master and emits `pty-data` events.
6. **Bidirectional flow.** xterm's `onData` → `invoke("pty_write", { data })` → Rust writer. PTY output → reader thread → `emit("pty-data", text)` → frontend listener → `term.write(text)`.
7. **Relaunch.** Clicking Launch again bumps `sessionKey`. React unmounts the existing `Terminal`, which invokes `pty_kill` (drops writer + master in Rust state — closing the PTY signals EOF to the reader thread, which exits cleanly). A new `Terminal` mounts and starts a fresh PTY.
8. **Child exit.** The reader hits EOF, emits `pty-exit`, and the thread exits. The terminal prints `[process exited]`.

## State and key flow

`sessionKey` is the trick that makes Launch idempotent. The `Terminal` component is keyed on it, so changing the key forces React to unmount + remount the component — which runs the cleanup (kills the old PTY) and the effect (starts a new one) without any imperative reset logic.

## Agent invocation

Agents are defined in `src/store/session.ts` as:

```ts
const AGENTS = {
  claude: {
    label: "Claude Code",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "claude"],
  },
};
```

On Windows we host the agent inside `pwsh` so PATH resolution finds `.cmd` shims (npm-installed CLIs like `claude` install as `claude.cmd`). `portable-pty`'s `CommandBuilder` uses `CreateProcess` under the hood, which doesn't search PATH for `.cmd` extensions by itself. Adding a new agent means adding a row to the map; pick the hosting shell that matches its installer.

## Future phases

See [`project-plan.md`](project-plan.md) for the full roadmap, goals, and open questions. Phase 2 splits the runtime into a Kubernetes service so the same backend can be driven from multiple clients.
