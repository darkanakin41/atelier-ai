# Architecture

How Atelier is wired together. Update this file whenever the structure changes.

## High-level

```mermaid
flowchart LR
    subgraph Frontend [React + Vite]
        Sidebar[Sidebar / NewWorkspaceDialog] --> Store[Zustand workspaces store]
        Store <--> Disk[(workspaces.json\nvia plugin-store)]
        Term[Terminal per session] <--> XTerm[xterm.js]
        Store --> Term
    end

    subgraph Backend [Tauri 2 + Rust]
        Cmd[Tauri commands\npty_start/write/resize/kill\nkeyed by id]
        Map[HashMap&lt;id, PtySession&gt;]
        Reader[reader thread per id]
    end

    Child[Agent process\n e.g. pwsh -Command claude]

    Term -- invoke {id, ...} --> Cmd
    Cmd -- spawn --> Map
    Map <--> Child
    Map --> Reader
    Reader -- emit pty-data {id, data} --> Term
```

## Current scope (1.4.0)

A single-machine desktop app with a **workspaces** model. Each workspace holds an ordered list of terminal sessions arranged in a horizontal or vertical split. Sessions can be added (Ctrl+Shift+T or the `+` button), closed, and reordered by drag-and-drop. Switching workspaces is a visibility flip — all PTYs and xterm state survive in the background. The workspace list is persisted to disk; runtime state (sessions, split direction, scrollback) is not.

When no workspace is active, a **launcher page** is shown: the creation form on the left and recently opened workspaces on the right.

## Components

### Frontend (`src/`)

| File | Role |
| --- | --- |
| `App.tsx` | Top-level shell. Sidebar + content layout; renders `NewWorkspacePage` when no workspace is active, otherwise renders session panes. Loads the workspace list on mount. |
| `components/Sidebar.tsx` | Workspace list with active state + running indicator. "+ New" button calls `deactivate()` to show the launcher. Hover row reveals rename / delete. |
| `components/NewWorkspacePage.tsx` | Launcher page: creation form (left) + recent workspaces list (right). Shown when `activeId` is undefined. |
| `components/RemoteFolderPicker.tsx` | Editable path bar + directory list via `remote_ls`; loading/error states; `..` navigation. |
| `components/SessionPane.tsx` | Single pane: slim header (drag handle, `#N` label, close button) + `Terminal`. Participates in `@dnd-kit/sortable` for drag-to-reorder. |
| `components/Terminal.tsx` | xterm.js host scoped to a `sessionId`. Filters `pty-data` / `pty-exit` events by id; sends `pty_write`, `pty_resize`, `pty_kill` with id. Accepts an `onShortcut` prop wired to `attachCustomKeyEventHandler`. |
| `store/workspaces.ts` | Zustand store: persisted workspace list, `activeId`, in-memory `layouts` map (workspaceId → `{ sessions[], direction, activeSessionId }`). Persists workspace list to `workspaces.json` via `tauri-plugin-store`. |
| `lib/agents.ts` | The `AGENTS` map + `buildCommand(agentId, folder, remoteHost?)` — returns `{ command, args, cwd? }`. Remote workspaces produce `ssh -t <host> "cd … && claude"`. |
| `components/ui/*` | shadcn primitives. |
| `lib/utils.ts` | `cn` helper. |

### Backend (`src-tauri/`)

| File | Role |
| --- | --- |
| `src/lib.rs` | Tauri builder, plugin registration (`dialog`, `opener`, `store`), PTY commands keyed by session id, reader threads. |
| `Cargo.toml` | Rust deps. |
| `capabilities/default.json` | Permissions granted to the main window (`core:default`, `dialog:default`, `opener:default`, `store:default`). |

## PTY lifecycle

The Rust side keeps a `Mutex<HashMap<String, PtySession>>` so multiple PTYs run in parallel, each addressed by a session id minted on the frontend.

1. **Open workspace.** The user clicks a workspace in the sidebar. If no runtime exists for it, the store generates a fresh `sessionId` (uuid via `crypto.randomUUID()`) and inserts a runtime entry.
2. **Terminal mounts**, keyed on `sessionId`. It creates an xterm instance, opens it on a DOM ref, attaches the `FitAddon` and `WebglAddon`.
3. **Listeners armed.** It calls `listen("pty-data", ...)` and `listen("pty-exit", ...)` before starting the PTY, filtering each event by `payload.id === sessionId` so events from sibling sessions don't cross over.
4. **`pty_start` invoked** with `{ id, command, args, cwd, rows, cols }`.
5. **Rust side** opens a PTY pair via `native_pty_system().openpty(...)`, spawns the child on the slave side, takes a writer and a cloned reader from the master, inserts `{ writer, master }` into the map under `id`, and spawns a reader thread that emits `pty-data` with `{ id, data }` payloads.
6. **Bidirectional flow.** xterm's `onData` → `invoke("pty_write", { id, data })` → Rust looks up the writer in the map. PTY output → reader thread → `emit("pty-data", { id, data })` → frontend listener (filtered by id) → `term.write(...)`.
7. **Switch workspaces.** Setting `activeId` to another workspace in the store flips visibility on the terminal panes. No PTY is killed; both runtimes keep streaming into their xterm instances (offscreen output accumulates in the buffer).
8. **Delete workspace / app quit.** Removing a workspace removes its runtime; the Terminal unmounts and invokes `pty_kill` with its id, which removes the entry from the map (dropping writer + master signals EOF to the reader, which exits cleanly).
9. **Child exit.** The reader hits EOF, emits `pty-exit` with `{ id }`, and the thread exits. The terminal prints `[process exited]` and the store marks the runtime `exited`.

## State and key flow

The session id minted on workspace open is the stable key. The `Terminal` component is keyed on `sessionId`, so a runtime gets exactly one xterm instance for its lifetime — switching workspaces is a visibility flip, not a remount, which preserves scrollback. Killing and starting a fresh session for a workspace means generating a new `sessionId`.

The workspace list itself is persisted to `workspaces.json` (via `tauri-plugin-store`) on every mutation. The `runtimes` map is in-memory only, so quitting the app drops all running sessions and the next launch starts fresh with workspaces idle.

## Agent invocation

Agents are defined in `src/lib/agents.ts` as:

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

## Future layout improvements

The current layout model is flat: N sessions arranged in one direction (H or V) with equal splits. To add resizable dividers, replace equal flex fractions with a `flex-basis` driven by per-session size state and wire `onMouseDown` resize handles between panes. Nested splits (tmux-style) would require a recursive tree data structure — deferred beyond 1.x.

## Future phases

See [`project-plan.md`](project-plan.md) for the full roadmap, goals, and open questions. 2.0.0 splits the runtime into a Kubernetes service so the same backend can be driven from multiple clients.
