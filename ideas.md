# Ideas

Scratch space for next-step ideas — no commitment, no priority order.

---

## UI / UX

- **Session search / filter** — filter sidebar sessions by name or status; useful once workspaces accumulate many sessions
- **Split-pane terminal** — two terminals side by side in one workspace (deferred in 1.1.0)
- **Keyboard-first navigation** — focus management so the whole app is operable without a mouse (workspace switch, session switch, launch, terminal focus)

## Developer experience

- **Workspace import/export** — serialize a workspace config (folder, agent, env vars) to JSON for sharing or backup

## Code quality

- **E2E smoke tests** — a single Playwright/WebdriverIO test that launches the app and asserts the workspace page renders; CI gate
- **Storybook (or equivalent)** — isolated component playground for atoms/molecules
- **Virtualize `FileExplorer`** — renders all visible nodes as DOM elements; heavy in large repos; `@tanstack/virtual` would fix it
- **Structured error reporting** — Tauri commands return raw `String` errors; a typed `{ code, message }` shape would let the frontend show friendlier messages

## 2.0.0 pre-work (local, no k8s yet)

- **Extract a `SessionManager` service layer** — decouple session creation/teardown from React components so the same logic can be driven by a network layer later
- **Persistent session log** — write PTY output to a local file per session; survive app restarts
- **Workspace metadata in store** — last-opened timestamp, agent used, session count; makes 2.0.0 storage migration easier
- **Protocol sketch** — write a draft WebSocket message schema (start, input, output, resize, exit) before the backend exists, so the client refactor and backend implementation can be developed in parallel
