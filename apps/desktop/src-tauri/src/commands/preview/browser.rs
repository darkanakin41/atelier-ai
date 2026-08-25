use std::collections::HashMap;
use std::sync::Mutex;

use chromiumoxide::cdp::browser_protocol::page::{
    EventFrameNavigated, GetNavigationHistoryParams, NavigateToHistoryEntryParams,
};
use chromiumoxide::cdp::browser_protocol::target::{CreateTargetParams, EventTargetDestroyed};
use chromiumoxide::cdp::js_protocol::runtime::{AddBindingParams, EventBindingCalled};
use chromiumoxide::page::ScreenshotParams;
use chromiumoxide::{Browser, BrowserConfig, Page};
use futures::StreamExt;
use tokio::sync::mpsc;

use super::grab::GRAB_OVERLAY_JS;

// Name of the CDP binding exposed on every preview page. Runtime.addBinding makes
// this a plain global function (`window.__atelierGrabPost(json)`), so the name is
// chosen to match grab_overlay.js's existing call site exactly — no page-side rename.
const GRAB_BINDING_NAME: &str = "__atelierGrabPost";

// Target-keyed events the browser surfaces (Task 6.5). Deliberately keyed by
// target_id, never pane_id: `ChromiumoxideBrowser` only ever knows target_ids, and
// the target_id -> pane_id reverse map lives in `PreviewState` inside mod.rs, which
// drains this channel and translates each event into a pane-keyed Tauri event.
//
// Event mechanism (verified against chromiumoxide 0.7 source — the plan's original
// "emit inside ChromiumoxideBrowser via the Handler stream" sketch was wrong):
//   * `Handler::next()` yields `Result<()>`, NOT events — it only drives chromiumoxide's
//     internal CDP processing, so the launch()-spawned drain loop can't surface anything.
//   * Browser-level events with no session_id (e.g. `Target.targetDestroyed`) reach
//     browser-wide listeners registered via `Browser::event_listener::<T>()`.
//   * Session-scoped page events (`Page.frameNavigated`) route only to the owning
//     `Target`, so they must be observed per-page via `Page::event_listener::<T>()`.
// Hence: ONE browser-wide TargetDestroyed listener spawned in launch(), plus ONE
// per-page frameNavigated listener spawned in open_target(), both forwarding into the
// single shared channel returned by `take_event_receiver`.
pub(crate) enum CdpEvent {
    TargetDestroyed { target_id: String },
    Navigated { target_id: String, url: String, can_go_back: bool, can_go_forward: bool },
    // Raw JSON string posted by grab_overlay.js through the __atelierGrabPost binding
    // (Runtime.bindingCalled). mod.rs parses/screenshots/emits it — same target_id ->
    // pane_id translation seam as the other variants.
    GrabMessageReceived { target_id: String, json: String },
    // The CDP connection to the browser process ended (the Handler stream returned
    // None): the process crashed or exited. Not target-keyed — it invalidates every
    // target at once. mod.rs treats it as a whole-process crash: flips every open pane
    // to crashed-disconnected and resets the browser slot so the next preview_open
    // relaunches (#224 §6).
    Disconnected,
}

#[async_trait::async_trait]
pub(crate) trait CdpBrowser: Send + Sync {
    async fn open_target(&self, url: &str) -> Result<String, String>;
    async fn navigate(&self, target_id: &str, url: &str) -> Result<(), String>;
    async fn close_target(&self, target_id: &str) -> Result<(), String>;
    async fn go_back(&self, target_id: &str) -> Result<(), String>;
    async fn go_forward(&self, target_id: &str) -> Result<(), String>;
    async fn reload(&self, target_id: &str) -> Result<(), String>;
    async fn set_grab_armed(&self, target_id: &str, armed: bool) -> Result<(), String>;
    async fn capture_screenshot(&self, target_id: &str) -> Result<Vec<u8>, String>;
    // CDP Page.bringToFront (#336): raises the floating browser window that hosts this
    // target, so "Bring window to front" is at least a one-click alt-tab.
    async fn bring_to_front(&self, target_id: &str) -> Result<(), String>;

    // Yields the single browser-wide event receiver, `Option::take`-style: exactly one
    // consumer (mod.rs's translation task, spawned right after launch), so it returns
    // Some once and None thereafter. Always None for MockCdpBrowser — no test in this
    // plan drives live event translation; they assert on PreviewState directly.
    fn take_event_receiver(&self) -> Option<mpsc::UnboundedReceiver<CdpEvent>>;
}

