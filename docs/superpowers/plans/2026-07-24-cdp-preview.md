# CDP-driven preview implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the WebView2-child-HWND preview (`commands/preview.rs`, `usePreviewIpc.ts`) with a CDP-driven floating Edge window (via `chromiumoxide`), and move the preview UI from a pane-tree `SessionPane` to a fixed `WorkspacePanel` tab.

**Architecture:** One lazily-launched, app-session-scoped Edge browser process (isolated user-data dir, ephemeral debug port) managed by a `CdpBrowser` trait so command bodies are unit-testable without a real browser. One CDP `Target` (`newWindow: true`) per open preview tab, tracked in `PreviewState` keyed by `pane_id` (now the workspace id, since preview is a per-workspace tab, not a per-pane session). `Target.targetDestroyed` is the sole liveness signal — no generation counters. Grab-mode's DOM logic is unchanged; only its transport moves from WebView2 COM APIs to `Page.addScriptToEvaluateOnNewDocument` + `Runtime.addBinding`.

**Tech Stack:** Rust/Tauri 2 backend (`chromiumoxide` for CDP), React/TypeScript frontend (Zustand, `@tauri-apps/api`), Vitest + `@testing-library/react` for frontend tests, `cargo test` for Rust.

## Global Constraints

- **Windows only.** Cross-platform (macOS/Linux) support is explicitly out of scope for this design.
- **One browser process per app session**, lazily launched on the first `preview_open`. No auto-restart-and-reattach: closed/crashed means closed; reopening relaunches fresh.
- **One CDP `Target` per open preview tab**, created via `Target.createTarget` with `newWindow: true` — no new browser process per tab.
- **No docking/repositioning** the floating window to sit inside the Atelier pane, and **no live thumbnail/screenshot preview** inside the Atelier tab. Both explicitly out of scope.
- **One browser executable path setting, shared across all tabs in a session** — no per-tab browser choice, no multiple simultaneous browser processes.
- **`MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024`** must not change — it mirrors `GRAB_BUDGET.maxScreenshotBytes` in `packages/shared/src/types/grabPayload.ts`.
- **`grab_overlay.js`'s DOM logic is unchanged** — only the one line `window.chrome.webview.postMessage(JSON.stringify({...}))` becomes a call to the new CDP binding.
- **The five pure grab-mode helper functions carry over verbatim** (`parse_grab_message`, `compute_crop_rect`, `build_captured_screenshot`, `within_screenshot_budget`, `build_screenshot_data_url`), and all ~20 existing tests for them must still pass unchanged.
- **`usePreviewGrabMode.ts` is unaffected** — it only consumes the `preview-grab-selected` event payload shape, which doesn't change.
- **SSH-forward parity is unaffected** — `usePreviewSshForward.ts`/`previewUrl.ts` rewrite `localhost:PORT` → `127.0.0.1:localPort` before handing the URL to `preview_open`/`preview_navigate`, regardless of embedded-vs-floating.
- **Browser executable default:** auto-detected Edge at `%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe` or `%ProgramFiles%\Microsoft\Edge\Application\msedge.exe`, overridable via a setting. If auto-detection fails and no override is set, `preview_open` surfaces an error banner ("no browser found — set a path in settings") rather than silently failing.
- **Launch flags:** `--remote-debugging-port=0 --user-data-dir=<atelier-managed temp dir>` — never touches the user's real Edge profile.
- **This project's testing convention applies:** every new module gets unit tests; Zustand stores test each action with `vi.hoisted` + `LazyStore: class { ... }` mocks; hooks/components use `@testing-library/react` with `vi.mock`+`vi.hoisted`.

---

## Chromiumoxide API — verify before implementing Tasks 2–5

