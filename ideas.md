# Ideas

Scratch space for next-step ideas — no commitment, no priority order.

---

## UI / UX

- **Split-pane terminal** — two terminals side by side in one workspace (deferred in 1.1.0)

- **Keyboard-first navigation** — focus management so the whole app is operable without a mouse (workspace switch, session switch, launch, terminal focus)

## Code quality

- **Storybook (or equivalent)** — isolated component playground for atoms/molecules

## 2.0.0 pre-work (local, no k8s yet)

- **Extract a `SessionManager` service layer** — decouple session creation/teardown from React components so the same logic can be driven by a network layer later
- **Persistent session log** — write PTY output to a local file per session; survive app restarts
- **Workspace metadata in store** — last-opened timestamp, agent used, session count; makes 2.0.0 storage migration easier
- **Protocol sketch** — write a draft WebSocket message schema (start, input, output, resize, exit) before the backend exists, so the client refactor and backend implementation can be developed in parallel