// Promoted out of `mod tests` (still `#[cfg(test)]`-gated, never compiled into release
// builds) so both this file's and `preview/mod.rs`'s own test modules can reach it.
#[cfg(test)]
#[derive(Default)]
pub(crate) struct MockCdpBrowser {
    pub(crate) opened: std::sync::Mutex<Vec<String>>,
    pub(crate) navigated: std::sync::Mutex<Vec<(String, String)>>, // (target_id, url)
    pub(crate) went_back: std::sync::Mutex<Vec<String>>,           // target_id
    pub(crate) went_forward: std::sync::Mutex<Vec<String>>,        // target_id
    pub(crate) reloaded: std::sync::Mutex<Vec<String>>,            // target_id
    pub(crate) closed: std::sync::Mutex<Vec<String>>,              // target_id
    pub(crate) grab_armed: std::sync::Mutex<Vec<(String, bool)>>,  // (target_id, armed)
    pub(crate) brought_to_front: std::sync::Mutex<Vec<String>>,    // target_id
    // Set to force the next capture_screenshot call to fail (#336) — exercises
    // preview_thumbnail's error propagation for a mid-poll capture failure (e.g. the
    // tab/browser crashed between polls), which an always-Ok mock couldn't reach.
    pub(crate) capture_screenshot_error: std::sync::Mutex<Option<String>>,
    next_id: std::sync::atomic::AtomicU64,
}

#[cfg(test)]
#[async_trait::async_trait]
impl CdpBrowser for MockCdpBrowser {
    async fn open_target(&self, url: &str) -> Result<String, String> {
        self.opened.lock().unwrap().push(url.to_string());
        Ok(format!("target-{}", self.next_id.fetch_add(1, std::sync::atomic::Ordering::Relaxed)))
    }
    async fn navigate(&self, target_id: &str, url: &str) -> Result<(), String> {
        self.navigated.lock().unwrap().push((target_id.to_string(), url.to_string()));
        Ok(())
    }
    async fn close_target(&self, target_id: &str) -> Result<(), String> {
        self.closed.lock().unwrap().push(target_id.to_string());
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
    async fn set_grab_armed(&self, target_id: &str, armed: bool) -> Result<(), String> {
        self.grab_armed.lock().unwrap().push((target_id.to_string(), armed));
        Ok(())
    }
    async fn capture_screenshot(&self, _target_id: &str) -> Result<Vec<u8>, String> {
        if let Some(err) = self.capture_screenshot_error.lock().unwrap().clone() {
            return Err(err);
        }
        Ok(Vec::new())
    }
    async fn bring_to_front(&self, target_id: &str) -> Result<(), String> {
        self.brought_to_front.lock().unwrap().push(target_id.to_string());
        Ok(())
    }
    fn take_event_receiver(&self) -> Option<mpsc::UnboundedReceiver<CdpEvent>> {
        None
    }
}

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

/// Auto-detects an installed Edge executable at the two standard %ProgramFiles%
/// locations (#224 §4). Returns None if neither exists, or if this isn't Windows.
pub fn detect_edge_path() -> Option<String> {
    let candidates = edge_candidate_paths(
        std::env::var("ProgramFiles(x86)").ok().as_deref(),
        std::env::var("ProgramFiles").ok().as_deref(),
    );
    candidates.into_iter().find(|p| std::path::Path::new(p).exists())
}

// The one place the CdpBrowser trait meets a real launched Edge process (#224).
// One Browser handle + a per-target Page map: each open preview is a separate
// browser-level window (Target.createTarget { newWindow: true }), and every
// navigate/back/forward/reload/screenshot/grab call routes through the Page
// stored under the target_id we handed back from open_target.
pub(crate) struct ChromiumoxideBrowser {
    #[allow(dead_code)] // held so the launched process + its command channel stay alive for the app's lifetime
    browser: Browser,
    pages: Mutex<HashMap<String, Page>>,
    // Sender side of the shared CdpEvent channel — cloned into every per-page
    // frameNavigated listener spawned by open_target (and the browser-wide
    // TargetDestroyed listener spawned by launch).
    event_tx: mpsc::UnboundedSender<CdpEvent>,
    // Receiver handed out once via take_event_receiver, then None.
    event_rx: Mutex<Option<mpsc::UnboundedReceiver<CdpEvent>>>,
}

impl ChromiumoxideBrowser {
    pub(crate) async fn launch(
        executable_path: &str,
        user_data_dir: &std::path::Path,
    ) -> Result<Self, String> {
        // with_head(): #224 wants a visible floating window, and chromiumoxide
        // defaults to headless. viewport(None): don't force setDeviceMetricsOverride
        // so the real window sizes naturally. chromiumoxide adds its own
        // --remote-debugging-port (default 0 = random) and the --user-data-dir arg,
        // so neither is passed manually.
        let config = BrowserConfig::builder()
            .chrome_executable(executable_path)
            .user_data_dir(user_data_dir)
            .with_head()
            .viewport(None)
            .build()?;
        let (browser, mut handler) = Browser::launch(config).await.map_err(|e| e.to_string())?;

        let (event_tx, event_rx) = mpsc::unbounded_channel();

        // chromiumoxide only processes CDP events/responses while its Handler stream
        // is polled — drive it on a background task for this browser's whole lifetime.
        // (Handler::next() yields Result<()>, never events — see CdpEvent's note.)
        // When it returns None the connection to the browser process has died
        // (crash/exit): emit a single Disconnected so mod.rs can flip open panes to
        // crashed-disconnected and reset the browser slot for a fresh relaunch (#224 §6).
        let disconnect_tx = event_tx.clone();
        tokio::spawn(async move {
            while handler.next().await.is_some() {}
            let _ = disconnect_tx.send(CdpEvent::Disconnected);
        });

        // One browser-wide listener for Target.targetDestroyed (fires when a preview
        // window is closed — by the user or by close_target). Registered once here
        // because targetDestroyed carries no session_id and so only reaches
        // browser-level listeners, not per-page ones.
        let destroyed_tx = event_tx.clone();
        let mut destroyed = browser
            .event_listener::<EventTargetDestroyed>()
            .await
            .map_err(|e| e.to_string())?;
        tokio::spawn(async move {
            while let Some(ev) = destroyed.next().await {
                if destroyed_tx
                    .send(CdpEvent::TargetDestroyed { target_id: ev.target_id.inner().clone() })
                    .is_err()
                {
                    break; // receiver dropped — app shutting down
                }
            }
        });

        Ok(Self {
            browser,
            pages: Mutex::new(HashMap::new()),
            event_tx,
            event_rx: Mutex::new(Some(event_rx)),
        })
    }

