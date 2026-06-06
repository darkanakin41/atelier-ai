# Background notifications + in-workspace highlight — design

> Issue: [#2](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/work_items/2) · Date: 2026-06-06 · Status: approved, pre-implementation · Builds on #1 (merged)

## Goal

When a background agent changes to a "come look at me" state, tell the user — via an in-app toast and/or an OS system notification, user-configurable — and inside a workspace, visually highlight *which* session is waiting. Builds directly on #1's `Session.status` model: this feature consumes status **transitions** (#1 rendered current state).

herdr-inspired: "notifications — sounds and toasts for background events; tab-aware suppression."

## Trigger states

A session transitioning **into** `blocked` (needs input/approval) or **into** `done` (turn finished) is notify-worthy. `working`/`idle`/`exited` are not. Each trigger is individually toggleable.

## 1. Settings (local, per-machine)

Extend `useSettings` (`store/settings.ts`). These live in the local `settings.json` only — **not** synced to the backend (per-machine, like `terminalFontSize`).

```ts
type NotificationSettings = {
  enabled: boolean;                 // master         default true
  onBlocked: boolean;               //                default true
  onDone: boolean;                  //                default true
  toast: boolean;                   // in-app channel default true
  system: boolean;                  // OS channel     default true
  systemOnlyWhenUnfocused: boolean; //                default true
  sound: boolean;                   //                default false
};
```

Added to the `Settings` type as `notifications: NotificationSettings`, with a `DEFAULTS.notifications`, persisted in the existing `update()` write, and merged on `load()` (a partial saved object backfills missing keys from defaults).

## 2. Pure logic — `lib/notifications.ts` (new)

No I/O. The testable core.

- `export type NotifyTrigger = "blocked" | "done"`.
- `export type Transition = { workspaceId: string; sessionId: string; status: NotifyTrigger }`.
- **`diffTransitions(prev: Record<string, WorkspaceLayout>, next: Record<string, WorkspaceLayout>): Transition[]`** — for every session present in both `prev` and `next` whose status **changed** and whose new status is `blocked` or `done`, emit a `Transition`. Sessions absent from `prev` (just created) never trigger. This is edge-detection: #1's matcher re-fires `blocked` on many chunks, but the reducer keeps the status `blocked`, so `prev.status === next.status` → no transition → no duplicate notification.
- **`shouldNotify(trigger, isActiveWorkspace, windowFocused, s: NotificationSettings): { toast: boolean; system: boolean; sound: boolean }`** — decision table:
  - `!s.enabled` → all false.
  - `trigger === "blocked" && !s.onBlocked` → all false. `trigger === "done" && !s.onDone` → all false.
  - **Suppress entirely** when `isActiveWorkspace && windowFocused` (you're looking right at it) → all false.
  - `toast = s.toast && windowFocused` (a toast is useless when the window is hidden).
  - `system = s.system && (s.systemOnlyWhenUnfocused ? !windowFocused : true)`.
  - `sound = s.sound && (toast || system)`.

`WorkspaceLayout` is imported from `store/workspaces`. `diffTransitions` only reads `layout.sessions[].{sessionId,status}`.

## 3. Watcher + dispatch — `lib/useNotificationWatcher.ts` (new hook)

Mounted once in `App`. Wires the pure logic to the side-effecting world.

- On mount: `useWorkspaces.subscribe((state, prev) => …)`. For each `t` in `diffTransitions(prev.layouts, state.layouts)`: read `activeId` from `state`, compute `isActiveWorkspace = t.workspaceId === activeId`, read the current `notifications` settings and `windowFocused`, call `shouldNotify(...)`, then `dispatchNotification(decision, content(t))`.
- **Window focus**: track via Tauri `getCurrentWindow().onFocusChanged(({ payload }) => …)`, stored in a ref. Initialised to `true`.
- **`dispatchNotification(decision, { title, body })`** (impure, thin):
  - `toast` → existing `sonner` `toast(title, { description: body })`.
  - `system` → `@tauri-apps/plugin-notification`: if `!(await isPermissionGranted())` then `await requestPermission()`; if granted, `sendNotification({ title, body })`. Lazy — permission requested on first system dispatch only.
  - `sound` → a short Web Audio beep (`AudioContext` oscillator, ~120 ms). No bundled asset.
- **Content**: `title` = the workspace name (looked up from the store); `body` = `"Needs your input"` (blocked) / `"Finished"` (done). Session label (e.g. `#02`) appended when the workspace has more than one session, so the user knows which pane.
- Cleanup on unmount: unsubscribe + dispose the focus listener.

## 4. Tauri plugin wiring

- `apps/desktop/src-tauri/Cargo.toml`: `tauri-plugin-notification = "2"`.
- `apps/desktop/src-tauri/src/lib.rs`: `.plugin(tauri_plugin_notification::init())`.
- `apps/desktop/src-tauri/capabilities/default.json`: add `"notification:default"` to `permissions`.
- `apps/desktop/package.json`: `@tauri-apps/plugin-notification`.

## 5. Settings UI — `components/organisms/SettingsScreen.tsx`

Add a **Notifications** section rendering the §1 toggles. Layout (from the approved mockup):

```
Notifications                       [on]      ← master; when off, the rest is disabled
  Notify when:   [x] Blocked  [x] Done
  In-app toast              [x]
  System notification       [x]
   └ only when window unfocused  [x]          ← indented; disabled when System is off
  Play sound                [ ]
```

Each toggle calls `useSettings.update({ notifications: { ...current, <key>: value } })`. Reuse existing settings-row primitives/`FormRow` patterns already in `SettingsScreen`. Every control gets a label/`aria-label` (project a11y rule).

## 6. In-workspace pane highlight — `components/SessionPane.tsx`

The pane root `<div>` (currently `border` + `isActive` border color + an active top-glow line) gains a **status ring**:
- `blocked` → amber ring/glow (`var(--amber)` / `--amber-glow`).
- `done` → blue ring/glow (sky, matching #1's `StatusDot` done color, e.g. `rgb(56 189 248 / …)`).
- `working` / `idle` / `exited` → none.

Implemented as a conditional `boxShadow`/ring on the root div, **coexisting** with the existing active top-glow line (which stays as the focus indicator — a different visual: top line vs full ring). Purely presentational, driven by `session.status`. No new component (it's a few lines on the existing root div; per the one-component-per-file rule this stays inside `SessionPane`).

## 7. Testing

- `lib/notifications.ts` — `shouldNotify` every branch (disabled, each trigger toggle, view-suppression, toast-needs-focus, system focus refinement, sound gating); `diffTransitions` (into-blocked, into-done, no-op same status, new session ignored, working/idle/exited ignored, multi-session/multi-workspace). Full branch coverage.
- `store/settings.ts` — notification defaults present; `update({ notifications })` persists and round-trips; `load()` backfills missing keys.
- `components/SessionPane.tsx` — render test asserting the ring appears for `blocked`/`done` and is absent for `working`/`idle`.
- **Out of unit scope** (project policy — Tauri IPC / Audio): `useNotificationWatcher` dispatch wiring, `dispatchNotification`. Kept thin; logic lives in the tested pure functions.

## Scope boundary / non-goals

- No notification history/center, no click-to-focus-the-workspace from a notification (could be a later nicety) — YAGNI for now.
- Notification prefs are local only; no backend preference key.
- No change to #1's reducer/store status model — this is a pure consumer of transitions.
