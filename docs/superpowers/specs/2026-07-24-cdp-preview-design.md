# CDP-driven preview — design

> Issue: [#224](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/work_items/224) · Date: 2026-07-24 · Status: approved, pre-implementation

## Goal

Replace the embedded WebView2-child-HWND preview with a CDP (Chrome DevTools Protocol)-driven floating browser window. The current system (`commands/preview.rs`, `usePreviewIpc.ts`) glues a native WebView2 child window to a `<div>` by continuously re-synced bounds. This has produced a recurring class of bugs: blank/ghost webviews from mismatched `additionalBrowserArgs` (issue #125), main-thread deadlocks requiring every command to be async, generation counters to guard concurrent open/close/resize races, and — because the native surface is OS-composited and ignores CSS z-index — an app-wide `overlayVisibility` MutationObserver hack just to hide it behind any Radix overlay/toast. It's also Windows-only for navigation history and grab-mode (WebView2 COM APIs), and has no DevTools.

Scope: **Windows only**, for now. Cross-platform is out of scope for this design.

## 1. Backend — browser process + CDP session management

New module `commands/preview.rs` (rewritten in place) using the `chromiumoxide` crate for CDP transport/session/event handling instead of `wry`/WebView2 COM APIs.

- **One browser process per app session.** Lazily launched on the first `preview_open`, using the user's configured browser executable (default: auto-detected Edge install path at `%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe` / `%ProgramFiles%\...`, overridable via a new setting). Launched with `--remote-debugging-port=0 --user-data-dir=<atelier-managed temp dir>` so it never touches the user's real Edge profile/cookies/history, and doesn't require closing/attaching to an already-running instance. Port 0 lets the OS assign a free port; Atelier reads it from the `DevToolsActivePort` file chromiumoxide writes into the user-data dir, then confirms liveness via `http://127.0.0.1:<port>/json/version`.
- **One CDP `Target` per open preview tab**, created via `Target.createTarget` with `newWindow: true` — this is what makes each preview tab its own real, independently movable/closable OS window, without spawning a new browser process per tab.
- `PreviewState`: `Mutex<HashMap<pane_id, PreviewEntry>>` where `PreviewEntry { target_id, armed: bool }`. No `gen` counters — CDP's `Target.targetDestroyed` event is the single source of truth for whether a target is alive, so there's no ambiguity from overlapping async open/close calls the way there was with `add_child`/bounds races.
- Commands (all `async`, registered in `lib.rs` next to the existing six):
  - `preview_open(pane_id, url) -> ()`: lazily launch browser if not running, `Target.createTarget`, store `target_id`, navigate to `url`.
  - `preview_navigate(pane_id, url) -> ()`: `Page.navigate` on the existing target.
  - `preview_close(pane_id) -> ()`: `Target.closeTarget`; remove from `PreviewState`.
  - `preview_back(pane_id) / preview_forward(pane_id) -> ()`: `Page.getNavigationHistory` to find the adjacent entry, then `Page.navigateToHistoryEntry`.
  - `preview_reload(pane_id) -> ()`: `Page.reload`.
  - `preview_grab_set_armed(pane_id, armed: bool) -> ()`: same shape as today — Rust-held boolean is the source of truth since any injected JS state resets on navigation/reload.
- **Lifecycle:** subscribe to CDP's `Target.targetDestroyed` browser-wide event once per browser-process launch; on receipt, look up which `pane_id` owned that `target_id` and emit a `preview-closed` event to the frontend (covers the user manually closing the floating window). If the browser process itself exits/crashes, treat all its targets as closed and relaunch lazily on the next `preview_open` — no auto-relaunch-and-reattach.
- **Removed entirely:** bounds-sync (`preview_resize`, `ResizeObserver` wiring), `preview_set_visible`, the shared-`additionalBrowserArgs` requirement, `grab_overlay.js`'s WebView2-specific injection transport (`AddScriptToExecuteOnDocumentCreated`/`WebMessageReceived` → CDP equivalents, see §3), and the `overlayVisibility` store + `useAnyOverlayOpen` hook (no longer needed since the preview is never a native windowed surface embedded inside Atelier's own window).

## 2. Frontend — WorkspacePanel tab

Preview reverts to a **fixed `WorkspacePanel` tab** (alongside `tools`/`files`/`skills`/`agents`/`claude.md`/`context`), not a pane-tree `SessionPane`. Rationale: once the rendered page lives entirely in an external OS window, Atelier's own UI has no visual content to give resizable pane real estate to — what's left (URL bar, buttons, a toggle, a status dot) is fixed-height control-surface content, which is what tabs are for.

`PreviewPaneBody.tsx` shrinks to:
- URL bar (Enter navigates: opens if closed, `preview_navigate`s if already open)
- Back / forward / reload buttons — thin wrappers over the new commands, kept for parity even though the floating window has native equivalents
- Open/close toggle + status indicator (idle / launching / connected / crashed-disconnected)
- Grab-mode arm/disarm toggle
- Dev-server-detected banner (moved here from wherever it currently surfaces in the terminal pane, since this tab is now the natural home for it)

`usePreviewIpc.ts` loses all bounds-push logic (no more `panelRef`/`ResizeObserver`/scroll-listener wiring); it becomes a straightforward command-invoking + event-subscribing hook (`preview-navigated`, new `preview-closed`).

## 3. Grab-mode port

`grab_overlay.js`'s DOM logic (hover highlight, click/right-click capture of selector/DOM path/classes/computed styles/a11y info/HTML+text snippets/React fiber info) is browser-JS, not WebView2-specific, and carries over unchanged. Only the transport changes:
- Injection: `Page.addScriptToEvaluateOnNewDocument` instead of `AddScriptToExecuteOnDocumentCreated` — same "runs on every new document" semantics.
- Return channel: `Runtime.addBinding` (exposes a callable function the page-side script invokes) instead of `window.chrome.webview.postMessage` / `WebMessageReceived`.
- Screenshot capture: `Page.captureScreenshot` (same crop/re-encode/2MB-cap logic as today, just a different capture call).
- `usePreviewGrabMode.ts` on the frontend is unaffected — it already just consumes a structured payload event; only the Rust-side transport underneath changes.

## 4. Settings

New setting: preview browser executable path. Default: auto-detected Edge. If auto-detection fails and no override is set, `preview_open` surfaces an error banner in the tab ("no browser found — set a path in settings") rather than silently failing.

## 5. SSH remote preview parity

Unaffected. The existing `localhost:PORT` → forwarded `127.0.0.1:localPort` URL rewrite (`usePreviewSshForward.ts`, `previewUrl.ts`) happens before the URL is handed to `preview_open`/`preview_navigate` — it doesn't care whether the destination is an embedded or floating browser.

## 6. Error handling

- Browser executable missing/unlaunchable → error banner in the tab, no retry loop.
- CDP connection drops mid-session (browser crash) → all open tabs for that process flip to "crashed-disconnected"; reopening any of them relaunches the browser process fresh.
- User manually closes the floating window → `Target.targetDestroyed` → tab flips to "closed" (not an error state); reopening creates a fresh target.
- No auto-restart-and-reattach anywhere — closed/crashed means closed, matching how a manually-closed browser tab behaves today. Simpler to reason about than trying to resurrect state across a process boundary Atelier doesn't fully control.

## 7. Testing

- Rust: unit tests for the CDP command wrappers against a mocked `chromiumoxide` session (browser-launch/target-lifecycle logic should be testable without a real browser; navigation/grab-mode command bodies mocked at the CDP-call boundary). Confirm during implementation whether `chromiumoxide` exposes a clean test/mock seam, or whether a thin trait wrapping the CDP calls is needed to make this mockable.
- Frontend: `usePreviewIpc.test.ts` and `usePreviewGrabMode.test.ts` keep their existing shape, reasserting against the new (simpler) command surface — bounds-sync-specific test cases are deleted, not adapted.
- `overlayVisibility`/`useAnyOverlayOpen` tests are deleted along with the code.

## Out of scope

- Cross-platform (macOS/Linux) support.
- Docking/repositioning the floating window to visually sit inside the Atelier pane — it's a genuinely separate window the user positions themselves.
- A live thumbnail/screenshot preview inside the Atelier tab.
- Multiple simultaneous browser processes / browser choice per tab — one process, one executable path setting, shared across all tabs in a session.