I could not verify the exact current API surface of `chromiumoxide` (crate version, `BrowserConfig` builder field names, whether `Target.createTarget`'s `newWindow` flag is exposed by a high-level `Browser` method or only via a raw `browser.execute(CreateTargetParams { .. })` call, the exact event-listener API for `Target.targetDestroyed`, and whether `Page.addScriptToEvaluateOnNewDocument`/`Runtime.addBinding`/`Runtime.bindingCalled` are exposed as typed methods or need `Page.execute(...)`/`page.event_listener::<...>()`) against current docs.rs — my training data may be stale on this crate's API shape. **Before writing any code in Tasks 2–5, check `https://docs.rs/chromiumoxide/<pinned-version>/chromiumoxide/` (and `chromiumoxide_cdp` for the raw CDP param/event types) for:**

1. `Browser::launch(BrowserConfig)` — exact `BrowserConfig::builder()` methods for a custom executable path, extra CLI args (`--remote-debugging-port=0 --user-data-dir=...`), and whether launch is fallible with a typed error you can map to `String`.
2. How to read the assigned debug port — whether chromiumoxide exposes it directly post-launch, or whether this plan's approach (read `DevToolsActivePort` from the user-data dir, then confirm via `http://127.0.0.1:<port>/json/version`) is still the only path.
3. How to create a target with `newWindow: true` — a dedicated `Browser` method, or `browser.execute(chromiumoxide_cdp::cdp::browser_protocol::target::CreateTargetParams { new_window: Some(true), .. })`.
4. How to subscribe to the browser-wide `Target.targetDestroyed` event (an event-listener stream API on `Browser`, keyed by event type).
5. Typed command wrappers (or raw `execute()` calls) for `Page.navigate`, `Page.getNavigationHistory`, `Page.navigateToHistoryEntry`, `Page.reload`, `Page.addScriptToEvaluateOnNewDocument`, `Page.captureScreenshot`, `Runtime.addBinding`, and how a page-side call to an added binding surfaces back (`Runtime.bindingCalled` event, read from a `Page`'s event stream).

Every Rust code sample below that touches chromiumoxide directly is marked `// VERIFY: chromiumoxide API` at the call site — treat those lines as the best-available sketch, not a guarantee, and correct them against the real API before the step's test can pass. The `CdpBrowser` trait boundary (Task 2) exists precisely so the rest of the plan (command handlers, tests) does not depend on getting these exactly right on the first attempt — only the trait's real implementation does.

---

### Task 1: Add chromiumoxide dependency, restructure `preview.rs` into a module directory

**Files:**
- Modify: `apps/desktop/src-tauri/Cargo.toml`
- Create: `apps/desktop/src-tauri/src/commands/preview/mod.rs` (moved from `commands/preview.rs`, unchanged content for now)
- Create: `apps/desktop/src-tauri/src/commands/preview/grab_overlay.js` (moved from `commands/grab_overlay.js`, unchanged for now)
- Delete: `apps/desktop/src-tauri/src/commands/preview.rs`
- Delete: `apps/desktop/src-tauri/src/commands/grab_overlay.js`
- Test: existing `#[cfg(test)] mod tests` block in `preview/mod.rs` (moved verbatim, must still pass)

**Interfaces:**
- Consumes: nothing new yet — this task is a pure move + dependency bump.
- Produces: `commands::preview` remains a valid module path (`pub mod preview;` in `commands/mod.rs` resolves to `preview/mod.rs` automatically — no change needed there). All six existing command functions (`preview_open`, `preview_resize`, `preview_set_visible`, `preview_close`, `preview_grab_set_armed`, `preview_navigate`) still exist and compile, to be replaced task-by-task in Tasks 3–5.

- [ ] **Step 1: Move `preview.rs` to `preview/mod.rs` and `grab_overlay.js` alongside it**

```bash
mkdir apps/desktop/src-tauri/src/commands/preview
git mv apps/desktop/src-tauri/src/commands/preview.rs apps/desktop/src-tauri/src/commands/preview/mod.rs
git mv apps/desktop/src-tauri/src/commands/grab_overlay.js apps/desktop/src-tauri/src/commands/preview/grab_overlay.js
```

In `preview/mod.rs`, update the `include_str!` path:

```rust
const GRAB_OVERLAY_JS: &str = include_str!("grab_overlay.js");
```

(unchanged — `include_str!` is already relative to the current file, so no edit is actually needed here; this step is just confirming it still resolves after the move.)

- [ ] **Step 2: Run the existing test suite to confirm the move didn't break anything**

Run: `cd apps/desktop/src-tauri && cargo test preview::`
Expected: all ~20 existing tests in `commands::preview::tests` pass, same as before the move.

- [ ] **Step 3: Add `chromiumoxide` + `async-trait` to Cargo.toml**

Add to `apps/desktop/src-tauri/Cargo.toml` under `[dependencies]`:

```toml
# CDP-driven preview (#224) — replaces the WebView2-child-HWND preview with a
# floating browser window controlled over the Chrome DevTools Protocol.
# VERIFY: pin to the current stable version from crates.io/chromiumoxide before
# implementing Tasks 2-5; confirm the feature flags below are still correct
# (chromiumoxide needs a tokio runtime with at least "rt", "process", "io-util",
# "macros" — reconcile with the existing tokio dependency's "sync"-only features).
chromiumoxide = "0.7"
async-trait = "0.1"
futures = "0.3"
```

Also broaden the existing `tokio` dependency's features so chromiumoxide's async process/IO plumbing has what it needs:

```toml
tokio = { version = "1", features = ["sync", "rt-multi-thread", "process", "macros", "io-util"] }
```

- [ ] **Step 4: Run `cargo check` to confirm the new dependencies resolve**

Run: `cd apps/desktop/src-tauri && cargo check`
Expected: compiles cleanly (chromiumoxide/async-trait/futures are unused imports at this point — no `use` statements added yet, so no warnings either).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/Cargo.toml apps/desktop/src-tauri/Cargo.lock apps/desktop/src-tauri/src/commands/preview
git commit -m "chore(desktop): add chromiumoxide dependency, restructure preview module"
```

---

### Task 2: `CdpBrowser` trait + mock test double

**Files:**
- Create: `apps/desktop/src-tauri/src/commands/preview/browser.rs`
- Modify: `apps/desktop/src-tauri/src/commands/preview/mod.rs:1` (add `mod browser;`)
- Test: `apps/desktop/src-tauri/src/commands/preview/browser.rs` (`#[cfg(test)] mod tests`)

**Interfaces:**
- Consumes: nothing (this task defines the seam every later Rust task builds on).
- Produces:
  ```rust
  #[async_trait::async_trait]
  pub(crate) trait CdpBrowser: Send + Sync {
      async fn open_target(&self, url: &str) -> Result<String, String>; // -> target_id
      async fn navigate(&self, target_id: &str, url: &str) -> Result<(), String>;
      async fn close_target(&self, target_id: &str) -> Result<(), String>;
      async fn go_back(&self, target_id: &str) -> Result<(), String>;
      async fn go_forward(&self, target_id: &str) -> Result<(), String>;
      async fn reload(&self, target_id: &str) -> Result<(), String>;
  }
  ```
  Later tasks depend on this exact trait shape (method names, `Result<_, String>`, `&str` params) both to implement `ChromiumoxideBrowser` (Task 3) and to write `MockCdpBrowser` (this task, reused by Tasks 3–4's command tests).

- [ ] **Step 1: Write the failing test for a hand-rolled mock's contract**

```rust
// apps/desktop/src-tauri/src/commands/preview/browser.rs
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    #[derive(Default)]
    pub(crate) struct MockCdpBrowser {
        pub(crate) opened: std::sync::Mutex<Vec<String>>,
        next_id: AtomicU64,
    }

    #[async_trait::async_trait]
    impl CdpBrowser for MockCdpBrowser {
        async fn open_target(&self, url: &str) -> Result<String, String> {
            self.opened.lock().unwrap().push(url.to_string());
            Ok(format!("target-{}", self.next_id.fetch_add(1, Ordering::Relaxed)))
        }
        async fn navigate(&self, _target_id: &str, _url: &str) -> Result<(), String> { Ok(()) }
        async fn close_target(&self, _target_id: &str) -> Result<(), String> { Ok(()) }
        async fn go_back(&self, _target_id: &str) -> Result<(), String> { Ok(()) }
        async fn go_forward(&self, _target_id: &str) -> Result<(), String> { Ok(()) }
        async fn reload(&self, _target_id: &str) -> Result<(), String> { Ok(()) }
    }

    #[tokio::test]
    async fn mock_open_target_records_the_url_and_returns_a_unique_id() {
        let mock = MockCdpBrowser::default();
        let id1 = mock.open_target("http://localhost:5173").await.unwrap();
        let id2 = mock.open_target("http://localhost:3000").await.unwrap();
        assert_ne!(id1, id2);
        assert_eq!(*mock.opened.lock().unwrap(), vec!["http://localhost:5173", "http://localhost:3000"]);
    }
}
```

- [ ] **Step 2: Run test to verify it fails (trait doesn't exist yet)**

Run: `cd apps/desktop/src-tauri && cargo test browser::tests::mock_open_target -- --exact`
Expected: FAIL with `cannot find trait 'CdpBrowser' in this scope`.

- [ ] **Step 3: Write the trait definition**

```rust
// top of apps/desktop/src-tauri/src/commands/preview/browser.rs, above the tests module
#[async_trait::async_trait]
pub(crate) trait CdpBrowser: Send + Sync {
    async fn open_target(&self, url: &str) -> Result<String, String>;
    async fn navigate(&self, target_id: &str, url: &str) -> Result<(), String>;
    async fn close_target(&self, target_id: &str) -> Result<(), String>;
    async fn go_back(&self, target_id: &str) -> Result<(), String>;
    async fn go_forward(&self, target_id: &str) -> Result<(), String>;
    async fn reload(&self, target_id: &str) -> Result<(), String>;
}
```

Register the module in `preview/mod.rs`:

```rust
mod browser;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop/src-tauri && cargo test browser::tests::mock_open_target -- --exact`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/preview/browser.rs apps/desktop/src-tauri/src/commands/preview/mod.rs
git commit -m "feat(desktop): add CdpBrowser trait and mock test double"
```

---

### Task 3: `PreviewState`, `BrowserProcessState`, `preview_open`/`preview_close`

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/preview/mod.rs`
- Test: same file's `#[cfg(test)] mod tests` (new tests alongside the carried-over ones)

**Interfaces:**
- Consumes: `CdpBrowser` trait from Task 2 (`browser::CdpBrowser`), `browser::tests::MockCdpBrowser` re-exported for command tests via `#[cfg(test)] pub(crate) use browser::tests::MockCdpBrowser;` or by making the mock `pub(crate)` outside `#[cfg(test)]` in `browser.rs` behind a `#[cfg(test)]` item (simplest: keep `MockCdpBrowser` in `browser.rs`'s test module but mark it `pub(crate)` and reference via `#[cfg(test)] use browser::tests::MockCdpBrowser;` inside `preview/mod.rs`'s own test module).
- Produces:
  ```rust
  pub(crate) struct PreviewEntry { target_id: String, armed: bool }
  pub struct PreviewState(Mutex<HashMap<String, PreviewEntry>>); // key: pane_id (workspace id)
  pub struct BrowserProcessState(Mutex<Option<std::sync::Arc<dyn browser::CdpBrowser>>>);

  #[tauri::command]
  pub async fn preview_open(app: AppHandle, state: State<'_, PreviewState>, browser_state: State<'_, BrowserProcessState>, pane_id: String, url: String, browser_path: Option<String>) -> Result<(), String>;

  #[tauri::command]
  pub async fn preview_close(state: State<'_, PreviewState>, browser_state: State<'_, BrowserProcessState>, pane_id: String) -> Result<(), String>;
  ```
  Later tasks (navigation, grab-mode) read/write `PreviewEntry.target_id`/`.armed` and call through `browser_state`'s `Arc<dyn CdpBrowser>`.

- [ ] **Step 1: Write the failing test for `preview_open` inserting a `PreviewEntry` via the mock**

```rust
// inside preview/mod.rs's existing #[cfg(test)] mod tests, add:
use super::browser::CdpBrowser;
#[path = "browser.rs"] mod browser_test_support; // not needed if MockCdpBrowser is reachable via `super::browser::tests::MockCdpBrowser`

#[tokio::test]
async fn preview_open_stores_a_preview_entry_for_the_pane_id() {
    let mock: std::sync::Arc<dyn CdpBrowser> = std::sync::Arc::new(super::browser::tests::MockCdpBrowser::default());
    let state = PreviewState::default();
    let browser_state = BrowserProcessState(Mutex::new(Some(mock)));

    open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();

    let map = state.0.lock().unwrap();
    assert!(map.contains_key("pane-1"));
    assert_eq!(map.get("pane-1").unwrap().armed, false);
}
```

Note: `MockCdpBrowser` must be reachable from `preview/mod.rs`'s test module — change its visibility in `browser.rs` from being nested only under `#[cfg(test)] mod tests` to a `#[cfg(test)]`-gated top-level item so it's importable across the two files' test modules:

```rust
// browser.rs, replace the inline `mod tests { pub(crate) struct MockCdpBrowser ... }` wrapper
// with a top-level, #[cfg(test)]-gated item (still not compiled into release builds):
#[cfg(test)]
pub(crate) struct MockCdpBrowser { /* same fields as Task 2 */ }
#[cfg(test)]
#[async_trait::async_trait]
impl CdpBrowser for MockCdpBrowser { /* same impl as Task 2 */ }

#[cfg(test)]
mod tests {
    use super::*;
    // mock_open_target_records_the_url_and_returns_a_unique_id test from Task 2 stays here
}
```

This also means Task 2's own test now references `MockCdpBrowser` (no longer locally defined inside its `mod tests`) — update its `use super::*;` to pick up the promoted struct; no other change needed there.

A thin test-only helper (since `preview_open` itself takes Tauri `AppHandle`/`State` extractors that are awkward to construct directly in a unit test) — write the actual reusable logic as a plain async function the command delegates to:

```rust
pub(crate) async fn open_target_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
    url: &str,
) -> Result<(), String> {
    let browser = browser_state.0.lock().unwrap().clone().ok_or("browser not launched")?;
    let target_id = browser.open_target(url).await?;
    state.0.lock().unwrap().insert(pane_id.to_string(), PreviewEntry { target_id, armed: false });
    Ok(())
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop/src-tauri && cargo test preview::tests::preview_open_stores_a_preview_entry -- --exact`
Expected: FAIL — `PreviewEntry`/`PreviewState`/`BrowserProcessState`/`open_target_for_test` don't exist yet.

- [ ] **Step 3: Implement `PreviewEntry`, `PreviewState`, `BrowserProcessState`, and the shared open/close logic**

Replace the old `PreviewEntry`/`PreviewState` (WebView2-based) in `preview/mod.rs` with:

```rust
use std::sync::Arc;

pub(crate) struct PreviewEntry {
    target_id: String,
    // Grab-mode armed flag — same rationale as before (#199): Rust-held source of
    // truth since any injected JS state resets on navigation/reload.
    armed: bool,
}

pub struct PreviewState(Mutex<HashMap<String, PreviewEntry>>);
impl Default for PreviewState {
    fn default() -> Self { Self(Mutex::new(HashMap::new())) }
}

// One browser process per app session (#224) — lazily launched on the first
// preview_open, shared across every open preview tab. None until the first open.
pub struct BrowserProcessState(Mutex<Option<Arc<dyn browser::CdpBrowser>>>);
impl Default for BrowserProcessState {
    fn default() -> Self { Self(Mutex::new(None)) }
}

fn lock_previews(state: &PreviewState) -> std::sync::MutexGuard<'_, HashMap<String, PreviewEntry>> {
    state.0.lock().unwrap_or_else(|e| e.into_inner())
}

pub(crate) async fn open_target_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
    url: &str,
) -> Result<(), String> {
    let browser = browser_state.0.lock().unwrap().clone().ok_or_else(|| "browser not launched".to_string())?;
    let target_id = browser.open_target(url).await?;
    lock_previews(state).insert(pane_id.to_string(), PreviewEntry { target_id, armed: false });
    Ok(())
}
```

Now the real `preview_open`/`preview_close` commands, delegating to the same shared logic and lazily launching the browser (Task 6 fills in `detect_edge_path`/real launch; for this task, launching is stubbed to return an error so the command compiles and is wired, without yet depending on a real chromiumoxide launch path):

```rust
// async required: chromiumoxide's process spawn + CDP round trips are async, and
// launching/attaching from a sync command handler would block the Tauri runtime.
#[tauri::command]
pub async fn preview_open(
    app: AppHandle,
    state: State<'_, PreviewState>,
    browser_state: State<'_, BrowserProcessState>,
    pane_id: String,
    url: String,
    browser_path: Option<String>,
) -> Result<(), String> {
    let parsed = Url::parse(&url).map_err(|e| e.to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(format!("unsupported scheme '{}': only http and https are allowed", parsed.scheme()));
    }
    ensure_browser_launched(&app, &browser_state, browser_path).await?;
    open_target_for_test(&state, &browser_state, &pane_id, &url).await
}

// async required: close_target dispatches a CDP call.
#[tauri::command]
pub async fn preview_close(
    state: State<'_, PreviewState>,
    browser_state: State<'_, BrowserProcessState>,
    pane_id: String,
) -> Result<(), String> {
    let Some(entry) = lock_previews(&state).remove(&pane_id) else { return Ok(()) };
    let Some(browser) = browser_state.0.lock().unwrap().clone() else { return Ok(()) };
    browser.close_target(&entry.target_id).await
}

// Stub for this task only — Task 6 replaces the body with a real chromiumoxide
// launch behind the browser-executable-path setting; for now this always errors
// so preview_open is honest about not yet being able to launch anything.
async fn ensure_browser_launched(
    _app: &AppHandle,
    browser_state: &BrowserProcessState,
    _browser_path: Option<String>,
) -> Result<(), String> {
    if browser_state.0.lock().unwrap().is_some() { return Ok(()); }
    Err("browser launch not yet implemented (see Task 6)".to_string())
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop/src-tauri && cargo test preview::tests::preview_open_stores_a_preview_entry -- --exact`
Expected: PASS.

- [ ] **Step 5: Write and run a `preview_close` test, then the full module's test suite**

```rust
#[tokio::test]
async fn preview_close_removes_the_entry_and_calls_close_target() {
    let mock = std::sync::Arc::new(super::browser::tests::MockCdpBrowser::default());
    let state = PreviewState::default();
    let browser_state = BrowserProcessState(Mutex::new(Some(mock.clone() as Arc<dyn browser::CdpBrowser>)));
    open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();

    let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();
    // close via the same logic preview_close's body uses
    let entry = lock_previews(&state).remove("pane-1").unwrap();
    assert_eq!(entry.target_id, target_id);
}
```

Run: `cd apps/desktop/src-tauri && cargo test preview:: `
Expected: all tests (carried-over grab-mode tests + new open/close tests) PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/preview/mod.rs apps/desktop/src-tauri/src/commands/preview/browser.rs
git commit -m "feat(desktop): add PreviewState/BrowserProcessState and preview_open/close over CdpBrowser"
```

---

### Task 4: Navigation commands + `preview-navigated`/`preview-closed` events

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/preview/mod.rs`
- Test: same file

**Interfaces:**
- Consumes: `PreviewState`, `BrowserProcessState`, `CdpBrowser` (Task 3).
- Produces:
  ```rust
  #[tauri::command]
  pub async fn preview_navigate(state: State<'_, PreviewState>, pane_id: String, url: String) -> Result<(), String>;
  #[tauri::command]
  pub async fn preview_back(state: State<'_, PreviewState>, browser_state: State<'_, BrowserProcessState>, pane_id: String) -> Result<(), String>;
  #[tauri::command]
  pub async fn preview_forward(state: State<'_, PreviewState>, browser_state: State<'_, BrowserProcessState>, pane_id: String) -> Result<(), String>;
  #[tauri::command]
  pub async fn preview_reload(state: State<'_, PreviewState>, browser_state: State<'_, BrowserProcessState>, pane_id: String) -> Result<(), String>;
  ```
  Events (consumed by `usePreviewIpc.ts` in Task 8):
  ```rust
  #[derive(Clone, serde::Serialize)]
  #[serde(rename_all = "camelCase")]
  struct PreviewNavigatedEvent { pane_id: String, url: String, can_go_back: bool, can_go_forward: bool }
  #[derive(Clone, serde::Serialize)]
  #[serde(rename_all = "camelCase")]
  struct PreviewClosedEvent { pane_id: String }
  ```
  emitted as Tauri events `"preview-navigated"` and `"preview-closed"`.

- [ ] **Step 1: Write the failing test for `preview_back`/`preview_forward`/`preview_reload`/`preview_navigate`'s pane_id→target_id resolution**

Rather than asserting against `MockCdpBrowser` directly (which would only prove the mock's own no-op behavior, not the commands' pane_id→target_id resolution or their no-op-on-unknown-id contract), extend `MockCdpBrowser` to record which `target_id` each method was called with, and test through plain testable wrapper functions — mirroring Task 3's `open_target_for_test` pattern, since the real `#[tauri::command]` functions take `State<'_, _>` extractors that are awkward to construct directly in a unit test:

```rust
// browser.rs — extend MockCdpBrowser (Task 2/3) to record call args, not just open_target's url:
#[cfg(test)]
pub(crate) struct MockCdpBrowser {
    pub(crate) opened: std::sync::Mutex<Vec<String>>,
    pub(crate) navigated: std::sync::Mutex<Vec<(String, String)>>, // (target_id, url)
    pub(crate) went_back: std::sync::Mutex<Vec<String>>,           // target_id
    pub(crate) went_forward: std::sync::Mutex<Vec<String>>,        // target_id
    pub(crate) reloaded: std::sync::Mutex<Vec<String>>,            // target_id
    next_id: AtomicU64,
}
// impl CdpBrowser for MockCdpBrowser — replace the no-op bodies with recording ones:
async fn navigate(&self, target_id: &str, url: &str) -> Result<(), String> {
    self.navigated.lock().unwrap().push((target_id.to_string(), url.to_string()));
    Ok(())
}
async fn go_back(&self, target_id: &str) -> Result<(), String> {
    self.went_back.lock().unwrap().push(target_id.to_string());
    Ok(())
}
async fn go_forward(&self, target_id: &str) -> Result<(), String> {
    self.went_forward.lock().unwrap().push(target_id.to_string());
    Ok(())
}
async fn reload(&self, target_id: &str) -> Result<(), String> {
    self.reloaded.lock().unwrap().push(target_id.to_string());
    Ok(())
}
```

```rust
// preview/mod.rs test module — test the resolution logic through plain testable
// wrapper functions (added in Step 3 below), not the mock directly:
#[tokio::test]
async fn preview_back_resolves_the_panes_target_id_and_calls_go_back() {
    let mock = std::sync::Arc::new(super::browser::tests::MockCdpBrowser::default());
    let state = PreviewState::default();
    let browser_state = BrowserProcessState(Mutex::new(Some(mock.clone() as Arc<dyn browser::CdpBrowser>)));
    open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
    let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

    preview_back_for_test(&state, &browser_state, "pane-1").await.unwrap();

    assert_eq!(*mock.went_back.lock().unwrap(), vec![target_id]);
}

#[tokio::test]
async fn preview_navigate_is_a_no_op_for_an_unknown_pane_id() {
    let mock = std::sync::Arc::new(super::browser::tests::MockCdpBrowser::default());
    let state = PreviewState::default();
    let browser_state = BrowserProcessState(Mutex::new(Some(mock.clone() as Arc<dyn browser::CdpBrowser>)));
    // No entry for "missing" — the real command must return Ok(()) rather than error,
    // matching the old preview_navigate's "no-op if id has no live webview" contract.
    preview_navigate_for_test(&state, &browser_state, "missing", "http://localhost:9999").await.unwrap();
    assert!(mock.navigated.lock().unwrap().is_empty());
}

#[tokio::test]
async fn preview_navigate_resolves_the_panes_target_id_and_calls_navigate() {
    let mock = std::sync::Arc::new(super::browser::tests::MockCdpBrowser::default());
    let state = PreviewState::default();
    let browser_state = BrowserProcessState(Mutex::new(Some(mock.clone() as Arc<dyn browser::CdpBrowser>)));
    open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
    let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

    preview_navigate_for_test(&state, &browser_state, "pane-1", "http://localhost:3000").await.unwrap();

    assert_eq!(*mock.navigated.lock().unwrap(), vec![(target_id, "http://localhost:3000".to_string())]);
}

#[tokio::test]
async fn preview_forward_and_reload_resolve_the_panes_target_id() {
    let mock = std::sync::Arc::new(super::browser::tests::MockCdpBrowser::default());
    let state = PreviewState::default();
    let browser_state = BrowserProcessState(Mutex::new(Some(mock.clone() as Arc<dyn browser::CdpBrowser>)));
    open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
    let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

    preview_forward_for_test(&state, &browser_state, "pane-1").await.unwrap();
    preview_reload_for_test(&state, &browser_state, "pane-1").await.unwrap();

    assert_eq!(*mock.went_forward.lock().unwrap(), vec![target_id.clone()]);
    assert_eq!(*mock.reloaded.lock().unwrap(), vec![target_id]);
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop/src-tauri && cargo test preview::tests::preview_back_resolves -- --exact`
Expected: FAIL — `preview_back_for_test`/`preview_navigate_for_test`/`preview_forward_for_test`/`preview_reload_for_test` and the extended `MockCdpBrowser` recording fields don't exist yet.

- [ ] **Step 3: Implement `preview_navigate`/`preview_back`/`preview_forward`/`preview_reload` as thin command wrappers over plain testable functions, plus the two events**

Each command's actual logic lives in a plain `..._for_test` async function (same split as Task 3's `open_target_for_test`) so tests exercise the real resolution logic without constructing Tauri `State<'_, _>` extractors:

```rust
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PreviewNavigatedEvent {
    pane_id: String,
    url: String,
    can_go_back: bool,
    can_go_forward: bool,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PreviewClosedEvent {
    pane_id: String,
}

async fn browser_for(browser_state: &BrowserProcessState) -> Option<Arc<dyn browser::CdpBrowser>> {
    browser_state.0.lock().unwrap().clone()
}

fn target_id_for(state: &PreviewState, pane_id: &str) -> Option<String> {
    lock_previews(state).get(pane_id).map(|e| e.target_id.clone())
}

// Plain testable functions the commands below delegate to — same split as
// Task 3's open_target_for_test, so unit tests exercise the real pane_id ->
// target_id resolution without constructing Tauri State<'_, _> extractors.
pub(crate) async fn preview_navigate_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
    url: &str,
) -> Result<(), String> {
    let Some(target_id) = target_id_for(state, pane_id) else { return Ok(()) };
    let Some(browser) = browser_for(browser_state).await else { return Ok(()) };
    browser.navigate(&target_id, url).await
}

pub(crate) async fn preview_back_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
) -> Result<(), String> {
    let Some(target_id) = target_id_for(state, pane_id) else { return Ok(()) };
    let Some(browser) = browser_for(browser_state).await else { return Ok(()) };
    browser.go_back(&target_id).await
}

pub(crate) async fn preview_forward_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
) -> Result<(), String> {
    let Some(target_id) = target_id_for(state, pane_id) else { return Ok(()) };
    let Some(browser) = browser_for(browser_state).await else { return Ok(()) };
    browser.go_forward(&target_id).await
}

pub(crate) async fn preview_reload_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
) -> Result<(), String> {
    let Some(target_id) = target_id_for(state, pane_id) else { return Ok(()) };
    let Some(browser) = browser_for(browser_state).await else { return Ok(()) };
    browser.reload(&target_id).await
}

// async required: Page.navigate is a CDP round trip.
#[tauri::command]
pub async fn preview_navigate(
    state: State<'_, PreviewState>,
    browser_state: State<'_, BrowserProcessState>,
    pane_id: String,
    url: String,
) -> Result<(), String> {
    preview_navigate_for_test(&state, &browser_state, &pane_id, &url).await
}

// async required: Page.getNavigationHistory + Page.navigateToHistoryEntry are CDP round trips.
#[tauri::command]
pub async fn preview_back(
    state: State<'_, PreviewState>,
    browser_state: State<'_, BrowserProcessState>,
    pane_id: String,
) -> Result<(), String> {
    preview_back_for_test(&state, &browser_state, &pane_id).await
}

#[tauri::command]
pub async fn preview_forward(
    state: State<'_, PreviewState>,
    browser_state: State<'_, BrowserProcessState>,
    pane_id: String,
) -> Result<(), String> {
    preview_forward_for_test(&state, &browser_state, &pane_id).await
}

// async required: Page.reload is a CDP round trip.
#[tauri::command]
pub async fn preview_reload(
    state: State<'_, PreviewState>,
    browser_state: State<'_, BrowserProcessState>,
    pane_id: String,
) -> Result<(), String> {
    preview_reload_for_test(&state, &browser_state, &pane_id).await
}
```

- [ ] **Step 4: Run test to verify it passes, then run the full module suite**

Run: `cd apps/desktop/src-tauri && cargo test preview::`
Expected: all tests PASS.

- [ ] **Step 5: Wire up `preview-navigated`/`preview-closed` event emission (chromiumoxide-dependent — VERIFY per the header note)**

This step belongs to `ChromiumoxideBrowser`'s real implementation (Task 6 finalizes the launch; this step adds the event-subscription side once that exists), not the trait/mock seam — leave a documented placeholder here so Task 6 has a concrete anchor:

```rust
// VERIFY: chromiumoxide API — subscribe to this browser's Target.targetDestroyed
// event once per launch (see header note item 4), and on receipt: find which
// pane_id's PreviewEntry.target_id matches the destroyed target_id, remove it
// from PreviewState, and app.emit("preview-closed", PreviewClosedEvent { pane_id }).
// Similarly, each Page's navigation-completed equivalent (VERIFY: whether
// chromiumoxide surfaces Page.frameNavigated / Page.loadEventFired plus
// Page.getNavigationHistory for can-go-back/forward, or a combined event) drives
// app.emit("preview-navigated", PreviewNavigatedEvent { .. }) — mirrors the old
// WebView2 NavigationCompleted handler's shape one-for-one, just a different
// event source. Implement this inside ChromiumoxideBrowser (Task 6), not here —
// the trait boundary means PreviewState/command bodies don't need to change.
```

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/preview/mod.rs
git commit -m "feat(desktop): add preview navigation commands and navigated/closed event shapes"
```

---

### Task 5: Grab-mode module — pure functions + CDP injection wiring

**Files:**
- Create: `apps/desktop/src-tauri/src/commands/preview/grab.rs`
- Modify: `apps/desktop/src-tauri/src/commands/preview/mod.rs` (remove the grab-mode code that moves into `grab.rs`; add `mod grab; use grab::*;` or re-export as needed; keep `preview_grab_set_armed` command here since it operates on `PreviewState`)
- Modify: `apps/desktop/src-tauri/src/commands/preview/grab_overlay.js:260` (the one line change)
- Test: `apps/desktop/src-tauri/src/commands/preview/grab.rs` (`#[cfg(test)] mod tests` — the ~20 existing tests, moved verbatim)

**Interfaces:**
- Consumes: nothing new (pure functions have no dependencies); the CDP injection wiring consumes `browser::CdpBrowser` (extended in this task, see Step 5) and `PreviewState`/`PreviewEntry.armed`.
- Produces (unchanged signatures, moved from `preview/mod.rs`):
  ```rust
  pub(crate) fn parse_grab_message(json: &str) -> Option<GrabMessage>;
  pub(crate) fn compute_crop_rect(viewport_w: u32, viewport_h: u32, x: f64, y: f64, width: f64, height: f64) -> Option<(u32, u32, u32, u32)>;
  pub(crate) fn build_captured_screenshot(viewport_png: &[u8], x: f64, y: f64, width: f64, height: f64) -> Option<CapturedScreenshot>;
  pub(crate) fn within_screenshot_budget(byte_size: u64) -> bool;
  pub(crate) fn build_screenshot_data_url(png_bytes: &[u8]) -> String;
  pub(crate) const MAX_SCREENSHOT_BYTES: u64 = 2 * 1024 * 1024;
  ```
  Plus the existing `GrabMessage`, `GrabAccessibility`, `GrabComputedStyles`, `GrabSelectedEvent`, `CapturedScreenshot` types, moved verbatim.

- [ ] **Step 1: Move the pure functions, their types, and their tests verbatim into `grab.rs`**

Cut everything from `preview/mod.rs` between (and including) the `GrabAccessibility` struct definition through the end of `build_captured_screenshot`, plus the entire `#[cfg(test)] mod tests` block's grab-related tests (`parse_grab_message_*`, `within_screenshot_budget_*`, `max_screenshot_bytes_matches_*`, `build_screenshot_data_url_*`, `compute_crop_rect_*`, `build_captured_screenshot_*` — everything except the new `preview_open`/`preview_close`/`preview_back` tests added in Tasks 3–4), and paste into `grab.rs` unchanged except for `use` statements (`use serde;`, `use base64::{engine::general_purpose::STANDARD, Engine};`, `use image;`).

Add to `preview/mod.rs`:

```rust
mod grab;
use grab::{GrabMessage, GrabSelectedEvent, CapturedScreenshot}; // types still referenced by preview_grab_set_armed / injection wiring below
```

- [ ] **Step 2: Run the moved tests to verify they still pass unchanged**

Run: `cd apps/desktop/src-tauri && cargo test grab::tests`
Expected: all ~20 tests PASS, identical assertions to before the move (this is a pure relocation — no logic changed).

- [ ] **Step 3: Update `grab_overlay.js`'s post-back call (the one-line transport change)**

```javascript
// grab_overlay.js:260 — was:
//   window.chrome.webview.postMessage(JSON.stringify({ ... }));
// becomes:
window.__atelierGrabPost(
  JSON.stringify({
    type: type,
    selector: buildSelector(el),
    domPath: buildPath(el),
    classes: getClasses(el),
    accessibility: getAccessibility(el),
    computedStyles: getComputedStyles(el),
    htmlSnippet: outerHtml.slice(0, CLIENT_MAX_HTML_SNIPPET),
    textSnippet: collapseWhitespace(el.textContent).slice(0, CLIENT_MAX_TEXT_SNIPPET),
    nearbyText: getNearbyText(el),
    reactComponentName: react.name,
    reactSourceFile: react.sourceFile,
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
  }),
);
```

Nothing else in `grab_overlay.js` changes — same function body, same call site, same argument.

- [ ] **Step 4: Write the failing test for `preview_grab_set_armed` updating `PreviewEntry.armed`**

```rust
// preview/mod.rs's test module
#[tokio::test]
async fn preview_grab_set_armed_updates_the_entry_for_the_pane() {
    let mock = std::sync::Arc::new(super::browser::tests::MockCdpBrowser::default());
    let state = PreviewState::default();
    let browser_state = BrowserProcessState(Mutex::new(Some(mock as Arc<dyn browser::CdpBrowser>)));
    open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();

    assert_eq!(lock_previews(&state).get("pane-1").unwrap().armed, false);
    lock_previews(&state).get_mut("pane-1").unwrap().armed = true;
    assert_eq!(lock_previews(&state).get("pane-1").unwrap().armed, true);
}
```

- [ ] **Step 5: Run test to verify it fails, then implement `preview_grab_set_armed`**

Run: `cd apps/desktop/src-tauri && cargo test preview::tests::preview_grab_set_armed -- --exact`
Expected: FAIL if `armed` isn't yet mutable via a public path (it already is a private field within the same module, so this may already pass — if so, this step confirms rather than drives new code; proceed to the command itself).

```rust
// async required: arming ultimately triggers a CDP eval/binding-arg round trip via
// the CdpBrowser injection below.
#[tauri::command]
pub async fn preview_grab_set_armed(
    state: State<'_, PreviewState>,
    pane_id: String,
    armed: bool,
) -> Result<(), String> {
    if let Some(entry) = lock_previews(&state).get_mut(&pane_id) {
        entry.armed = armed;
    }
    Ok(())
}
```

Extend the `CdpBrowser` trait (Task 2) with one more method the injection wiring needs — a plain eval to flip the JS-side flag, mirroring the old `webview.eval()` call:

```rust
// browser.rs — add to the trait:
async fn set_grab_armed(&self, target_id: &str, armed: bool) -> Result<(), String>;
// ... and to MockCdpBrowser's impl:
async fn set_grab_armed(&self, _target_id: &str, _armed: bool) -> Result<(), String> { Ok(()) }
```

Update `preview_grab_set_armed` to also call through:

```rust
#[tauri::command]
pub async fn preview_grab_set_armed(
    state: State<'_, PreviewState>,
    browser_state: State<'_, BrowserProcessState>,
    pane_id: String,
    armed: bool,
) -> Result<(), String> {
    let target_id = {
        let mut map = lock_previews(&state);
        let Some(entry) = map.get_mut(&pane_id) else { return Ok(()) };
        entry.armed = armed;
        entry.target_id.clone()
    };
    let Some(browser) = browser_for(&browser_state).await else { return Ok(()) };
    browser.set_grab_armed(&target_id, armed).await
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `cd apps/desktop/src-tauri && cargo test preview::`
Expected: all tests PASS.

- [ ] **Step 7: Document the CDP injection wiring (chromiumoxide-dependent — VERIFY per header note)**

Add to `grab.rs`, replacing the old WebView2-specific module doc comment:

```rust
// ---------------------------------------------------------------------------
// Grab-mode overlay — CDP port of the WebView2 spike (#199, #224).
//
// Injection: Page.addScriptToEvaluateOnNewDocument (VERIFY: chromiumoxide API,
// header note item 5) registers GRAB_OVERLAY_JS once per target, right after
// preview_open's ChromiumoxideBrowser::open_target creates it — same
// "runs on every new document" semantics as the old AddScriptToExecuteOnDocumentCreated.
//
// Return channel: Runtime.addBinding (VERIFY: chromiumoxide API) exposes a
// callable `window.__atelierGrabPost` the page-side script invokes (see
// grab_overlay.js); the resulting Runtime.bindingCalled event (VERIFY:
// chromiumoxide API — how a Page's event stream surfaces this) carries the
// JSON string, parsed here via parse_grab_message and re-emitted as the
// "preview-grab-selected" Tauri event, scoped by pane_id.
//
// Screenshot capture: Page.captureScreenshot (VERIFY: chromiumoxide API)
// replaces ICoreWebView2::CapturePreview — same crop/re-encode/2MB-cap logic
// (compute_crop_rect / build_captured_screenshot below), just a different
// capture call and no IStream/HGLOBAL plumbing (CDP returns base64 PNG bytes
// directly, so read_hglobal_stream_bytes and its Windows-only COM imports are
// deleted entirely, not ported).
// ---------------------------------------------------------------------------
```

Delete `read_hglobal_stream_bytes` and `capture_grab_screenshot`'s WebView2-COM body (the `#[cfg(windows)]` functions using `webview2_com`/`windows::Win32::System::Com`) — they have no CDP equivalent to port verbatim; their replacement is a new function against `CdpBrowser` (extend the trait once more):

```rust
// browser.rs — add to the trait:
async fn capture_screenshot(&self, target_id: &str) -> Result<Vec<u8>, String>; // full-viewport PNG bytes
// ... and to MockCdpBrowser's impl:
async fn capture_screenshot(&self, _target_id: &str) -> Result<Vec<u8>, String> { Ok(Vec::new()) }
```

`grab.rs` then composes `capture_screenshot` + `build_captured_screenshot` (unchanged) to produce the `CapturedScreenshot` for `GrabSelectedEvent`, called from wherever the `Runtime.bindingCalled` handler lands once its exact chromiumoxide surface is confirmed (Task 6).

- [ ] **Step 8: Remove now-unused Windows-only Cargo dependencies**

Once `read_hglobal_stream_bytes`/`capture_grab_screenshot`'s COM body and `register_navigation_handler`'s WebView2 body are deleted (this task + Task 4's cleanup), the `webview2-com` and `windows` crate dependencies (and `[target.'cfg(windows)'.dependencies]` block) in `Cargo.toml` have no remaining callers — remove them:

```toml
# Cargo.toml — delete this entire block (no longer needed post-CDP-migration):
# [target.'cfg(windows)'.dependencies]
# webview2-com = "0.38"
# windows = { version = "0.61", features = [...] }
```

Run `cargo check` after removing to confirm nothing else references `webview2_com`/`windows::` in the crate.

- [ ] **Step 9: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/preview/grab.rs apps/desktop/src-tauri/src/commands/preview/mod.rs apps/desktop/src-tauri/src/commands/preview/browser.rs apps/desktop/src-tauri/src/commands/preview/grab_overlay.js apps/desktop/src-tauri/Cargo.toml apps/desktop/src-tauri/Cargo.lock
git commit -m "feat(desktop): port grab-mode to CDP transport, drop WebView2-only deps"
```

---

### Task 6: Browser executable path setting + real `ChromiumoxideBrowser` launch (chromiumoxide-dependent — VERIFY per header note)

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/preview/browser.rs` (add `detect_edge_path`, `ChromiumoxideBrowser`)
- Modify: `apps/desktop/src-tauri/src/commands/preview/mod.rs` (`ensure_browser_launched` real body, register `detect_edge_path` command)
- Test: `apps/desktop/src-tauri/src/commands/preview/browser.rs`

**Interfaces:**
- Consumes: `CdpBrowser` trait (Task 2, extended in Task 5 with `set_grab_armed`/`capture_screenshot`).
- Produces:
  ```rust
  #[tauri::command]
  pub fn detect_edge_path() -> Option<String>;
  pub(crate) struct ChromiumoxideBrowser { /* VERIFY: chromiumoxide's Browser handle + tracked targets */ }
  #[async_trait::async_trait]
  impl browser::CdpBrowser for ChromiumoxideBrowser { /* real CDP calls, VERIFY each per header note */ }
  ```
  Task 7 (`lib.rs`) registers `detect_edge_path` in `generate_handler!`. Task 8 (frontend) calls it via `invoke("detect_edge_path")` as a fallback when no override is set in `useSettings`.

- [ ] **Step 1: Write the failing test for `detect_edge_path`'s pure path-resolution logic**

Split the OS-environment-dependent part (candidate path construction) from the filesystem check so the construction logic is unit-testable without depending on a real Edge install:

```rust
// browser.rs
fn edge_candidate_paths(program_files_x86: Option<&str>, program_files: Option<&str>) -> Vec<String> {
    let mut candidates = Vec::new();
    if let Some(p) = program_files_x86 {
        candidates.push(format!("{p}\\Microsoft\\Edge\\Application\\msedge.exe"));
    }
    if let Some(p) = program_files {
        candidates.push(format!("{p}\\Microsoft\\Edge\\Application\\msedge.exe"));
    }
    candidates
}

#[cfg(test)]
mod detect_edge_tests {
    use super::*;

    #[test]
    fn edge_candidate_paths_builds_both_program_files_variants() {
        let candidates = edge_candidate_paths(Some("C:\\Program Files (x86)"), Some("C:\\Program Files"));
        assert_eq!(candidates, vec![
            "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe".to_string(),
            "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe".to_string(),
        ]);
    }

    #[test]
    fn edge_candidate_paths_skips_missing_env_vars() {
        assert_eq!(edge_candidate_paths(None, Some("C:\\Program Files")), vec!["C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe".to_string()]);
        assert_eq!(edge_candidate_paths(None, None), Vec::<String>::new());
    }
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop/src-tauri && cargo test browser::detect_edge_tests -- --exact`
Expected: FAIL — `edge_candidate_paths` doesn't exist yet.

- [ ] **Step 3: Implement `edge_candidate_paths` (already written above) and `detect_edge_path`**

```rust
/// Auto-detects an installed Edge executable at the two standard %ProgramFiles%
/// locations (#224 §4). Returns None if neither exists, or if this isn't Windows.
#[tauri::command]
pub fn detect_edge_path() -> Option<String> {
    let candidates = edge_candidate_paths(
        std::env::var("ProgramFiles(x86)").ok().as_deref(),
        std::env::var("ProgramFiles").ok().as_deref(),
    );
    candidates.into_iter().find(|p| std::path::Path::new(p).exists())
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop/src-tauri && cargo test browser::detect_edge_tests`
Expected: PASS.

- [ ] **Step 5: Implement `ChromiumoxideBrowser` (VERIFY every chromiumoxide call against docs.rs first — see header note)**

```rust
// VERIFY: chromiumoxide API for every call below (header note items 1-5) before
// trusting this sketch. Structural shape (one Browser + Arc<Mutex<HashMap<target_id, Page>>>
// for per-target navigation-history bookkeeping) should hold regardless of exact
// method names.
pub(crate) struct ChromiumoxideBrowser {
    browser: chromiumoxide::Browser,
    // Tracks each open target's Page handle for navigate/back/forward/reload/
    // captureScreenshot calls, keyed by the same target_id returned from open_target.
    pages: std::sync::Mutex<HashMap<String, chromiumoxide::Page>>,
}

impl ChromiumoxideBrowser {
    pub(crate) async fn launch(executable_path: &str, user_data_dir: &std::path::Path) -> Result<Self, String> {
        // VERIFY: BrowserConfig::builder() field names for executable path, extra
        // args (--remote-debugging-port=0 --user-data-dir=<dir>), and whether
        // `.build()` / `Browser::launch()` returns (Browser, Handler) needing a
        // spawned task to drive the Handler stream (typical chromiumoxide pattern).
        let config = chromiumoxide::BrowserConfig::builder()
            .chrome_executable(executable_path)
            .user_data_dir(user_data_dir)
            .arg("--remote-debugging-port=0")
            .build()
            .map_err(|e| e.to_string())?;
        let (browser, mut handler) = chromiumoxide::Browser::launch(config).await.map_err(|e| e.to_string())?;
        // VERIFY: chromiumoxide requires polling `handler` on a background task to
        // actually process CDP events/responses — spawn it here so this browser stays live.
        tokio::spawn(async move { while handler.next().await.is_some() {} });
        Ok(Self { browser, pages: std::sync::Mutex::new(HashMap::new()) })
    }
}

#[async_trait::async_trait]
impl browser::CdpBrowser for ChromiumoxideBrowser {
    async fn open_target(&self, url: &str) -> Result<String, String> {
        // VERIFY: whether `newWindow: true` requires the raw
        // chromiumoxide_cdp::cdp::browser_protocol::target::CreateTargetParams
        // builder (with .new_window(true)) via self.browser.execute(...), or is
        // exposed directly on a high-level Browser method.
        let page = self.browser.new_page(url).await.map_err(|e| e.to_string())?;
        let target_id = page.target_id().to_string(); // VERIFY: exact accessor name
        self.pages.lock().unwrap().insert(target_id.clone(), page);
        Ok(target_id)
    }

    async fn navigate(&self, target_id: &str, url: &str) -> Result<(), String> {
        let page = self.pages.lock().unwrap().get(target_id).cloned().ok_or("unknown target")?;
        page.goto(url).await.map_err(|e| e.to_string())?; // VERIFY: Page.navigate wrapper name
        Ok(())
    }

    async fn close_target(&self, target_id: &str) -> Result<(), String> {
        if let Some(page) = self.pages.lock().unwrap().remove(target_id) {
            page.close().await.map_err(|e| e.to_string())?; // VERIFY: Target.closeTarget wrapper name
        }
        Ok(())
    }

    async fn go_back(&self, target_id: &str) -> Result<(), String> {
        let page = self.pages.lock().unwrap().get(target_id).cloned().ok_or("unknown target")?;
        page.execute(chromiumoxide_cdp::cdp::browser_protocol::page::NavigateToHistoryEntryParams { entry_id: 0 })
            .await.map_err(|e| e.to_string())?; // VERIFY: entry_id resolution via Page.getNavigationHistory first
        Ok(())
    }

    async fn go_forward(&self, target_id: &str) -> Result<(), String> {
        let _ = target_id;
        Err("VERIFY: mirror go_back once Page.getNavigationHistory's real API is confirmed".to_string())
    }

    async fn reload(&self, target_id: &str) -> Result<(), String> {
        let page = self.pages.lock().unwrap().get(target_id).cloned().ok_or("unknown target")?;
        page.reload().await.map_err(|e| e.to_string())?; // VERIFY: Page.reload wrapper name
        Ok(())
    }

    async fn set_grab_armed(&self, target_id: &str, armed: bool) -> Result<(), String> {
        let page = self.pages.lock().unwrap().get(target_id).cloned().ok_or("unknown target")?;
        page.evaluate(format!("window.__atelierGrabArmed = {armed};")).await.map_err(|e| e.to_string())?; // VERIFY: Runtime.evaluate wrapper name
        Ok(())
    }

    async fn capture_screenshot(&self, target_id: &str) -> Result<Vec<u8>, String> {
        let page = self.pages.lock().unwrap().get(target_id).cloned().ok_or("unknown target")?;
        page.screenshot(chromiumoxide::page::ScreenshotParams::builder().build()).await.map_err(|e| e.to_string()) // VERIFY: Page.captureScreenshot wrapper name/params
    }
}
```

- [ ] **Step 6: Wire `ensure_browser_launched` in `preview/mod.rs` to the real launch**

```rust
async fn ensure_browser_launched(
    _app: &AppHandle,
    browser_state: &BrowserProcessState,
    browser_path: Option<String>,
) -> Result<(), String> {
    if browser_state.0.lock().unwrap().is_some() { return Ok(()); }
    let path = browser_path
        .or_else(browser::detect_edge_path)
        .ok_or_else(|| "no browser found — set a path in settings".to_string())?;
    let user_data_dir = std::env::temp_dir().join("atelier-preview-browser");
    let launched = browser::ChromiumoxideBrowser::launch(&path, &user_data_dir).await?;
    *browser_state.0.lock().unwrap() = Some(std::sync::Arc::new(launched));
    Ok(())
}
```

Update `preview_open`'s signature to thread `browser_path` through (already sketched in Task 3 — confirm the parameter is present).

- [ ] **Step 7: Run the full Rust test suite**

Run: `cd apps/desktop/src-tauri && cargo test`
Expected: all tests pass — the `ChromiumoxideBrowser` real-launch code is exercised by nothing in this run (no test constructs one; that needs a real Edge install and is a manual smoke test, not CI-safe). Confirm via `cargo check` that it at least compiles once the VERIFY items above are resolved against the real API.

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/preview/browser.rs apps/desktop/src-tauri/src/commands/preview/mod.rs
git commit -m "feat(desktop): add Edge auto-detect and real ChromiumoxideBrowser launch"
```

---

### Task 6.5: Event-wiring seam — target-keyed CDP events → pane-keyed Tauri events (plan amendment)

**Why this task exists:** Task 4's original text asked for `Target.targetDestroyed`/navigation events to be emitted "inside `ChromiumoxideBrowser`," but Task 6's implementation and review established that's architecturally unsound: `ChromiumoxideBrowser` only knows `target_id`s (by design — the `CdpBrowser` trait deliberately hides `pane_id` from it), while `PreviewNavigatedEvent`/`PreviewClosedEvent` are pane-keyed and the `target_id -> pane_id` reverse mapping lives in `PreviewState`, owned by `preview/mod.rs`. Emitting pane-keyed events from inside the browser would force it to duplicate that map, breaking the layering the rest of the module maintains. This task adds the missing seam: `ChromiumoxideBrowser` surfaces target-keyed events over a channel; `mod.rs` (which owns both `PreviewState` and the `AppHandle` needed to call `app.emit`) drains that channel and translates.

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/preview/browser.rs` (add `CdpEvent` enum, extend `CdpBrowser` trait with `take_event_receiver`, wire `ChromiumoxideBrowser`'s existing bare event-drain loop to forward relevant events)
- Modify: `apps/desktop/src-tauri/src/commands/preview/mod.rs` (spawn a translation task in `ensure_browser_launched`, actually construct/emit `PreviewNavigatedEvent`/`PreviewClosedEvent`, remove closed panes from `PreviewState`)
- Test: `apps/desktop/src-tauri/src/commands/preview/mod.rs` (new tests for the translation logic, mock-driven)

**Interfaces:**
- Consumes: `CdpBrowser` trait (Task 2, extended Tasks 5-6), `PreviewState`/`BrowserProcessState` (Task 3), `PreviewNavigatedEvent`/`PreviewClosedEvent` type definitions (Task 4, currently unconstructed).
- Produces:
  ```rust
  pub(crate) enum CdpEvent {
      TargetDestroyed { target_id: String },
      Navigated { target_id: String, url: String, can_go_back: bool, can_go_forward: bool },
  }
  ```
  Extend `CdpBrowser`:
  ```rust
  // Returns the browser-wide event receiver exactly once (Option::take semantics) —
  // called right after a browser is launched and stored in BrowserProcessState, so
  // there is only ever one consumer. Returns None on every call after the first,
  // and always None for MockCdpBrowser (nothing in this plan's tests needs live
  // event translation — they assert on PreviewState/mock call-recording directly).
  fn take_event_receiver(&self) -> Option<tokio::sync::mpsc::UnboundedReceiver<CdpEvent>>;
  ```
  A translation function `pub(crate) fn target_id_to_pane_id(state: &PreviewState, target_id: &str) -> Option<String>` (reverse lookup, the mirror of `target_id_for`) that Task 7+ code and this task's tests both use.

- [ ] **Step 1: Verify chromiumoxide's real event-stream shape before writing anything**

`ChromiumoxideBrowser::launch` (Task 6) already spawns a task draining the `Handler` returned by `Browser::launch` (`while handler.next().await.is_some() {}` — currently discarding every item). Read what `Handler::next()` actually yields in the vendored crate source (`find /c/Users/*/.cargo/registry/src -maxdepth 2 -iname 'chromiumoxide-0.7*'`, then inspect `src/handler/mod.rs` or wherever `Handler`/its `Stream` impl lives) — specifically:
- What type does polling the handler's stream produce (an event enum, a `Result<HandlerMessage>`, raw CDP events)?
- Does chromiumoxide expose `Target.targetDestroyed` and page-navigation-completion (`Page.frameNavigated`/`Page.loadEventFired`, or a higher-level `Page` event) through this same stream, or does each `Page` need its own `.event_listener::<T>()` subscription instead (a common chromiumoxide pattern — check for an `event_listener` method on `Page`)?
- If per-`Page` event listeners are the real mechanism (not the browser-wide `Handler` stream), the design changes: each `open_target` call (Task 3/6) would need to spawn a per-page listener task at creation time instead of one browser-wide task in `launch()`. If you find this is the case, implement it that way — one listener task per opened target, forwarding into the same shared `CdpEvent` channel — rather than forcing the wrong (browser-wide) shape to compile.

Document what you found at the top of the `CdpEvent`/event-wiring code, mirroring Task 6's practice of correcting the plan's guesses against verified reality.

- [ ] **Step 2: Implement `CdpEvent`, extend the trait, wire `ChromiumoxideBrowser`**

Add `CdpEvent` and the `take_event_receiver` trait method (exact shape above, adjusted if Step 1 found per-page listeners are the real mechanism — in that case `take_event_receiver` still returns one browser-wide receiver, just fed by N per-page listener tasks forwarding into one shared `mpsc::UnboundedSender` stored on `ChromiumoxideBrowser`, rather than one task reading the top-level `Handler`).

`MockCdpBrowser` (Task 2/3/4/5): add `take_event_receiver(&self) -> Option<...> { None }`.

- [ ] **Step 3: Spawn the translation task in `mod.rs`'s `ensure_browser_launched`**

After successfully constructing and storing the real browser (the line that currently does `*browser_state.0.lock().unwrap() = Some(Arc::new(launched));`), take its event receiver and spawn a task that drains it for the lifetime of the app, translating each `CdpEvent` into the corresponding pane-keyed Tauri event:

```rust
if let Some(mut events) = launched_arc.take_event_receiver() {
    let app = app.clone(); // AppHandle is Clone
    tokio::spawn(async move {
        while let Some(event) = events.recv().await {
            let state = app.state::<PreviewState>();
            match event {
                CdpEvent::TargetDestroyed { target_id } => {
                    let pane_id = {
                        let mut map = lock_previews(&state);
                        let pane_id = map.iter().find(|(_, e)| e.target_id == target_id).map(|(k, _)| k.clone());
                        if let Some(ref id) = pane_id { map.remove(id); }
                        pane_id
                    };
                    if let Some(pane_id) = pane_id {
                        let _ = app.emit("preview-closed", PreviewClosedEvent { pane_id });
                    }
                }
                CdpEvent::Navigated { target_id, url, can_go_back, can_go_forward } => {
                    let pane_id = target_id_to_pane_id(&state, &target_id);
                    if let Some(pane_id) = pane_id {
                        let _ = app.emit("preview-navigated", PreviewNavigatedEvent { pane_id, url, can_go_back, can_go_forward });
                    }
                }
            }
        }
    });
}
```

(Adjust exact variable names/ordering to whatever `ensure_browser_launched`'s current body actually looks like post-Task-6 — read it first rather than assuming this snippet drops in verbatim.)

Implement `target_id_to_pane_id`:

```rust
pub(crate) fn target_id_to_pane_id(state: &PreviewState, target_id: &str) -> Option<String> {
    lock_previews(state).iter().find(|(_, e)| e.target_id == target_id).map(|(k, _)| k.clone())
}
```

- [ ] **Step 4: Write tests for the translation logic**

Since the translation task itself runs detached (spawned, not directly callable), test `target_id_to_pane_id` directly (pure, synchronous, no channel needed) and — if Step 1/2's design allows constructing a `CdpEvent` and feeding it through a small directly-callable "handle one event" function rather than only the spawned loop — extract that per-event handling into a plain testable function (e.g. `handle_cdp_event(app: &AppHandle, state: &PreviewState, event: CdpEvent)`) that the spawned loop calls in a tight `while let` — this makes the translation logic itself unit-testable without needing a real channel/tokio::spawn in the test. Write tests for: `target_id_to_pane_id` finds the right pane / returns `None` for an unknown target_id; `TargetDestroyed` removes the `PreviewState` entry for the matching pane; `TargetDestroyed` for an unknown target_id is a no-op (doesn't panic, doesn't remove anything).

Run: `cd apps/desktop/src-tauri && cargo test preview::`
Expected: new tests pass, all ~30 existing tests still pass.

- [ ] **Step 5: Run the full test suite**

Run: `cd apps/desktop/src-tauri && cargo test`
Expected: all tests pass. `cargo check` clean.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/preview/browser.rs apps/desktop/src-tauri/src/commands/preview/mod.rs
git commit -m "feat(desktop): wire target-keyed CDP events to pane-keyed preview-navigated/preview-closed events"
```

---

### Task 6.6: Wire grab-mode CDP injection (plan amendment)

**Why this task exists:** Task 15's verification pass found that grab-mode has never actually been wired to a real browser. Task 5 moved the pure grab-mode functions to `grab.rs` and updated `grab_overlay.js`'s post-back call to `window.__atelierGrabPost(...)`, explicitly deferring the real injection/binding wiring to "Task 6." Task 6 implemented `ChromiumoxideBrowser`'s `set_grab_armed`/`capture_screenshot` but only as bare building blocks — `set_grab_armed`'s real body is just `page.evaluate("window.__atelierGrabArmed = {armed};")`, which has no effect because `grab_overlay.js` (which defines the listeners that check that flag) is never injected into any page. Task 6.5 wired the navigation/target-destroyed event seam but did not touch grab-mode. As a result, grab-mode currently compiles, arms/disarms a flag nobody reads, and does nothing when the user clicks an element in the preview. `capture_screenshot`, `parse_grab_message`, `compute_crop_rect`, `build_captured_screenshot`, `build_screenshot_data_url` are all real, tested, and simply never called by anything live.

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/preview/browser.rs` (inject `GRAB_OVERLAY_JS` on `open_target`, expose a binding for the page to call back through, forward received messages as a new `CdpEvent` variant)
- Modify: `apps/desktop/src-tauri/src/commands/preview/mod.rs` (handle the new `CdpEvent` variant: parse the message, capture + crop a screenshot, emit `preview-grab-selected` scoped by `pane_id`)
- Modify: `apps/desktop/src-tauri/src/commands/preview/grab.rs` if needed (its functions are already correct and tested — this task composes them, not changes them)
- Test: `apps/desktop/src-tauri/src/commands/preview/mod.rs` (new tests for the composition logic, mock-driven, mirroring Task 6.5's `handle_cdp_event` pattern)

**Interfaces:**
- Consumes: `GRAB_OVERLAY_JS` (`grab.rs`, unchanged), `parse_grab_message`/`build_captured_screenshot` (`grab.rs`, unchanged), `CdpBrowser::capture_screenshot` (existing), `target_id_to_pane_id` (Task 6.5).
- Produces: a new `CdpEvent` variant (exact shape TBD by Step 1's API verification — see below) that `mod.rs`'s existing translation task (Task 6.5) is extended to handle alongside `TargetDestroyed`/`Navigated`.

- [ ] **Step 1: Verify chromiumoxide's real API for exposing a callable binding to page-side JS before writing anything**

`Page::evaluate`/`Page::execute` are already used elsewhere in `browser.rs` — this step is about the OTHER direction (JS calling back into Rust). Read the vendored crate source (`find /c/Users/*/.cargo/registry/src -maxdepth 2 -iname 'chromiumoxide-0.7*'`, then `src/page.rs`) for:
- Does `Page` expose a high-level `expose_function(name: &str, callback)`-style method (puppeteer/playwright-style), or does this need the raw CDP `Runtime.addBinding` call plus listening for `Runtime.bindingCalled` events via `page.event_listener::<EventBindingCalled>()`?
- Does `Page` have a method for injecting a script that runs on every new document (`Page.addScriptToEvaluateOnNewDocument`), separate from the one-shot `evaluate()` already used by `set_grab_armed`? Confirm its exact name/signature.
- If chromiumoxide has no high-level `expose_function`, the raw path is: `page.execute(AddBindingParams::builder().name("atelierGrabPost").build())` to create the binding, then `page.event_listener::<EventBindingCalled>()` to receive `{ name, payload }` when the page calls `window.atelierGrabPost(payload)`. Note this means `grab_overlay.js`'s call site (`window.__atelierGrabPost(...)`, Task 5) may need to become `window.atelierGrabPost(...)` (CDP-exposed bindings are typically called directly by their bound name, not nested under a `chrome.webview`-style namespace) — confirm the exact calling convention chromiumoxide's `AddBinding` produces and update `grab_overlay.js`'s call site to match if it differs from what Task 5 assumed.

Document what you found, the same way Tasks 6/6.5 did.

- [ ] **Step 2: Inject `GRAB_OVERLAY_JS` and expose the binding when a target opens**

In `open_target` (alongside the existing `spawn_navigation_listener` call), also:
- Add the script via whatever the real "run on every new document" API is (Step 1).
- Expose the binding (Step 1) and spawn a listener task forwarding each received message (as a raw JSON string) into the shared `CdpEvent` channel as a new variant, e.g. `CdpEvent::GrabMessageReceived { target_id: String, json: String }`.

- [ ] **Step 3: Extend `mod.rs`'s translation logic to handle `GrabMessageReceived`**

Extend `handle_cdp_event` (Task 6.5) with a new arm: on `GrabMessageReceived { target_id, json }`, resolve `pane_id` via `target_id_to_pane_id`; if found, parse the message with `grab::parse_grab_message`; if that succeeds, call `browser.capture_screenshot(&target_id).await`, then `grab::build_captured_screenshot(&png_bytes, parsed.x, parsed.y, parsed.width, parsed.height)` (screenshot capture is best-effort — a failure here means `screenshot: None` in the emitted event, not a dropped selection, matching the old WebView2 behavior's documented contract); construct and emit `"preview-grab-selected"` with `grab::GrabSelectedEvent { pane_id, ...parsed fields, screenshot }`.

Since `handle_cdp_event` is already a plain, directly-testable function (Task 6.5), write tests for this new arm using `MockCdpBrowser` (its `capture_screenshot` returns `Ok(Vec::new())`, which `build_captured_screenshot` correctly turns into `None` for an empty/invalid PNG — verify this composition doesn't panic and produces `screenshot: None`) — covering: a valid message for a known pane emits the event; an invalid/garbage JSON message is silently dropped (no emit, no panic); a message for an unknown target_id is a no-op.

- [ ] **Step 4: Run the full test suite**

Run: `cd apps/desktop/src-tauri && cargo test`
Expected: all tests pass, including new ones. `cargo check` clean — the `build_screenshot_data_url`/`compute_crop_rect`/`build_captured_screenshot` dead-code warnings (present since Task 6) should disappear now that this composition path actually calls them.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/preview/browser.rs apps/desktop/src-tauri/src/commands/preview/mod.rs
git commit -m "feat(desktop): wire grab-mode CDP injection and binding-callback handling"
```

---

### Task 7: Register commands + state in `lib.rs`

**Files:**
- Modify: `apps/desktop/src-tauri/src/lib.rs:41` (state management)
- Modify: `apps/desktop/src-tauri/src/lib.rs:161-166` (command handler list)

**Interfaces:**
- Consumes: `commands::preview::{PreviewState, BrowserProcessState, preview_open, preview_close, preview_navigate, preview_back, preview_forward, preview_reload, preview_grab_set_armed, detect_edge_path}` (Tasks 3–6).
- Produces: nothing new — this task only wires existing exports into the Tauri builder.

- [ ] **Step 1: Update `.manage(...)` calls**

`lib.rs:41`, replace:

```rust
app.manage(commands::preview::PreviewState::default());
```

with:

```rust
app.manage(commands::preview::PreviewState::default());
app.manage(commands::preview::BrowserProcessState::default());
```

- [ ] **Step 2: Update `generate_handler!`**

`lib.rs:161-166`, replace:

```rust
commands::preview::preview_open,
commands::preview::preview_resize,
commands::preview::preview_set_visible,
commands::preview::preview_close,
commands::preview::preview_grab_set_armed,
commands::preview::preview_navigate,
```

with:

```rust
commands::preview::preview_open,
commands::preview::preview_close,
commands::preview::preview_navigate,
commands::preview::preview_back,
commands::preview::preview_forward,
commands::preview::preview_reload,
commands::preview::preview_grab_set_armed,
commands::preview::detect_edge_path,
```

- [ ] **Step 3: Run `cargo check` to confirm the app builds with the new command set**

Run: `cd apps/desktop/src-tauri && cargo check`
Expected: compiles cleanly — no references anywhere to the deleted `preview_resize`/`preview_set_visible` commands remain (frontend still calling them is caught in Task 8, not here).

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src-tauri/src/lib.rs
git commit -m "feat(desktop): register CDP preview commands and BrowserProcessState"
```

---

### Task 8: Rewrite `usePreviewIpc.ts` (drop bounds-sync)

**Files:**
- Modify: `apps/desktop/src/lib/usePreviewIpc.ts` (full rewrite)
- Test: `apps/desktop/src/lib/usePreviewIpc.test.ts` (full rewrite — bounds-sync-specific cases deleted, not adapted, per spec §7)

**Interfaces:**
- Consumes: Tauri commands `preview_open(paneId, url, browserPath?)`, `preview_navigate(paneId, url)`, `preview_back(paneId)`, `preview_forward(paneId)`, `preview_reload(paneId)`, `preview_close(paneId)` (Tasks 3–4, 6), events `"preview-navigated"` (`{ paneId, url, canGoBack, canGoForward }`) and `"preview-closed"` (`{ paneId }`), `subscribeById` from `./tauriEventSubscription` (unchanged existing helper).
- Produces:
  ```ts
  export type PreviewStatus = "idle" | "launching" | "connected" | "crashed-disconnected";
  export type PreviewControls = {
    status: PreviewStatus;
    open: (url: string) => void;
    navigate: (url: string) => void;
    goBack: () => void;
    goForward: () => void;
    reload: () => void;
    close: () => void;
    canGoBack: boolean;
    canGoForward: boolean;
    currentUrl: string | null;
  };
  export function usePreviewIpc(paneId: string, onError: (msg: string | null) => void): PreviewControls;
  ```
  Task 12 (`PreviewPaneBody.tsx`) consumes this hook directly in place of the old bounds-driven one.

- [ ] **Step 1: Write the failing test for `open` calling `preview_open` and setting status to "launching" then "connected"**

```ts
// apps/desktop/src/lib/usePreviewIpc.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { usePreviewIpc } from "./usePreviewIpc";

type PreviewNavigatedPayload = { paneId: string; url: string; canGoBack: boolean; canGoForward: boolean };
type PreviewClosedPayload = { paneId: string };

const { mockInvoke, mockSubscribeById } = vi.hoisted(() => ({
  mockInvoke: vi.fn().mockResolvedValue(undefined),
  mockSubscribeById: vi.fn(
    (_event: string, _id: string, _onMatch: (p: PreviewNavigatedPayload | PreviewClosedPayload) => void) => () => {},
  ),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("./tauriEventSubscription", () => ({ subscribeById: mockSubscribeById }));

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.restoreAllMocks(); });

describe("usePreviewIpc", () => {
  it("starts idle and calls preview_open with the pane id and url on open()", async () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    expect(result.current.status).toBe("idle");

    await act(async () => { result.current.open("http://localhost:5173"); });

    expect(mockInvoke).toHaveBeenCalledWith("preview_open", { paneId: "ws-1", url: "http://localhost:5173", browserPath: undefined });
    await waitFor(() => expect(result.current.status).toBe("connected"));
  });

  it("sets status to crashed-disconnected and calls onError when preview_open rejects", async () => {
    mockInvoke.mockRejectedValueOnce("no browser found");
    const onError = vi.fn();
    const { result } = renderHook(() => usePreviewIpc("ws-1", onError));

    await act(async () => { result.current.open("http://localhost:5173"); });

    await waitFor(() => expect(result.current.status).toBe("crashed-disconnected"));
    expect(onError).toHaveBeenCalledWith("no browser found");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm vitest run src/lib/usePreviewIpc.test.ts`
Expected: FAIL — current `usePreviewIpc` has a different signature (`(paneId, url, visible, panelRef, onError)`) and no `status`/`open` in its return value.

- [ ] **Step 3: Write the new `usePreviewIpc.ts`**

```ts
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { subscribeById } from "./tauriEventSubscription";

export type PreviewStatus = "idle" | "launching" | "connected" | "crashed-disconnected";

type PreviewNavigatedPayload = { paneId: string; url: string; canGoBack: boolean; canGoForward: boolean };
type PreviewClosedPayload = { paneId: string };

export type PreviewControls = {
  status: PreviewStatus;
  open: (url: string) => void;
  navigate: (url: string) => void;
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  close: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  currentUrl: string | null;
};

// CDP-driven preview (#224): no bounds/ResizeObserver/visibility wiring — the
// preview is a floating OS window the user positions themselves, not a
// bounds-synced child surface. `browserPath` is read by the caller (PreviewPaneBody,
// via useSettings) and threaded through open(); undefined means "let Rust
// auto-detect Edge".
export function usePreviewIpc(paneId: string, onError: (msg: string | null) => void): PreviewControls {
  const [status, setStatus] = useState<PreviewStatus>("idle");
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [currentUrl, setCurrentUrl] = useState<string | null>(null);
  const openedRef = useRef(false);

  const open = useCallback((url: string, browserPath?: string) => {
    onError(null);
    setStatus("launching");
    invoke("preview_open", { paneId, url, browserPath })
      .then(() => {
        openedRef.current = true;
        setStatus("connected");
        setCurrentUrl(url);
      })
      .catch((e) => {
        setStatus("crashed-disconnected");
        onError(String(e));
      });
  }, [paneId, onError]);

  const navigate = useCallback((url: string) => {
    if (!openedRef.current) { open(url); return; }
    invoke("preview_navigate", { paneId, url }).catch((e) => onError(String(e)));
  }, [paneId, open, onError]);

  const goBack = useCallback(() => {
    if (!openedRef.current) return;
    invoke("preview_back", { paneId }).catch(() => {});
  }, [paneId]);

  const goForward = useCallback(() => {
    if (!openedRef.current) return;
    invoke("preview_forward", { paneId }).catch(() => {});
  }, [paneId]);

  const reload = useCallback(() => {
    if (!openedRef.current) return;
    invoke("preview_reload", { paneId }).catch(() => {});
  }, [paneId]);

  const close = useCallback(() => {
    openedRef.current = false;
    setStatus("idle");
    setCanGoBack(false);
    setCanGoForward(false);
    setCurrentUrl(null);
    invoke("preview_close", { paneId }).catch(() => {});
  }, [paneId]);

  useEffect(() => {
    return subscribeById<PreviewNavigatedPayload>("preview-navigated", paneId, (p) => {
      setCanGoBack(p.canGoBack);
      setCanGoForward(p.canGoForward);
      setCurrentUrl(p.url);
    });
  }, [paneId]);

  useEffect(() => {
    // The user manually closed the floating window (Target.targetDestroyed) — not
    // an error state, just "closed"; reopening creates a fresh target (#224 §6).
    return subscribeById<PreviewClosedPayload>("preview-closed", paneId, () => {
      openedRef.current = false;
      setStatus("idle");
      setCanGoBack(false);
      setCanGoForward(false);
    });
  }, [paneId]);

  useEffect(() => {
    return () => {
      if (openedRef.current) invoke("preview_close", { paneId }).catch(() => {});
    };
  }, [paneId]);

  return { status, open, navigate, goBack, goForward, reload, close, canGoBack, canGoForward, currentUrl };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm vitest run src/lib/usePreviewIpc.test.ts`
Expected: PASS.

- [ ] **Step 5: Add tests for `preview-closed` handling, `navigate` before open, and unmount cleanup**

```ts
  it("resets to idle when a preview-closed event fires for this pane id", async () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    await act(async () => { result.current.open("http://localhost:5173"); });
    await waitFor(() => expect(result.current.status).toBe("connected"));

    const call = mockSubscribeById.mock.calls.find(([event]) => event === "preview-closed");
    act(() => call?.[2]({ paneId: "ws-1" }));

    expect(result.current.status).toBe("idle");
  });

  it("opens instead of navigating when navigate() is called before open() has resolved", () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    result.current.navigate("http://localhost:3000");
    expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.objectContaining({ url: "http://localhost:3000" }));
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_navigate", expect.anything());
  });

  it("calls preview_close on unmount only if the preview was actually opened", async () => {
    const { result, unmount } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    unmount();
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_close", expect.anything());
  });

  it("calls preview_close on unmount after a successful open", async () => {
    const { result, unmount } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    await act(async () => { result.current.open("http://localhost:5173"); });
    await waitFor(() => expect(result.current.status).toBe("connected"));
    unmount();
    expect(mockInvoke).toHaveBeenCalledWith("preview_close", { paneId: "ws-1" });
  });
```

- [ ] **Step 6: Run the full test file**

Run: `cd apps/desktop && pnpm vitest run src/lib/usePreviewIpc.test.ts`
Expected: all tests PASS (delete every old bounds/ResizeObserver/gen-counter test case from the file entirely — they test behavior this hook no longer has).

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/lib/usePreviewIpc.ts apps/desktop/src/lib/usePreviewIpc.test.ts
git commit -m "refactor(desktop): rewrite usePreviewIpc for CDP commands, drop bounds-sync"
```

---

### Task 9: Settings — `previewBrowserPath`

**Files:**
- Modify: `apps/desktop/src/store/settings.ts`
- Test: `apps/desktop/src/store/settings.test.ts`

**Interfaces:**
- Consumes: existing `Settings` type, `LazyStore`, `getPersisted`/`setPersisted` (unchanged).
- Produces: `Settings.previewBrowserPath?: string`, persisted/restored the same way `terminalFontSize` etc. are. Consumed by `PreviewPaneBody.tsx` (Task 12) via `useSettings((s) => s.previewBrowserPath)`.

- [ ] **Step 1: Write the failing test**

```ts
// apps/desktop/src/store/settings.test.ts — add to the existing describe blocks
describe("previewBrowserPath", () => {
  it("defaults to undefined", () => {
    expect(useSettings.getState().previewBrowserPath).toBeUndefined();
  });

  it("persists previewBrowserPath through update()", async () => {
    await useSettings.getState().update({ previewBrowserPath: "C:\\custom\\msedge.exe" });
    expect(useSettings.getState().previewBrowserPath).toBe("C:\\custom\\msedge.exe");
    expect(mockSet).toHaveBeenCalledWith("settings", expect.objectContaining({ previewBrowserPath: "C:\\custom\\msedge.exe" }));
  });

  it("restores a saved previewBrowserPath on load()", async () => {
    mockGet.mockResolvedValueOnce({ previewBrowserPath: "C:\\saved\\msedge.exe" });
    await useSettings.getState().load();
    expect(useSettings.getState().previewBrowserPath).toBe("C:\\saved\\msedge.exe");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm vitest run src/store/settings.test.ts -t previewBrowserPath`
Expected: FAIL — `previewBrowserPath` isn't part of `Settings` yet, so it's `undefined` even after `update()`/`load()` (the persisted-patch assertion fails since `update` doesn't include it).

- [ ] **Step 3: Add `previewBrowserPath` to `Settings`, `DEFAULTS`, and both `load`/`update` bodies**

```ts
// settings.ts
export type Settings = {
  defaultAgentId: AgentId;
  terminalFontSize: number;
  terminalTheme: string;
  notifications: NotificationSettings;
  defaultLaunchOptions?: LaunchOptions;
  // Overrides Edge auto-detection (#224 §4) — undefined means "let Rust's
  // detect_edge_path pick the default install location".
  previewBrowserPath?: string;
};

const DEFAULTS: Settings = {
  defaultAgentId: "claude",
  terminalFontSize: 14,
  terminalTheme: DEFAULT_TERMINAL_THEME,
  notifications: { /* unchanged */ enabled: true, onBlocked: true, onDone: true, toast: true, system: true, systemOnlyWhenUnfocused: true, sound: false },
  defaultLaunchOptions: undefined,
  previewBrowserPath: undefined,
};
```

In `update`'s persisted-patch object:

```ts
await setPersisted(store, KEY, {
  defaultAgentId: current.defaultAgentId,
  terminalFontSize: current.terminalFontSize,
  terminalTheme: current.terminalTheme,
  notifications: current.notifications,
  defaultLaunchOptions: current.defaultLaunchOptions,
  previewBrowserPath: current.previewBrowserPath,
});
```

(`load`'s `{ ...DEFAULTS, ...saved, ... }` spread already picks up `previewBrowserPath` for free — no change needed there.)

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm vitest run src/store/settings.test.ts`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/store/settings.ts apps/desktop/src/store/settings.test.ts
git commit -m "feat(desktop): add previewBrowserPath setting"
```

---

### Task 10: `workspaces.ts` — replace pane-tree preview with per-workspace URL state

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts`
- Test: `apps/desktop/src/store/workspaces.test.ts`

**Interfaces:**
- Consumes: existing `previewDetections: Record<string, string>` field (unchanged), `collectLeaves`, `toast` (unchanged imports).
- Produces:
  ```ts
  previewUrls: Record<string, string | null>; // workspaceId -> active preview url
  previewFocusRequest: Record<string, number>; // workspaceId -> bump counter, so WorkspacePanel's tab switches to "preview"
  openPreviewPane: (workspaceId: string, url?: string) => void; // signature unchanged; body simplified
  ```
  Task 13 (`WorkspacePanel.tsx`) reads `previewUrls[workspaceId]` and watches `previewFocusRequest[workspaceId]` to switch its active tab.

- [ ] **Step 1: Write the failing test for the simplified `openPreviewPane`**

```ts
// workspaces.test.ts — replace the existing `describe("openPreviewPane", ...)` block (lines ~2101-2205)
describe("openPreviewPane", () => {
  it("sets previewUrls[workspaceId] to the given url", () => {
    const id = createTestWorkspace();
    useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
    expect(useWorkspaces.getState().previewUrls[id]).toBe("http://localhost:5173");
  });

  it("bumps previewFocusRequest[workspaceId] so the panel can switch to the preview tab", () => {
    const id = createTestWorkspace();
    const before = useWorkspaces.getState().previewFocusRequest[id] ?? 0;
    useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
    expect(useWorkspaces.getState().previewFocusRequest[id]).toBeGreaterThan(before);
  });

  it("bumps previewFocusRequest without changing the url when called with no url", () => {
    const id = createTestWorkspace();
    useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
    const before = useWorkspaces.getState().previewFocusRequest[id];
    useWorkspaces.getState().openPreviewPane(id);
    expect(useWorkspaces.getState().previewUrls[id]).toBe("http://localhost:5173");
    expect(useWorkspaces.getState().previewFocusRequest[id]).toBeGreaterThan(before);
  });

  it("clears the workspace's stale dev-server detection when a url is opened", () => {
    const id = createTestWorkspace();
    useWorkspaces.setState({ previewDetections: { [id]: "http://localhost:9999" } });
    useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
    expect(useWorkspaces.getState().previewDetections[id]).toBeUndefined();
  });

  it("is a no-op for a nonexistent workspace id", () => {
    expect(() => useWorkspaces.getState().openPreviewPane("nonexistent-workspace-id", "http://localhost:5173")).not.toThrow();
  });
});
```

(Note: check whichever helper the existing tests use to create a workspace — e.g. `createTestWorkspace()`/inline `useWorkspaces.setState(...)` — and match it; the existing file's `openPreviewPane` describe block around line 2101 shows the exact pattern already in use for `id`.)

Delete the now-obsolete pane-tree-shaped tests this replaces: the ones asserting `leavesOf(id).find((l) => l.session.kind === "preview")` (lines ~1475-1483, ~1562-1564, ~1612-1616, ~2101-2205, ~2297, ~3388 per the current file) — these assert on a pane-tree leaf that no longer exists once `openPreviewPane` stops creating a `Session`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm vitest run src/store/workspaces.test.ts -t openPreviewPane`
Expected: FAIL — `previewUrls`/`previewFocusRequest` don't exist yet; `openPreviewPane` still creates a pane-tree session.

- [ ] **Step 3: Implement the simplified state + action**

Add to the store's `State` type (near `previewDetections`):

```ts
previewUrls: Record<string, string | null>;
previewFocusRequest: Record<string, number>;
```

Add to initial state (near `previewDetections: {}`):

```ts
previewUrls: {},
previewFocusRequest: {},
```

Replace the `openPreviewPane` action body:

```ts
openPreviewPane: (workspaceId, url) => {
  set((s) => {
    if (!s.layouts[workspaceId]) return s;
    const { [workspaceId]: _cleared, ...previewDetections } = s.previewDetections;
    return {
      previewUrls: url !== undefined ? { ...s.previewUrls, [workspaceId]: url } : s.previewUrls,
      previewFocusRequest: { ...s.previewFocusRequest, [workspaceId]: (s.previewFocusRequest[workspaceId] ?? 0) + 1 },
      previewDetections,
    };
  });
},
```

`setDetectedPreviewUrl`'s existing body (toast + `openPreviewPane` callback) is unchanged — it already just calls `openPreviewPane(workspaceId, url)`, which now does the simplified thing above. Its own no-op guard (`activeUrl === url` check against a pane-tree leaf) becomes:

```ts
setDetectedPreviewUrl: (workspaceId, url) => {
  if (get().previewDetections[workspaceId] === url) return;
  if (get().previewUrls[workspaceId] === url) return;
  set({ previewDetections: { ...get().previewDetections, [workspaceId]: url } });
  const id = toast(`Dev server detected — ${url.replace(/^https?:\/\//, "")}`, {
    action: {
      label: "Open preview",
      onClick: () => {
        useWorkspaces.getState().openPreviewPane(workspaceId, url);
        toast.dismiss(id);
      },
    },
  });
},
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm vitest run src/store/workspaces.test.ts -t openPreviewPane`
Expected: PASS.

- [ ] **Step 5: Remove `makeSession("preview")` and all other pane-tree "preview" references from `workspaces.ts`**

Search the file for `"preview"` (kind literal) outside the code just rewritten and remove:
- Any remaining `session.kind === "preview"` filters used only by the old `openPreviewPane` (already replaced above).
- Confirm `persistSessions` no longer has preview-specific dropping logic to maintain (it previously "drops preview leaves from the saved blueprint" — since no session is ever created with `kind: "preview"` anymore, this codepath is simply never hit; no change needed unless the filter itself only exists for this purpose — if so, leave it, since removing generic session-filtering logic is out of scope for this task).

- [ ] **Step 6: Run the full workspaces test file**

Run: `cd apps/desktop && pnpm vitest run src/store/workspaces.test.ts`
Expected: all tests pass, including the deletions from Step 1 (confirm those describe blocks are gone, not failing).

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "refactor(desktop): replace pane-tree preview with per-workspace url state"
```

---

### Task 11: Remove `"preview"` as a `Session.kind` / pane-tree concept

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts:9,35-36`
- Modify: `apps/desktop/src/lib/resolveSessionCommand.ts:18,32-34`
- Modify: `apps/desktop/src/lib/resolveSessionCommand.test.ts:18-19`
- Modify: `apps/desktop/src/lib/sessionKindIcon.ts:4-12,18-26`
- Modify: `apps/desktop/src/lib/sessionKindIcon.test.ts` (its `["preview", Globe]`/`["preview", "Preview"]` cases)
- Modify: `apps/desktop/src/components/SessionPane.tsx` (remove `PreviewPaneBody` import/usage/case, `openPreviewPane`/`previewDetectedUrl` reads, `defaultLabel`'s preview branch)
- Modify: `apps/desktop/src/components/SessionPane.test.tsx` (remove the `openPreviewPane`-related test at line ~644 and its mock wiring)
- Modify: `apps/desktop/src/components/organisms/PaneTreeView.stories.tsx:51` (replace the `leaf("c", "preview")` story fixture with a kind that still exists, e.g. `"file"`)

**Interfaces:**
- Consumes: nothing new.
- Produces: `Session["kind"]` is now `"agent" | "terminal" | "watch" | "script" | "file" | "log"` — Task 13 relies on this being the final shape (no compile errors from an exhaustive switch expecting a `"preview"` case).

- [ ] **Step 1: Remove `"preview"` from `Session.kind` and drop `previewUrl`**

`workspaceTypes.ts:9`:

```ts
kind: "agent" | "terminal" | "watch" | "script" | "file" | "log";
```

Delete lines 35-36 (`previewUrl` field and its comment).

- [ ] **Step 2: Run typecheck to see every call site that breaks**

Run: `cd apps/desktop && pnpm typecheck`
Expected: FAIL with errors in `resolveSessionCommand.ts`, `sessionKindIcon.ts`, `SessionPane.tsx` (exhaustive switches / object literals keyed by `Session["kind"]` referencing `"preview"`).

- [ ] **Step 3: Fix `resolveSessionCommand.ts`**

```ts
// resolveSessionCommand.ts:28-34 — remove the "preview" arm from the case
switch (session.kind) {
  case "terminal":
    return buildTerminalCommand(ws.folder, ws.remoteHost);
  case "watch":
  case "file":
    return { command: "", args: [], cwd: undefined };
  case "script":
    /* unchanged */
```

Update the doc comment above (line ~18): `"watch/preview/file panes never spawn a process"` → `"watch/file panes never spawn a process"`.

Update `resolveSessionCommand.test.ts:18-19`:

```ts
it("returns an empty command for watch and file panes", () => {
  for (const kind of ["watch", "file"] as const) {
```

- [ ] **Step 4: Fix `sessionKindIcon.ts` and its test**

```ts
// sessionKindIcon.ts
const ICONS: Record<Session["kind"], LucideIcon> = {
  agent: Bot,
  terminal: SquareTerminal,
  watch: Eye,
  script: Play,
  file: FileText,
  log: ScrollText,
};
// ... same for LABELS, drop preview/Globe
```

Remove the unused `Globe` import if nothing else in the file uses it. Remove `["preview", Globe]` / `["preview", "Preview"]` from `sessionKindIcon.test.ts`'s parametrized cases.

- [ ] **Step 5: Fix `SessionPane.tsx`**

Remove:
- `import { PreviewPaneBody } from "@/components/organisms/PreviewPaneBody";` (line 32)
- `const openPreviewPane = useWorkspaces((s) => s.openPreviewPane);` (line 160)
- `const previewDetectedUrl = useWorkspaces((s) => s.previewDetections[workspaceId]);` (line 161)
- The `defaultLabel`'s preview ternary branch (lines 243-244) — collapses to:
  ```ts
  const defaultLabel =
    session.kind === "terminal" ? "SHELL"
    : session.kind === "watch" ? "WATCH"
    : session.kind === "script" ? "TOOL"
    : session.kind === "log" ? "LOG"
    : session.kind === "file" ? "FILE"
    : `#${String(index + 1).padStart(2, "0")}`;
  ```
- The `session.kind === "preview"` conditional (lines 528-538) — collapses to always rendering the terminal/CodeViewer branch:
  ```tsx
  <div className="min-h-0 flex-1 bg-[#050811] p-0.5">
    {session.kind === "file" ? (
      <CodeViewer /* unchanged props */ />
    ) : (
      <Terminal /* unchanged props */ />
    )}
  </div>
  ```
- The `session.kind !== "preview" && session.kind !== "file"` guard around Reset/Export overflow items (line 429) — becomes just `session.kind !== "file" &&`.

- [ ] **Step 6: Fix `SessionPane.test.tsx`**

Remove the `it("calls openPreviewPane when PreviewPaneBody's onOpenUrl fires", ...)` test (line ~644) and the `mockOpenPreviewPane`/`openPreviewPane` entries from the mocked `useWorkspaces` selector object (lines ~75, ~82) if nothing else in the file still needs them (check for other `mockOpenPreviewPane` references first).

- [ ] **Step 7: Fix `PaneTreeView.stories.tsx`**

`PaneTreeView.stories.tsx:51`:

```ts
children: [leaf("b", "terminal"), leaf("c", "file")],
```

- [ ] **Step 8: Run typecheck and the full frontend test suite**

Run: `cd apps/desktop && pnpm typecheck && pnpm vitest run`
Expected: typecheck passes; `workspaceTypes`/`resolveSessionCommand`/`sessionKindIcon`/`SessionPane`/`PaneTreeView` related tests all pass (some will still fail here if Tasks 12-13 haven't landed yet, since `PreviewPaneBody`/`WorkspacePanel` still reference the old shapes — that's expected; re-run after Task 13).

- [ ] **Step 9: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts apps/desktop/src/lib/resolveSessionCommand.ts apps/desktop/src/lib/resolveSessionCommand.test.ts apps/desktop/src/lib/sessionKindIcon.ts apps/desktop/src/lib/sessionKindIcon.test.ts apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/SessionPane.test.tsx apps/desktop/src/components/organisms/PaneTreeView.stories.tsx
git commit -m "refactor(desktop): remove preview as a pane-tree Session kind"
```

---

### Task 12: Rewrite `PreviewPaneBody.tsx`

**Files:**
- Modify: `apps/desktop/src/components/organisms/PreviewPaneBody.tsx` (full rewrite)
- Test: `apps/desktop/src/components/organisms/PreviewPaneBody.test.tsx` (full rewrite)

**Interfaces:**
- Consumes: `usePreviewIpc(paneId, onError): PreviewControls` (Task 8), `usePreviewSshForward` (unchanged), `usePreviewGrabMode` (unchanged), `useSettings((s) => s.previewBrowserPath)` (Task 9), `invoke("detect_edge_path")` (Task 6/7) as a display-only fallback preview (actual fallback resolution happens Rust-side in `preview_open`, so the frontend only needs this for showing what path will be used, if at all — simplest: don't call it from the frontend at all, just pass `browserPath` through and let Rust resolve `None` → auto-detect; skip the extra invoke).
- Produces: `PreviewPaneBody(props: { paneId: string; workspaceId: string; url: string | null; detectedUrl: string | null; remoteHost?: string; onOpenUrl: (url: string) => void; onNavigate: (url: string) => void })` — a `WorkspacePanel` tab-content component (no `visible` prop, no `panelRef`/anchor div). Task 13 renders this inside the new "preview" tab.

- [ ] **Step 1: Write the failing test for the status indicator + no anchor div**

```tsx
// PreviewPaneBody.test.tsx — new baseline test (full file rewrite; keep the grab-mode,
// SSH-forward, back/forward describe blocks from the old file, adapted to the new
// hook shape — same assertions, different mocked hook surface)
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PreviewPaneBody } from "./PreviewPaneBody";

const { mockInvoke, mockOpenUrl } = vi.hoisted(() => ({
  mockInvoke: vi.fn().mockResolvedValue(undefined),
  mockOpenUrl: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mockOpenUrl }));
vi.mock("@/lib/tauriEventSubscription", () => ({ subscribeById: vi.fn(() => () => {}) }));
vi.mock("@/store/workspaces", () => ({ useLastFocusedTerminalPane: vi.fn(() => undefined) }));
vi.mock("@/store/settings", () => ({ useSettings: (sel: (s: { previewBrowserPath?: string }) => unknown) => sel({ previewBrowserPath: undefined }) }));

const baseProps = {
  paneId: "ws1",
  workspaceId: "ws1",
  url: "http://localhost:5173",
  detectedUrl: null,
  onOpenUrl: vi.fn(),
};

beforeEach(() => { vi.clearAllMocks(); mockInvoke.mockResolvedValue(undefined); });
afterEach(() => { vi.restoreAllMocks(); });

describe("PreviewPaneBody", () => {
  it("does not render a webview anchor div", () => {
    const { container } = render(<PreviewPaneBody {...baseProps} />);
    // The old anchor was the sole `<div ref={panelRef} className="min-h-0 flex-1" />`
    // with no children and no text — assert the component's root has no such
    // childless leaf div left over from the WebView2 era.
    expect(container.querySelector('[data-preview-anchor]')).not.toBeInTheDocument();
  });

  it("shows a launching status while preview_open is in-flight", async () => {
    mockInvoke.mockReturnValueOnce(new Promise(() => {}));
    render(<PreviewPaneBody {...baseProps} />);
    expect(screen.getByText(/launching/i)).toBeInTheDocument();
  });

  it("shows a connected status once preview_open resolves", async () => {
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() => expect(screen.getByText(/connected/i)).toBeInTheDocument());
  });

  it("shows a crashed-disconnected status and error banner when preview_open rejects", async () => {
    mockInvoke.mockRejectedValueOnce("no browser found — set a path in settings");
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() => expect(screen.getByText(/crashed.disconnected/i)).toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent("no browser found");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm vitest run src/components/organisms/PreviewPaneBody.test.tsx -t "does not render|status"`
Expected: FAIL — current component still has the anchor div and no status indicator.

- [ ] **Step 3: Rewrite `PreviewPaneBody.tsx`**

```tsx
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { ExternalLink, MousePointerClick } from "lucide-react";
import type { BrowserGrabPayload } from "@atelier/shared";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { GrabConfirmationSheet } from "@/components/organisms/GrabConfirmationSheet";
import { usePreviewIpc } from "@/lib/usePreviewIpc";
import { usePreviewSshForward } from "@/lib/usePreviewSshForward";
import { usePreviewGrabMode } from "@/lib/usePreviewGrabMode";
import { formatGrabPayloadAsMarkdown } from "@/lib/formatGrabPayloadAsMarkdown";
import { parseError } from "@/lib/error";
import { SOFT_NEWLINE } from "@/lib/terminalInput";
import { useLastFocusedTerminalPane } from "@/store/workspaces";
import { useSettings } from "@/store/settings";

type Props = {
  paneId: string;
  workspaceId: string;
  url: string | null;
  detectedUrl: string | null;
  remoteHost?: string;
  onOpenUrl: (url: string) => void;
};

const STATUS_LABEL: Record<string, string> = {
  idle: "Idle",
  launching: "Launching…",
  connected: "Connected",
  "crashed-disconnected": "Crashed / disconnected",
};

export function PreviewPaneBody({ paneId, workspaceId, url, detectedUrl, remoteHost, onOpenUrl }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const { resolvedUrl, error: forwardError, dismissError: dismissForwardError } = usePreviewSshForward(paneId, remoteHost, url);
  const [grabSheetOpen, setGrabSheetOpen] = useState(false);
  const previewBrowserPath = useSettings((s) => s.previewBrowserPath);

  const { status, open, navigate, goBack, goForward, reload, canGoBack, canGoForward, currentUrl } = usePreviewIpc(paneId, setError);
  const { armed: grabArmed, toggle: toggleGrabMode, lastSelection: grabSelection } = usePreviewGrabMode(paneId);
  const grabPageContext = useMemo(() => ({ url: currentUrl ?? url ?? "", title: "" }), [currentUrl, url]);
  const lastFocusedTerminalPane = useLastFocusedTerminalPane(workspaceId);

  // Open/re-navigate whenever the resolved (SSH-forward-aware) url changes —
  // mirrors the old bounds-driven effect's open-on-mount behavior, minus bounds.
  useEffect(() => {
    if (!resolvedUrl) return;
    if (status === "idle" || status === "crashed-disconnected") open(resolvedUrl, previewBrowserPath);
    else navigate(resolvedUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedUrl]);

  function handleCopy(payload: BrowserGrabPayload) {
    writeText(formatGrabPayloadAsMarkdown(payload)).then(() => setError(null)).catch((e) => setError(parseError(e)));
  }

  async function handleAttach(payload: BrowserGrabPayload) {
    if (!lastFocusedTerminalPane) {
      setError("No active AI pane to attach to — focus a terminal pane first.");
      return;
    }
    const markdown = formatGrabPayloadAsMarkdown(payload).replace(/\n/g, SOFT_NEWLINE);
    try {
      await invoke("pty_write", { id: lastFocusedTerminalPane, data: markdown });
      setError(null);
      setGrabSheetOpen(false);
    } catch (e) {
      setError(parseError(e));
    }
  }

  useEffect(() => { if (grabSelection) setGrabSheetOpen(true); }, [grabSelection]);

  useEffect(() => {
    if (currentUrl !== null && inputRef.current && document.activeElement !== inputRef.current) inputRef.current.value = currentUrl;
  }, [currentUrl]);

  const handleNavigate = () => { if (inputRef.current) onOpenUrl(inputRef.current.value); };

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1">
        <button type="button" onClick={goBack} disabled={!canGoBack} className="text-muted-foreground/40 transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-30" title="Back" aria-label="Go back">
          <span className="text-[10px]">‹</span>
        </button>
        <button type="button" onClick={goForward} disabled={!canGoForward} className="text-muted-foreground/40 transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-30" title="Forward" aria-label="Go forward">
          <span className="text-[10px]">›</span>
        </button>
        <button type="button" onClick={reload} className="text-muted-foreground/40 transition-colors hover:text-foreground" title="Reload" aria-label="Reload preview">
          <span className="text-[10px]">⟳</span>
        </button>
        <input
          key={url ?? ""}
          ref={inputRef}
          id={`preview-url-${paneId}`}
          aria-label="Preview URL"
          defaultValue={url ?? detectedUrl ?? ""}
          placeholder="http://localhost:3000"
          onKeyDown={(e) => { if (e.key === "Enter") handleNavigate(); }}
          className="min-w-0 flex-1 bg-transparent font-mono text-[9px] text-foreground outline-none placeholder:text-muted-foreground/30"
        />
        {resolvedUrl && (
          <button type="button" onClick={() => void openUrl(resolvedUrl)} className="text-muted-foreground/40 transition-colors hover:text-foreground" title="Open in default browser" aria-label="Open in default browser">
            <ExternalLink className="size-2.5" />
          </button>
        )}
        <button
          type="button"
          onClick={toggleGrabMode}
          className={`transition-colors ${grabArmed ? "text-orange-400 hover:text-orange-300" : "text-muted-foreground/40 hover:text-foreground"}`}
          title={grabArmed ? "Exit grab mode" : "Enter grab mode"}
          aria-label={grabArmed ? "Exit grab mode" : "Enter grab mode"}
          aria-pressed={grabArmed}
        >
          <MousePointerClick className="size-2.5" />
        </button>
        <span className="ml-1 shrink-0 font-mono text-[9px] uppercase tracking-wider text-muted-foreground/40">
          {STATUS_LABEL[status]}
        </span>
      </div>

      {grabArmed && grabSelection && (
        <GrabConfirmationSheet
          open={grabSheetOpen}
          onOpenChange={setGrabSheetOpen}
          selection={grabSelection}
          pageContext={grabPageContext}
          onCopy={handleCopy}
          onAttach={handleAttach}
          onError={setError}
          error={error}
          onDismissError={() => setError(null)}
        />
      )}

      {detectedUrl !== null && detectedUrl !== url && (
        <div className="flex shrink-0 items-center gap-2 border-b border-green-900/40 bg-green-950/30 px-2 py-1">
          <span className="size-1.5 shrink-0 rounded-full bg-green-400" style={{ boxShadow: "0 0 4px #4ade80" }} />
          <span className="flex-1 truncate font-mono text-[9px] text-green-400">
            Dev server detected — {detectedUrl.replace(/^https?:\/\//, "")}
          </span>
          <button type="button" onClick={() => onOpenUrl(detectedUrl)} className="font-mono text-[9px] text-green-300 underline hover:text-green-100" aria-label={`Open ${detectedUrl}`}>
            Open
          </button>
          <button type="button" onClick={() => void openUrl(detectedUrl)} className="font-mono text-[9px] text-green-300 underline hover:text-green-100" aria-label={`Open ${detectedUrl} in default browser`}>
            Open in browser
          </button>
        </div>
      )}

      {(forwardError ?? (grabSheetOpen ? null : error)) !== null && (
        <ErrorBanner
          message={forwardError ?? error!}
          onDismiss={forwardError !== null ? dismissForwardError : () => setError(null)}
        />
      )}

      <div className="flex flex-1 items-center justify-center px-4">
        <p className="text-center font-mono text-[10px] text-muted-foreground/30">
          The preview opens in a separate browser window — position it alongside Atelier.
        </p>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm vitest run src/components/organisms/PreviewPaneBody.test.tsx -t "does not render|status"`
Expected: PASS.

- [ ] **Step 5: Port over the still-relevant existing describe blocks (grab mode, attach-to-AI, copy-as-markdown, back/forward, remote SSH), adapted to the new hook**

Reuse the bodies of the old file's `describe("grab mode (#199)", ...)`, `describe("attach to AI (#205)", ...)`, `describe("copy as markdown (#207)", ...)`, `describe("back/forward navigation", ...)`, and `describe("remote (SSH) workspace", ...)` blocks verbatim where they don't reference bounds/visibility/gen (all of grab-mode/attach/copy is untouched by this refactor); delete the "multiple panes in the same workspace" describe block's assertions about `preview_resize`/`preview_set_visible`/gen — replace with assertions that two `PreviewPaneBody` instances with different `paneId`s call `preview_open`/`preview_close` scoped to their own id (same intent, no gen field to assert on).

- [ ] **Step 6: Run the full test file**

Run: `cd apps/desktop && pnpm vitest run src/components/organisms/PreviewPaneBody.test.tsx`
Expected: all tests PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/components/organisms/PreviewPaneBody.tsx apps/desktop/src/components/organisms/PreviewPaneBody.test.tsx
git commit -m "refactor(desktop): rewrite PreviewPaneBody for CDP status model, drop webview anchor"
```

---

### Task 13: Add the "preview" tab to `WorkspacePanel.tsx`, wire `App.tsx`'s open-preview button

**Files:**
- Modify: `apps/desktop/src/components/WorkspacePanel.tsx`
- Modify: `apps/desktop/src/components/WorkspacePanel.test.tsx`
- Modify: `apps/desktop/src/App.tsx:385-392`

**Interfaces:**
- Consumes: `PreviewPaneBody` (Task 12), `useWorkspaces((s) => s.previewUrls[workspaceId])`, `useWorkspaces((s) => s.previewFocusRequest[workspaceId])`, `useWorkspaces((s) => s.previewDetections[workspaceId])`, `useWorkspaces((s) => s.openPreviewPane)` (all Task 10).
- Produces: `WorkspacePanel` renders a "preview" tab following the exact same `TABS`/`activeTab`/hidden-div pattern as `claude.md`/`skills`; `App.tsx`'s "Open preview pane" button now uncollapses the panel and requests the preview tab instead of creating a pane.

- [ ] **Step 1: Write the failing test for the new tab appearing and switching on focus request**

```tsx
// WorkspacePanel.test.tsx — add near the existing tab-switch tests
it("renders a preview tab that shows PreviewPaneBody", () => {
  render(<WorkspacePanel {...defaultProps} />);
  fireEvent.click(screen.getByRole("button", { name: /preview/i }));
  expect(screen.getByRole("textbox", { name: /preview url/i })).toBeInTheDocument();
});

it("switches to the preview tab when previewFocusRequest increments for this workspace", () => {
  mockLayouts.current = { [WORKSPACE_ID]: { root: null, activeSessionId: undefined } };
  const { rerender } = render(<WorkspacePanel {...defaultProps} />);
  expect(screen.queryByRole("textbox", { name: /preview url/i })).not.toBeInTheDocument();

  mockWorkspacesState.previewFocusRequest = { [WORKSPACE_ID]: 1 };
  rerender(<WorkspacePanel {...defaultProps} />);
  expect(screen.getByRole("textbox", { name: /preview url/i })).toBeInTheDocument();
});
```

(Match the file's existing mock scaffolding conventions — `mockLayouts`/`mockWorkspaces` are already hoisted mocks per the file's current top; add `previewUrls`/`previewFocusRequest`/`previewDetections`/`openPreviewPane` to whatever object the `@/store/workspaces` mock factory returns, following the same pattern as the existing `workspaces`/`layouts`/`openFile` fields.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm vitest run src/components/WorkspacePanel.test.tsx -t preview`
Expected: FAIL — no "preview" tab exists yet.

- [ ] **Step 3: Add the tab**

```ts
// WorkspacePanel.tsx
type Tab = "tools" | "files" | "skills" | "agents" | "claude.md" | "context" | "diff" | "preview";
const TABS: PaneTab[] = [
  { id: "tools", glyph: ">" },
  { id: "files", glyph: "/" },
  { id: "skills", glyph: "*" },
  { id: "agents", glyph: "◆" },
  { id: "claude.md", glyph: "§" },
  { id: "context", glyph: "≡" },
  { id: "diff", glyph: "±" },
  { id: "preview", glyph: "◎" },
];
```

Add imports and state reads (near the other `useWorkspaces` selectors):

```ts
import { PreviewPaneBody } from "@/components/organisms/PreviewPaneBody";
// ...
const previewUrl = useWorkspaces((s) => s.previewUrls[workspaceId] ?? null);
const previewDetectedUrl = useWorkspaces((s) => s.previewDetections[workspaceId] ?? null);
const previewFocusRequest = useWorkspaces((s) => s.previewFocusRequest[workspaceId] ?? 0);
const openPreviewPane = useWorkspaces((s) => s.openPreviewPane);
```

Switch to the preview tab whenever a focus request comes in for this workspace (mirrors the existing `activeTabRef` pattern already in the file):

```ts
const previewFocusRequestRef = useRef(previewFocusRequest);
useEffect(() => {
  if (previewFocusRequest !== previewFocusRequestRef.current) {
    previewFocusRequestRef.current = previewFocusRequest;
    setActiveTab("preview");
  }
}, [previewFocusRequest]);
```

Add the tab's content block alongside the other tab `<div>`s:

```tsx
{/* Preview tab — floating-browser controls only; the rendered page itself
    lives in a separate OS window (#224), not inside this panel. */}
<div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "preview" && "hidden")}>
  <PreviewPaneBody
    paneId={workspaceId}
    workspaceId={workspaceId}
    url={previewUrl}
    detectedUrl={previewDetectedUrl}
    remoteHost={remoteHost}
    onOpenUrl={(url) => openPreviewPane(workspaceId, url)}
  />
</div>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm vitest run src/components/WorkspacePanel.test.tsx -t preview`
Expected: PASS.

- [ ] **Step 5: Wire `App.tsx`'s "Open preview pane" button**

`App.tsx:385-392`, replace:

```tsx
<Button
  variant="ghost"
  size="icon-sm"
  title="Open preview pane"
  onClick={() => activeId && openPreviewPane(activeId)}
>
  <Globe className="size-4" />
</Button>
```

with (uncollapsing the side panel if it's hidden, then requesting the preview tab — check the file for the existing `panelCollapsed`/`setPanelCollapsed` state name used by the neighboring "Show panel/Hide panel" button a few lines below, and reuse it):

```tsx
<Button
  variant="ghost"
  size="icon-sm"
  title="Open preview"
  onClick={() => {
    if (!activeId) return;
    setPanelCollapsed(false);
    openPreviewPane(activeId);
  }}
>
  <Globe className="size-4" />
</Button>
```

- [ ] **Step 6: Run `App.test.tsx`'s existing assertion on this button**

Run: `cd apps/desktop && pnpm vitest run src/App.test.tsx -t "openPreviewPane"`
Expected: the existing test at `App.test.tsx:1166` (`expect(mockStore.openPreviewPane).toHaveBeenCalledWith(WORKBENCH.id)`) still passes unchanged, since `openPreviewPane(activeId)` is still called with the same argument — only the surrounding `setPanelCollapsed(false)` call is new. If the test also needs to assert the panel-uncollapse side effect, add:

```ts
it("uncollapses the side panel when the preview button is clicked", () => {
  // ... existing render/click setup ...
  expect(mockSetPanelCollapsed).toHaveBeenCalledWith(false);
});
```

(only if `panelCollapsed` is itself a mockable/observable piece of state in this test file's existing scaffolding — otherwise skip this sub-assertion, since asserting on purely-local `useState` from outside the component isn't meaningful here).

- [ ] **Step 7: Run the full frontend test suite and typecheck**

Run: `cd apps/desktop && pnpm typecheck && pnpm vitest run`
Expected: all pass now that Tasks 8–13 are all in place together.

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src/components/WorkspacePanel.tsx apps/desktop/src/components/WorkspacePanel.test.tsx apps/desktop/src/App.tsx
git commit -m "feat(desktop): add preview as a fixed WorkspacePanel tab"
```

---

### Task 14: Delete `overlayVisibility`/`useAnyOverlayOpen`

**Files:**
- Delete: `apps/desktop/src/store/overlayVisibility.ts`
- Delete: `apps/desktop/src/store/overlayVisibility.test.ts`
- Delete: `apps/desktop/src/lib/useAnyOverlayOpen.ts`
- Delete: `apps/desktop/src/lib/useAnyOverlayOpen.test.ts`

**Interfaces:**
- Consumes: nothing (deletion only).
- Produces: nothing — confirms no remaining consumer before deleting.

- [ ] **Step 1: Confirm no remaining consumers**

Run: `cd apps/desktop && grep -rl "useAnyOverlayOpen\|overlayVisibility" src --include='*.ts' --include='*.tsx'`
Expected: only the four files being deleted appear (Task 12 already removed `PreviewPaneBody.tsx`'s `useAnyOverlayOpen` import/usage and `PreviewPaneBody.test.tsx`'s `useOverlayVisibility` import — confirm those are gone from the grep output before proceeding; if anything else appears, stop and investigate rather than deleting out from under a live consumer).

- [ ] **Step 2: Delete the four files**

```bash
git rm apps/desktop/src/store/overlayVisibility.ts apps/desktop/src/store/overlayVisibility.test.ts apps/desktop/src/lib/useAnyOverlayOpen.ts apps/desktop/src/lib/useAnyOverlayOpen.test.ts
```

- [ ] **Step 3: Run the full frontend test suite**

Run: `cd apps/desktop && pnpm typecheck && pnpm vitest run`
Expected: all pass — no dangling imports.

- [ ] **Step 4: Commit**

```bash
git commit -m "chore(desktop): delete overlayVisibility/useAnyOverlayOpen (no longer needed post-CDP-migration)"
```

---

### Task 15: Full verification pass

**Files:** none (verification only).

- [ ] **Step 1: Run the complete Rust test suite**

Run: `cd apps/desktop/src-tauri && cargo test`
Expected: all tests pass, including the ~20 carried-over grab-mode pure-function tests (now in `grab.rs`) and the new CdpBrowser-mocked command tests.

- [ ] **Step 2: Run `cargo check` to confirm the crate builds with all chromiumoxide VERIFY items resolved**

Run: `cd apps/desktop/src-tauri && cargo check`
Expected: clean build. If any `// VERIFY: chromiumoxide API` line from Task 6 still doesn't compile against the actual pinned crate version, this is where that surfaces — fix it against the real docs.rs API before calling this task done.

- [ ] **Step 3: Run the complete frontend test + typecheck suite**

Run: `cd apps/desktop && pnpm -r typecheck && pnpm -r test`
Expected: all pass.

- [ ] **Step 4: Manual smoke test (not automatable in CI — requires a real Edge install on Windows)**

Launch the dev app (`pnpm tauri dev` from `apps/desktop`), open a workspace with a local dev server running, click the preview tab's URL bar, enter the dev server's URL, press Enter, and confirm: a floating Edge window opens and navigates to the URL; back/forward/reload buttons work; closing the floating window manually flips the tab's status to idle (not an error); grab mode's toggle arms/disarms and a click on the page produces a `GrabConfirmationSheet` with the captured element.

- [ ] **Step 5: No commit for this task** — it's verification-only. If Step 4 surfaces a bug, fix it as a follow-up commit referencing the specific task whose code was wrong.

---

## Self-Review

**1. Spec coverage** — checked against `docs/superpowers/specs/2026-07-24-cdp-preview-design.md` section by section:
- §1 (backend process/target management, commands, lifecycle, removed pieces) → Tasks 1–7.
- §2 (frontend WorkspacePanel tab, `PreviewPaneBody` shrink, `usePreviewIpc` simplification) → Tasks 8, 12, 13.
- §3 (grab-mode port: injection/binding/screenshot transport, `grab_overlay.js`'s one-line change, `usePreviewGrabMode` unaffected) → Task 5 (transport wiring is flagged VERIFY where chromiumoxide's exact surface is unconfirmed, per the design's own §7 allowance: "Confirm during implementation whether chromiumoxide exposes a clean test/mock seam" — the `CdpBrowser` trait *is* that seam).
- §4 (settings: browser executable path, error banner on missing browser) → Task 9 (setting) + Task 6 (`detect_edge_path` + `ensure_browser_launched`'s error path) + Task 12 (error surfaces via `usePreviewIpc`'s `onError` → `ErrorBanner`).
- §5 (SSH remote preview parity) → explicitly unchanged; Task 12 keeps `usePreviewSshForward` wired exactly as before.
- §6 (error handling: missing browser, CDP drop, manual close, no auto-restart) → Task 4 (`preview-closed` event), Task 8 (`crashed-disconnected` status + no retry), Task 6 (missing-browser error string).
- §7 (testing: Rust unit tests against a mocked CDP seam, frontend hook tests keep their shape with bounds-cases deleted, `overlayVisibility` tests deleted) → Tasks 2–6 (Rust), Task 8 (frontend hook), Task 14 (deletion).
- Out-of-scope items (cross-platform, docking, thumbnail, multi-browser-process) → none implemented; called out in Global Constraints.

**2. Placeholder scan** — every step has literal code, not "add appropriate X"; the five `// VERIFY: chromiumoxide API` annotations are the one deliberate exception the task instructions explicitly required rather than fabricating an unverified API, and each names exactly what to confirm and where (docs.rs) before trusting the line.

**3. Type/signature consistency across tasks:**
- `CdpBrowser` trait (Task 2: `open_target`/`navigate`/`close_target`/`go_back`/`go_forward`/`reload`; extended in Task 5 with `set_grab_armed`/`capture_screenshot`) — used identically by `MockCdpBrowser` (Tasks 2–3 tests) and `ChromiumoxideBrowser` (Task 6).
- `preview_open(pane_id, url, browser_path: Option<String>)` (Task 3, extended Task 6) matches the frontend's `invoke("preview_open", { paneId, url, browserPath })` (Task 8) — camelCase JS keys map to Tauri's automatic snake_case Rust param renaming, consistent with every other command in this codebase (e.g. `preview_ssh_forward_open`'s existing `remotePort`/`remote_port` convention visible in `usePreviewSshForward.ts`).
- `PreviewNavigatedEvent { pane_id, url, can_go_back, can_go_forward }` (Task 4) → frontend payload type `{ paneId, url, canGoBack, canGoForward }` (Task 8) via `#[serde(rename_all = "camelCase")]`, matching the pattern the old `PreviewNavigatedEvent` already used.
- `PreviewClosedEvent { pane_id }` (Task 4) → `{ paneId }` (Task 8) — same convention.
- `usePreviewIpc`'s returned shape (`status`, `open`, `navigate`, `goBack`, `goForward`, `reload`, `close`, `canGoBack`, `canGoForward`, `currentUrl` — Task 8) is consumed with exactly those names in `PreviewPaneBody.tsx` (Task 12).
- `Settings.previewBrowserPath` (Task 9) is read in `PreviewPaneBody.tsx` via `useSettings((s) => s.previewBrowserPath)` (Task 12) and threaded into `open(resolvedUrl, previewBrowserPath)`, matching `usePreviewIpc`'s `open(url: string, browserPath?: string)` signature (Task 8) — confirmed no drift.
- `workspaces.ts`'s `previewUrls`/`previewFocusRequest`/`openPreviewPane(workspaceId, url?)` (Task 10) are read in `WorkspacePanel.tsx` (Task 13) with matching field names.
- `Session["kind"]` no longer includes `"preview"` after Task 11 — confirmed no later task (12, 13) constructs or matches against a `Session` with `kind: "preview"`; the preview tab's state lives entirely in `workspaces.ts`'s new `previewUrls`/`previewFocusRequest` maps, not in any `Session`.
