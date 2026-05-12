# Ideas

Scratch space for next-step ideas — no commitment, no priority order.
Items marked ~~like this~~ are done.

---

## UI / UX

- **Session search / filter** — filter sidebar sessions by name or status; useful once workspaces accumulate many sessions
- ~~**Session rename**~~ — double-click a session label to rename it inline
- ~~**Drag-to-reorder sessions**~~ — dnd-kit is already in the stack
- **Split-pane terminal** — two terminals side by side in one workspace (deferred in 1.1.0)
- ~~**Terminal font size control**~~ — keyboard shortcut or setting to bump xterm font size up/down
- **Keyboard-first navigation** — focus management so the whole app is operable without a mouse (workspace switch, session switch, launch, terminal focus)
- ~~**Command palette**~~ — `Ctrl+K` quick-open for workspaces, sessions, commands
- ~~**Notifications / toast on agent exit**~~ — native OS notification or in-app toast when a background session finishes or crashes
- **Keyboard shortcut overlay** — press `?` to show a cheatsheet of all shortcuts
- **Workspace avatar** — colored initial derived from workspace name in the sidebar; makes scanning a long list faster
- **Recent files per workspace** — remember the last N files opened in CodeViewer; show them in the Files tab
- **Compact sidebar** — icon-only mode to reclaim horizontal space
- **File tree: expand to git-modified files** — auto-expand to first modified file when opening the Files tab

## Developer experience

- ~~**Per-workspace `.env` injection**~~ — let a workspace define env vars that get merged into the agent's environment at launch time
- **Custom agent per workspace** — override the global agent choice at the workspace level
- **Session transcript export** — save the terminal output of a session to a file
- **Quick-launch from CLI** — `atelier open <path>` deep-links into the app and opens/focuses that workspace
- **Workspace import/export** — serialize a workspace config (folder, agent, env vars) to JSON for sharing or backup
- **Watch-mode git status** — refresh git badges automatically when files change (Tauri `fs` watcher) instead of only on workspace open

## Code quality

- **E2E smoke tests** — a single Playwright/WebdriverIO test that launches the app and asserts the workspace page renders; CI gate
- **Storybook (or equivalent)** — isolated component playground for atoms/molecules
- ~~**`highlight.js` lazy load**~~ — CodeViewer dynamically imports `highlight.js`; warmed up in background on app start
- **Error boundaries** — wrap `WorkspacePanel`, `CodeViewer`, and `FileExplorer` so a crash in one panel doesn't blank the whole app
- **`React.memo` on `SessionPane`** — re-renders on every store change even when props haven't changed; memoizing cuts unnecessary xterm interaction
- **Virtualize `FileExplorer`** — renders all visible nodes as DOM elements; heavy in large repos; `@tanstack/virtual` would fix it
- **Centralize store selectors** — `activeWorkspace`, `activeLayout` computed inline in App.tsx on every render; derived selectors in the store would eliminate duplicated `find()` calls
- **Structured error reporting** — Tauri commands return raw `String` errors; a typed `{ code, message }` shape would let the frontend show friendlier messages

## Stability / ops

- **Watch-mode git status** — see DX section above

## 2.0.0 pre-work (local, no k8s yet)

- **Extract a `SessionManager` service layer** — decouple session creation/teardown from React components so the same logic can be driven by a network layer later
- **Persistent session log** — write PTY output to a local file per session; survive app restarts
- **Workspace metadata in store** — last-opened timestamp, agent used, session count; makes 2.0.0 storage migration easier
- **Protocol sketch** — write a draft WebSocket message schema (start, input, output, resize, exit) before the backend exists, so the client refactor and backend implementation can be developed in parallel