    fn page(&self, target_id: &str) -> Result<Page, String> {
        self.pages
            .lock()
            .unwrap()
            .get(target_id)
            .cloned()
            .ok_or_else(|| format!("unknown target {target_id}"))
    }
}

#[async_trait::async_trait]
impl CdpBrowser for ChromiumoxideBrowser {
    async fn open_target(&self, url: &str) -> Result<String, String> {
        let params = CreateTargetParams::builder()
            .url(url)
            .new_window(true)
            .build()?;
        let page = self.browser.new_page(params).await.map_err(|e| e.to_string())?;
        let target_id = page.target_id().inner().clone();
        self.pages.lock().unwrap().insert(target_id.clone(), page.clone());
        self.spawn_navigation_listener(page.clone(), target_id.clone()).await;
        self.install_grab_overlay(page, target_id.clone()).await;
        Ok(target_id)
    }

    async fn navigate(&self, target_id: &str, url: &str) -> Result<(), String> {
        self.page(target_id)?
            .goto(url)
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    async fn close_target(&self, target_id: &str) -> Result<(), String> {
        let page = self.pages.lock().unwrap().remove(target_id);
        if let Some(page) = page {
            page.close().await.map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    async fn go_back(&self, target_id: &str) -> Result<(), String> {
        self.navigate_history(target_id, -1).await
    }

    async fn go_forward(&self, target_id: &str) -> Result<(), String> {
        self.navigate_history(target_id, 1).await
    }

    async fn reload(&self, target_id: &str) -> Result<(), String> {
        self.page(target_id)?
            .reload()
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    async fn set_grab_armed(&self, target_id: &str, armed: bool) -> Result<(), String> {
        self.page(target_id)?
            .evaluate(format!("window.__atelierGrabArmed = {armed};"))
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    async fn capture_screenshot(&self, target_id: &str) -> Result<Vec<u8>, String> {
        self.page(target_id)?
            .screenshot(ScreenshotParams::builder().build())
            .await
            .map_err(|e| e.to_string())
    }

    async fn bring_to_front(&self, target_id: &str) -> Result<(), String> {
        self.page(target_id)?
            .bring_to_front()
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    fn take_event_receiver(&self) -> Option<mpsc::UnboundedReceiver<CdpEvent>> {
        self.take_event_receiver_impl()
    }
}

// (can_go_back, can_go_forward) for the page, from Page.getNavigationHistory:
// back available when there's an entry before current_index, forward when there's
// one after it. Any CDP failure degrades to (false, false) rather than dropping the
// navigation event entirely.
async fn nav_history_flags(page: &Page) -> (bool, bool) {
    match page.execute(GetNavigationHistoryParams::default()).await {
        Ok(resp) => {
            let history = resp.result;
            let can_go_back = history.current_index > 0;
            let can_go_forward = usize::try_from(history.current_index)
                .map(|idx| idx + 1 < history.entries.len())
                .unwrap_or(false);
            (can_go_back, can_go_forward)
        }
        Err(_) => (false, false),
    }
}

impl ChromiumoxideBrowser {
    fn take_event_receiver_impl(&self) -> Option<mpsc::UnboundedReceiver<CdpEvent>> {
        self.event_rx.lock().unwrap().take()
    }

    // Per-page listener for Page.frameNavigated. frameNavigated fires for every
    // frame; we forward only the main frame (parent_id == None), which corresponds
    // to a top-level navigation completing — the CDP analogue of WebView2's
    // NavigationCompleted. can_go_back/can_go_forward come from the navigation
    // history, computed the same way go_back/go_forward interpret current_index.
    async fn spawn_navigation_listener(&self, page: Page, target_id: String) {
        let tx = self.event_tx.clone();
        let Ok(mut navigated) = page.event_listener::<EventFrameNavigated>().await else { return };
        tokio::spawn(async move {
            while let Some(ev) = navigated.next().await {
                if ev.frame.parent_id.is_some() {
                    continue; // subframe navigation — ignore
                }
                let (can_go_back, can_go_forward) = nav_history_flags(&page).await;
                if tx
                    .send(CdpEvent::Navigated {
                        target_id: target_id.clone(),
                        url: ev.frame.url.clone(),
                        can_go_back,
                        can_go_forward,
                    })
                    .is_err()
                {
                    break; // receiver dropped — app shutting down
                }
            }
        });
    }

    // Wires grab-mode for a freshly-opened target: injects GRAB_OVERLAY_JS to run on
    // every new document (CDP's cross-platform replacement for WebView2's
    // AddScriptToExecuteOnDocumentCreated), exposes the __atelierGrabPost binding the
    // overlay posts through, and spawns a listener forwarding each posted JSON string
    // into the shared channel as a GrabMessageReceived. All best-effort: a failure to
    // install leaves navigation working, it just means grab-mode is inert on this page.
    async fn install_grab_overlay(&self, page: Page, target_id: String) {
        // evaluate_on_new_document covers every FUTURE navigation; addBinding applies to
        // the current context too. But open_target's new_page already began loading the
        // first document, so the overlay would miss it — a one-shot evaluate installs it
        // on the already-loaded page as well (the IIFE is idempotent via
        // window.__atelierGrabInstalled), matching WebView2's first-load coverage.
        let _ = page.evaluate_on_new_document(GRAB_OVERLAY_JS).await;
        if page.execute(AddBindingParams::new(GRAB_BINDING_NAME)).await.is_err() {
            return;
        }
        let _ = page.evaluate(GRAB_OVERLAY_JS).await;
        let tx = self.event_tx.clone();
        let Ok(mut called) = page.event_listener::<EventBindingCalled>().await else { return };
        tokio::spawn(async move {
            while let Some(ev) = called.next().await {
                if ev.name != GRAB_BINDING_NAME {
                    continue; // a different binding on this page — not ours
                }
                if tx
                    .send(CdpEvent::GrabMessageReceived {
                        target_id: target_id.clone(),
                        json: ev.payload.clone(),
                    })
                    .is_err()
                {
                    break; // receiver dropped — app shutting down
                }
            }
        });
    }

    // CDP has no back/forward primitive: read the history, then navigate to the
    // entry `offset` steps from current_index (-1 = back, +1 = forward). No-op at
    // either end, matching a browser's greyed-out nav buttons.
    async fn navigate_history(&self, target_id: &str, offset: i64) -> Result<(), String> {
        let page = self.page(target_id)?;
        let history = page
            .execute(GetNavigationHistoryParams::default())
            .await
            .map_err(|e| e.to_string())?
            .result;
        let target_index = history.current_index + offset;
        if let Ok(index) = usize::try_from(target_index) {
            if let Some(entry) = history.entries.get(index) {
                page.execute(NavigateToHistoryEntryParams { entry_id: entry.id })
                    .await
                    .map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn mock_open_target_records_the_url_and_returns_a_unique_id() {
        let mock = MockCdpBrowser::default();
        let id1 = mock.open_target("http://localhost:5173").await.unwrap();
        let id2 = mock.open_target("http://localhost:3000").await.unwrap();
        assert_ne!(id1, id2);
        assert_eq!(*mock.opened.lock().unwrap(), vec!["http://localhost:5173", "http://localhost:3000"]);
    }
}
