use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};
use url::Url;

mod browser;
mod grab;

pub(crate) struct PreviewEntry {
    target_id: String,
    // Grab-mode armed flag — same rationale as before (#199): Rust-held source of
    // truth since any injected JS state resets on navigation/reload.
    armed: bool,
}

pub struct PreviewState(pub Mutex<HashMap<String, PreviewEntry>>);

impl Default for PreviewState {
    fn default() -> Self {
        Self(Mutex::new(HashMap::new()))
    }
}

// One browser process per app session (#224) — lazily launched on the first
// preview_open, shared across every open preview tab. Uninitialized until the first
// open. The inner `OnceCell::get_or_try_init` makes the launch single-flight:
// overlapping preview_open calls (e.g. usePreviewIpc's navigate() re-entering open()
// while the first launch is still in flight) all await the SAME in-flight launch
// instead of racing independent `ChromiumoxideBrowser::launch` calls and leaking the
// loser's process/drain-task.
//
// The outer `Mutex<Arc<..>>` makes the slot resettable, which a bare `OnceCell` can't
// be: on a mid-session browser crash (#224 §6) the dead cell is swapped for a fresh
// empty one (reset_browser_slot) so the next preview_open runs a real relaunch rather
// than no-oping against the crashed process. The lock is only ever held long enough to
// clone the inner `Arc` out (current_browser_cell) or swap it — never across an await —
// so the single-flight launch still happens entirely on the lock-free clone.
pub struct BrowserProcessState(
    pub Mutex<Arc<tokio::sync::OnceCell<Arc<dyn browser::CdpBrowser>>>>,
);

impl Default for BrowserProcessState {
    fn default() -> Self {
        Self(Mutex::new(Arc::new(tokio::sync::OnceCell::new())))
    }
}

#[cfg(test)]
impl BrowserProcessState {
    fn new_with(browser: Option<Arc<dyn browser::CdpBrowser>>) -> Self {
        Self(Mutex::new(Arc::new(tokio::sync::OnceCell::new_with(browser))))
    }
}

// Clones out the current inner OnceCell, holding the outer lock only long enough to
// bump the Arc's refcount — never across an await. Callers then run the (single-flight)
// launch / read the launched browser off this clone with no lock held.
fn current_browser_cell(
    browser_state: &BrowserProcessState,
) -> Arc<tokio::sync::OnceCell<Arc<dyn browser::CdpBrowser>>> {
    browser_state.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

// Swaps in a fresh empty OnceCell after a crash so the next ensure_browser_launched
// runs a real launch. Any in-flight command that already cloned the old cell keeps its
// (now-dead) reference, which drops naturally once that command returns.
fn reset_browser_slot(browser_state: &BrowserProcessState) {
    *browser_state.0.lock().unwrap_or_else(|e| e.into_inner()) =
        Arc::new(tokio::sync::OnceCell::new());
}

fn lock_previews(
    state: &PreviewState,
) -> std::sync::MutexGuard<'_, HashMap<String, PreviewEntry>> {
    state.0.lock().unwrap_or_else(|e| e.into_inner())
}

// Shared by preview_open and preview_navigate_for_test so a URL typed into the
// address bar after the preview tab is already open (preview_navigate) is held to
// the same http/https-only contract as the initial preview_open.
fn validate_http_scheme(url: &str) -> Result<(), String> {
    let parsed = Url::parse(url).map_err(|e| e.to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(format!(
            "unsupported scheme '{}': only http and https are allowed",
            parsed.scheme()
        ));
    }
    Ok(())
}

pub(crate) async fn open_target_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
    url: &str,
) -> Result<(), String> {
    let browser = browser_for(browser_state).await.ok_or_else(|| "browser not launched".to_string())?;
    let target_id = browser.open_target(url).await?;
    // A second open for a pane_id that still has a live target would orphan the old
    // target's floating window (its target_id becomes untracked). Best-effort close it
    // first — same ignore-errors posture as other cleanup here — so state never leaks.
    let previous_target_id = lock_previews(state).get(pane_id).map(|e| e.target_id.clone());
    if let Some(old) = previous_target_id {
        let _ = browser.close_target(&old).await;
    }
    lock_previews(state).insert(pane_id.to_string(), PreviewEntry { target_id, armed: false });
    Ok(())
}

// Lazily launches the shared Edge process on the first preview_open, using the
// user's configured browser_path or, failing that, an auto-detected Edge install.
async fn ensure_browser_launched(
    app: &AppHandle,
    browser_state: &BrowserProcessState,
    browser_path: Option<String>,
) -> Result<(), String> {
    current_browser_cell(browser_state)
        .get_or_try_init(|| async {
            let path = browser_path
                .or_else(browser::detect_edge_path)
                .ok_or_else(|| "no browser found — set a path in settings".to_string())?;
            let user_data_dir = std::env::temp_dir().join("atelier-preview-browser");
            let launched: Arc<dyn browser::CdpBrowser> =
                Arc::new(browser::ChromiumoxideBrowser::launch(&path, &user_data_dir).await?);

            // Drain the browser's target-keyed event channel for the app's lifetime,
            // translating each event into its pane-keyed Tauri counterpart. Taken exactly
            // once, right after launch, so this task is the sole consumer.
            if let Some(mut events) = launched.take_event_receiver() {
                let app = app.clone();
                let browser = launched.clone();
                tokio::spawn(async move {
                    while let Some(event) = events.recv().await {
                        let disconnected = matches!(event, browser::CdpEvent::Disconnected);
                        let state = app.state::<PreviewState>();
                        handle_cdp_event(&app, &state, &browser, event).await;
                        if disconnected {
                            // The browser process is gone; the channel will never yield
                            // again, and holding `browser`/`app` here would pin the dead
                            // process's Arc. Stop draining so it all drops.
                            break;
                        }
                    }
                });
            }

            Ok::<_, String>(launched)
        })
        .await?;
    Ok(())
}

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
    validate_http_scheme(&url)?;
    ensure_browser_launched(&app, &browser_state, browser_path).await?;
    open_target_for_test(&state, &browser_state, &pane_id, &url).await
}

pub(crate) async fn preview_close_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
) -> Result<(), String> {
    let Some(entry) = lock_previews(state).remove(pane_id) else { return Ok(()) };
    let Some(browser) = browser_for(browser_state).await else { return Ok(()) };
    browser.close_target(&entry.target_id).await
}

// async required: close_target dispatches a CDP call.
#[tauri::command]
pub async fn preview_close(
    state: State<'_, PreviewState>,
    browser_state: State<'_, BrowserProcessState>,
    pane_id: String,
) -> Result<(), String> {
    preview_close_for_test(&state, &browser_state, &pane_id).await
}

// Grab-mode overlay armed flag — same rationale as before (#199): Rust-held source of
// truth since any injected JS state resets on navigation/reload. See grab.rs's module
// doc comment for the CDP injection/return-channel/screenshot-capture plan (Task 6).
pub(crate) async fn preview_grab_set_armed_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
    armed: bool,
) -> Result<(), String> {
    let target_id = {
        let mut map = lock_previews(state);
        let Some(entry) = map.get_mut(pane_id) else { return Ok(()) };
        entry.armed = armed;
        entry.target_id.clone()
    };
    let Some(browser) = browser_for(browser_state).await else { return Ok(()) };
    browser.set_grab_armed(&target_id, armed).await
}

// async required: arming ultimately triggers a CDP eval/binding-arg round trip via
// the CdpBrowser injection above.
#[tauri::command]
pub async fn preview_grab_set_armed(
    state: State<'_, PreviewState>,
    browser_state: State<'_, BrowserProcessState>,
    pane_id: String,
    armed: bool,
) -> Result<(), String> {
    preview_grab_set_armed_for_test(&state, &browser_state, &pane_id, armed).await
}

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

// Emitted once per open pane when the browser PROCESS dies mid-session (as opposed to a
// single target being closed, which is PreviewClosedEvent). The frontend surfaces this
// as the "crashed-disconnected" status — distinct from the idle reset a preview-closed
// triggers — so a crash doesn't look like the pane was never opened (#224 §6).
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PreviewCrashedEvent {
    pane_id: String,
}

async fn browser_for(browser_state: &BrowserProcessState) -> Option<Arc<dyn browser::CdpBrowser>> {
    current_browser_cell(browser_state).get().cloned()
}

fn target_id_for(state: &PreviewState, pane_id: &str) -> Option<String> {
    lock_previews(state).get(pane_id).map(|e| e.target_id.clone())
}

// Shared resolve-target -> resolve-browser -> call skeleton for the nav commands
// below: no-op (Ok) if either resolution fails, else runs `f` with the resolved
// browser + target_id. Each command's body collapses to a single call to this.
async fn with_target<F, Fut>(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
    f: F,
) -> Result<(), String>
where
    F: FnOnce(Arc<dyn browser::CdpBrowser>, String) -> Fut,
    Fut: std::future::Future<Output = Result<(), String>>,
{
    let Some(target_id) = target_id_for(state, pane_id) else { return Ok(()) };
    let Some(browser) = browser_for(browser_state).await else { return Ok(()) };
    f(browser, target_id).await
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
    validate_http_scheme(url)?;
    with_target(state, browser_state, pane_id, |browser, target_id| async move {
        browser.navigate(&target_id, url).await
    })
    .await
}

pub(crate) async fn preview_back_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
) -> Result<(), String> {
    with_target(state, browser_state, pane_id, |browser, target_id| async move {
        browser.go_back(&target_id).await
    })
    .await
}

pub(crate) async fn preview_forward_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
) -> Result<(), String> {
    with_target(state, browser_state, pane_id, |browser, target_id| async move {
        browser.go_forward(&target_id).await
    })
    .await
}

pub(crate) async fn preview_reload_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
) -> Result<(), String> {
    with_target(state, browser_state, pane_id, |browser, target_id| async move {
        browser.reload(&target_id).await
    })
    .await
}

// #336: raises the floating browser window so an alt-tab is at most one click.
pub(crate) async fn preview_bring_to_front_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
) -> Result<(), String> {
    with_target(state, browser_state, pane_id, |browser, target_id| async move {
        browser.bring_to_front(&target_id).await
    })
    .await
}

// #336: on-demand full-viewport capture for the pane's "last frame" thumbnail — a
// no-op-returning-None twin of prepare_grab_selection's capture, but unconditional
// (no armed-gate: the thumbnail is not grab mode) and uncropped (the whole viewport,
// not a selection rect). Reuses grab::build_screenshot_data_url rather than
// duplicating the base64/data-url encoding.
pub(crate) async fn preview_thumbnail_for_test(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
    pane_id: &str,
) -> Result<Option<String>, String> {
    let Some(target_id) = target_id_for(state, pane_id) else { return Ok(None) };
    let Some(browser) = browser_for(browser_state).await else { return Ok(None) };
    let png = browser.capture_screenshot(&target_id).await?;
    Ok(Some(grab::build_screenshot_data_url(&png)))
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

// async required: Page.bringToFront is a CDP round trip.
#[tauri::command]
pub async fn preview_bring_to_front(
    state: State<'_, PreviewState>,
    browser_state: State<'_, BrowserProcessState>,
    pane_id: String,
) -> Result<(), String> {
    preview_bring_to_front_for_test(&state, &browser_state, &pane_id).await
}

// async required: Page.captureScreenshot is a CDP round trip.
#[tauri::command]
pub async fn preview_thumbnail(
    state: State<'_, PreviewState>,
    browser_state: State<'_, BrowserProcessState>,
    pane_id: String,
) -> Result<Option<String>, String> {
    preview_thumbnail_for_test(&state, &browser_state, &pane_id).await
}

#[tauri::command]
pub fn detect_edge_path() -> Option<String> {
    browser::detect_edge_path()
}

// Reverse of target_id_for: which pane owns this target_id (None if none). The
// mirror lookup the browser's target-keyed CdpEvents translate through — Task 7+
// code and this module's tests both use it.
pub(crate) fn target_id_to_pane_id(state: &PreviewState, target_id: &str) -> Option<String> {
    lock_previews(state)
        .iter()
        .find(|(_, e)| e.target_id == target_id)
        .map(|(k, _)| k.clone())
}

// Removes and returns the pane whose entry owns this target_id (None if unknown —
// a no-op). Kept separate from handle_cdp_event so the state mutation is directly
// unit-testable without constructing an AppHandle.
fn remove_pane_for_target(state: &PreviewState, target_id: &str) -> Option<String> {
    let mut map = lock_previews(state);
    let pane_id = map
        .iter()
        .find(|(_, e)| e.target_id == target_id)
        .map(|(k, _)| k.clone());
    if let Some(ref id) = pane_id {
        map.remove(id);
    }
    pane_id
}

// Whole-browser-crash handling, split from handle_cdp_event's AppHandle/emit glue so
// its state mutation is unit-testable without an AppHandle: resets the browser slot
// (so the next preview_open runs a real relaunch, not a no-op against the dead cell)
// and clears every tracked pane (their targets all died with the process), returning
// the pane_ids that each need a "preview-crashed" event (#224 §6).
fn handle_browser_crash(state: &PreviewState, browser_state: &BrowserProcessState) -> Vec<String> {
    reset_browser_slot(browser_state);
    let mut map = lock_previews(state);
    let pane_ids: Vec<String> = map.keys().cloned().collect();
    map.clear();
    pane_ids
}

// The Disconnected arm's whole pre-emit decision, split out (like remove_pane_for_target)
// so the crash wiring is unit-testable without an AppHandle: runs the browser-crash
// bookkeeping and maps each returned pane_id to exactly one ("preview-crashed",
// PreviewCrashedEvent { pane_id }) pair. Testing this directly proves the event name
// string, the camelCase payload shape, and the one-emit-per-tracked-pane_id contract —
// the parts a typo would silently break — leaving only the thin app.emit IPC wrapper
// unexercised in the arm itself.
fn crash_events(
    state: &PreviewState,
    browser_state: &BrowserProcessState,
) -> Vec<(&'static str, PreviewCrashedEvent)> {
    handle_browser_crash(state, browser_state)
        .into_iter()
        .map(|pane_id| ("preview-crashed", PreviewCrashedEvent { pane_id }))
        .collect()
}

// The translation seam: one target-keyed CdpEvent -> the matching pane-keyed Tauri
// event. Runs in a tight loop in the task spawned by ensure_browser_launched, but
// lives here as a plain function so its branch logic is exercised via the pure
// helpers above (the app.emit calls are thin Tauri IPC wrappers).
async fn handle_cdp_event(
    app: &AppHandle,
    state: &PreviewState,
    browser: &Arc<dyn browser::CdpBrowser>,
    event: browser::CdpEvent,
) {
    match event {
        browser::CdpEvent::TargetDestroyed { target_id } => {
            if let Some(pane_id) = remove_pane_for_target(state, &target_id) {
                let _ = app.emit("preview-closed", PreviewClosedEvent { pane_id });
            }
        }
        browser::CdpEvent::Navigated { target_id, url, can_go_back, can_go_forward } => {
            if let Some(pane_id) = resolve_navigated_pane(state, browser, &target_id).await {
                let _ = app.emit(
                    "preview-navigated",
                    PreviewNavigatedEvent { pane_id, url, can_go_back, can_go_forward },
                );
            }
        }
        browser::CdpEvent::Disconnected => {
            let browser_state = app.state::<BrowserProcessState>();
            for (event_name, payload) in crash_events(state, browser_state.inner()) {
                let _ = app.emit(event_name, payload);
            }
        }
        browser::CdpEvent::GrabMessageReceived { target_id, json } => {
            // Off the drain loop: prepare_grab_selection captures a screenshot (a full CDP
            // round trip) that would otherwise stall every other pane's navigation/close
            // events until it returns. Grab messages are per-user-click and rare, so the
            // relaxed ordering between concurrent grabs is acceptable.
            let app = app.clone();
            let browser = browser.clone();
            tokio::spawn(async move {
                let state = app.state::<PreviewState>();
                if let Some((pane_id, parsed, screenshot)) =
                    prepare_grab_selection(&state, &browser, &target_id, &json).await
                {
                    grab::emit_grab_selected(&app, pane_id, parsed, screenshot);
                }
            });
        }
    }
}

// Resolves the pane owning a Navigated event's target, re-arming grab-mode first if
// the pane's PreviewEntry.armed was true: grab_overlay.js's injected
// __atelierGrabArmed resets to false on every new document, and PreviewEntry.armed
// is the Rust-held source of truth (see its doc comment) that must be re-applied
// here, or arming grab-mode then navigating silently disarms it. Split out (like
// prepare_grab_selection) so the re-arm decision is unit-testable without an
// AppHandle.
async fn resolve_navigated_pane(
    state: &PreviewState,
    browser: &Arc<dyn browser::CdpBrowser>,
    target_id: &str,
) -> Option<String> {
    let pane_id = target_id_to_pane_id(state, target_id)?;
    if lock_previews(state).get(&pane_id).is_some_and(|e| e.armed) {
        let _ = browser.set_grab_armed(target_id, true).await;
    }
    Some(pane_id)
}

// The grab arm's pre-emit composition, split out (like remove_pane_for_target) so it's
// unit-testable without an AppHandle: resolve the owning pane, parse the page-authored
// payload, then best-effort capture+crop the screenshot. Returns None — meaning "drop
// silently, no emit" — for an unknown target or an unparseable payload. A screenshot
// capture/crop failure is NOT a drop: it degrades to screenshot: None in the Some(...)
// result, matching the old WebView2 grab contract.
async fn prepare_grab_selection(
    state: &PreviewState,
    browser: &Arc<dyn browser::CdpBrowser>,
    target_id: &str,
    json: &str,
) -> Option<(String, grab::GrabMessage, Option<grab::CapturedScreenshot>)> {
    let pane_id = target_id_to_pane_id(state, target_id)?;
    // Only accept selections while armed for this pane: the binding/channel is always
    // live, so a guest page could call __atelierGrabPost directly even when disarmed.
    // PreviewEntry.armed is the Rust-held source of truth (its doc comment) — gate on it.
    if !lock_previews(state).get(&pane_id).is_some_and(|e| e.armed) {
        return None;
    }
    let parsed = grab::parse_grab_message(json)?;
    let screenshot = match browser.capture_screenshot(target_id).await {
        Ok(png) => grab::crop_to_selection(&parsed, &png),
        Err(_) => None,
    };
    Some((pane_id, parsed, screenshot))
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::browser::CdpBrowser;

    #[tokio::test]
    async fn preview_open_stores_a_preview_entry_for_the_pane_id() {
        let mock: Arc<dyn CdpBrowser> = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock));

        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();

        let map = state.0.lock().unwrap();
        assert!(map.contains_key("pane-1"));
        assert_eq!(map.get("pane-1").unwrap().armed, false);
    }

    #[tokio::test]
    async fn preview_close_removes_the_entry_and_calls_close_target() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

        preview_close_for_test(&state, &browser_state, "pane-1").await.unwrap();

        assert!(!lock_previews(&state).contains_key("pane-1"));
        assert_eq!(*mock.closed.lock().unwrap(), vec![target_id]);
    }

    #[tokio::test]
    async fn preview_close_is_a_no_op_for_an_unknown_pane_id() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));

        preview_close_for_test(&state, &browser_state, "missing").await.unwrap();

        assert!(mock.closed.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn open_target_for_test_closes_the_previous_target_when_reopening_a_pane() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        let first_target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:3000").await.unwrap();
        let second_target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

        assert_ne!(first_target_id, second_target_id);
        assert_eq!(*mock.closed.lock().unwrap(), vec![first_target_id]);
        assert_eq!(lock_previews(&state).len(), 1);
        assert_eq!(lock_previews(&state).get("pane-1").unwrap().target_id, second_target_id);
    }

    #[tokio::test]
    async fn preview_back_resolves_the_panes_target_id_and_calls_go_back() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

        preview_back_for_test(&state, &browser_state, "pane-1").await.unwrap();

        assert_eq!(*mock.went_back.lock().unwrap(), vec![target_id]);
    }

    #[tokio::test]
    async fn preview_navigate_is_a_no_op_for_an_unknown_pane_id() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        // No entry for "missing" — the real command must return Ok(()) rather than error,
        // matching the old preview_navigate's "no-op if id has no live webview" contract.
        preview_navigate_for_test(&state, &browser_state, "missing", "http://localhost:9999").await.unwrap();
        assert!(mock.navigated.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn preview_navigate_resolves_the_panes_target_id_and_calls_navigate() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

        preview_navigate_for_test(&state, &browser_state, "pane-1", "http://localhost:3000").await.unwrap();

        assert_eq!(*mock.navigated.lock().unwrap(), vec![(target_id, "http://localhost:3000".to_string())]);
    }

    #[tokio::test]
    async fn preview_forward_and_reload_resolve_the_panes_target_id() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

        preview_forward_for_test(&state, &browser_state, "pane-1").await.unwrap();
        preview_reload_for_test(&state, &browser_state, "pane-1").await.unwrap();

        assert_eq!(*mock.went_forward.lock().unwrap(), vec![target_id.clone()]);
        assert_eq!(*mock.reloaded.lock().unwrap(), vec![target_id]);
    }

    #[tokio::test]
    async fn preview_bring_to_front_resolves_the_panes_target_id_and_calls_bring_to_front() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

        preview_bring_to_front_for_test(&state, &browser_state, "pane-1").await.unwrap();

        assert_eq!(*mock.brought_to_front.lock().unwrap(), vec![target_id]);
    }

    #[tokio::test]
    async fn preview_bring_to_front_is_a_no_op_for_an_unknown_pane_id() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));

        preview_bring_to_front_for_test(&state, &browser_state, "missing").await.unwrap();

        assert!(mock.brought_to_front.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn preview_thumbnail_captures_and_wraps_the_panes_screenshot_as_a_data_url() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();

        let thumbnail = preview_thumbnail_for_test(&state, &browser_state, "pane-1").await.unwrap();

        // MockCdpBrowser::capture_screenshot returns an empty Vec — still a well-formed
        // (empty) data URL, proving the wiring rather than the PNG content.
        assert_eq!(thumbnail, Some("data:image/png;base64,".to_string()));
    }

    #[tokio::test]
    async fn preview_thumbnail_returns_none_for_an_unknown_pane_id() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));

        let thumbnail = preview_thumbnail_for_test(&state, &browser_state, "missing").await.unwrap();

        assert_eq!(thumbnail, None);
    }

    #[tokio::test]
    async fn preview_thumbnail_propagates_a_mid_poll_capture_failure() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        *mock.capture_screenshot_error.lock().unwrap() = Some("target closed".to_string());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();

        let err = preview_thumbnail_for_test(&state, &browser_state, "pane-1").await.unwrap_err();

        assert_eq!(err, "target closed");
    }

    #[tokio::test]
    async fn preview_thumbnail_returns_none_when_the_browser_is_not_launched() {
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(None);
        open_target_for_test(
            &state,
            &BrowserProcessState::new_with(Some(Arc::new(super::browser::MockCdpBrowser::default()))),
            "pane-1",
            "http://localhost:5173",
        )
        .await
        .unwrap();

        // A pane entry alone (no launched browser under this browser_state) resolves to
        // None, same as an unknown pane — browser_for's None short-circuits before ever
        // reaching capture_screenshot.
        let thumbnail = preview_thumbnail_for_test(&state, &browser_state, "pane-1").await.unwrap();

        assert_eq!(thumbnail, None);
    }

    #[tokio::test]
    async fn target_id_to_pane_id_finds_the_pane_owning_the_target() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

        assert_eq!(target_id_to_pane_id(&state, &target_id), Some("pane-1".to_string()));
    }

    #[tokio::test]
    async fn target_id_to_pane_id_returns_none_for_an_unknown_target() {
        let state = PreviewState::default();
        assert_eq!(target_id_to_pane_id(&state, "target-nope"), None);
    }

    #[tokio::test]
    async fn remove_pane_for_target_removes_the_matching_panes_entry() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        open_target_for_test(&state, &browser_state, "pane-2", "http://localhost:3000").await.unwrap();
        let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

        assert_eq!(remove_pane_for_target(&state, &target_id), Some("pane-1".to_string()));

        let map = lock_previews(&state);
        assert!(!map.contains_key("pane-1"));
        assert!(map.contains_key("pane-2"));
    }

    #[tokio::test]
    async fn remove_pane_for_target_is_a_no_op_for_an_unknown_target() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();

        assert_eq!(remove_pane_for_target(&state, "target-nope"), None);
        assert!(lock_previews(&state).contains_key("pane-1"));
    }

    // A complete, parseable grab payload mirroring grab_overlay.js's posted shape —
    // enough for prepare_grab_selection's parse step to succeed.
    const VALID_GRAB_PAYLOAD: &str = r##"{
        "type":"select","selector":"#my-id",
        "domPath":"div:nth-of-type(1)","classes":["foo"],
        "accessibility":{"role":"button","accessibleName":"Submit"},
        "computedStyles":{
            "display":"flex","position":"static","width":"10px","height":"20px",
            "margin":"0px","padding":"0px","color":"rgb(0,0,0)","backgroundColor":"rgb(255,255,255)",
            "border":"0px","borderRadius":"0px","fontFamily":"sans-serif","fontSize":"14px",
            "fontWeight":"400","lineHeight":"20px","textAlign":"left","zIndex":"auto"
        },
        "htmlSnippet":"<div>hi</div>","textSnippet":"hi","nearbyText":["before"],
        "reactComponentName":null,"reactSourceFile":null,
        "x":1.5,"y":2.5,"width":10.0,"height":20.0,"devicePixelRatio":1.0
    }"##;

    #[tokio::test]
    async fn prepare_grab_selection_resolves_pane_and_composes_for_a_valid_message() {
        let mock: Arc<dyn CdpBrowser> = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone()));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();
        preview_grab_set_armed_for_test(&state, &browser_state, "pane-1", true).await.unwrap();

        let result = prepare_grab_selection(&state, &mock, &target_id, VALID_GRAB_PAYLOAD).await;

        let (pane_id, _parsed, screenshot) = result.expect("valid message resolves to a selection");
        assert_eq!(pane_id, "pane-1");
        // MockCdpBrowser::capture_screenshot returns an empty Vec, which is not a decodable
        // PNG — build_captured_screenshot turns that into None rather than panicking.
        assert!(screenshot.is_none());
    }

    #[tokio::test]
    async fn prepare_grab_selection_drops_garbage_json() {
        let mock: Arc<dyn CdpBrowser> = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone()));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();
        preview_grab_set_armed_for_test(&state, &browser_state, "pane-1", true).await.unwrap();

        assert!(prepare_grab_selection(&state, &mock, &target_id, "not json").await.is_none());
    }

    #[tokio::test]
    async fn prepare_grab_selection_drops_selections_for_a_disarmed_pane() {
        let mock: Arc<dyn CdpBrowser> = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone()));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();
        // Pane is not armed — a guest page posting directly through the live binding must
        // produce no selection even though the payload itself is valid.
        assert!(prepare_grab_selection(&state, &mock, &target_id, VALID_GRAB_PAYLOAD).await.is_none());
    }

    #[tokio::test]
    async fn prepare_grab_selection_is_a_no_op_for_an_unknown_target() {
        let mock: Arc<dyn CdpBrowser> = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();

        assert!(prepare_grab_selection(&state, &mock, "target-nope", VALID_GRAB_PAYLOAD).await.is_none());
    }

    #[tokio::test]
    async fn preview_grab_set_armed_updates_the_entry_for_the_pane() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

        assert_eq!(lock_previews(&state).get("pane-1").unwrap().armed, false);

        preview_grab_set_armed_for_test(&state, &browser_state, "pane-1", true).await.unwrap();

        assert_eq!(lock_previews(&state).get("pane-1").unwrap().armed, true);
        assert_eq!(*mock.grab_armed.lock().unwrap(), vec![(target_id, true)]);
    }

    #[tokio::test]
    async fn resolve_navigated_pane_rearms_grab_mode_when_the_pane_was_armed() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();
        preview_grab_set_armed_for_test(&state, &browser_state, "pane-1", true).await.unwrap();
        // Clear the call recorded by arming itself so the assertion below only
        // reflects the re-arm triggered by the Navigated event.
        mock.grab_armed.lock().unwrap().clear();

        let pane_id = resolve_navigated_pane(&state, &(mock.clone() as Arc<dyn CdpBrowser>), &target_id).await;

        assert_eq!(pane_id, Some("pane-1".to_string()));
        assert_eq!(*mock.grab_armed.lock().unwrap(), vec![(target_id, true)]);
    }

    #[tokio::test]
    async fn resolve_navigated_pane_does_not_rearm_an_unarmed_pane() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        let target_id = lock_previews(&state).get("pane-1").unwrap().target_id.clone();

        let pane_id = resolve_navigated_pane(&state, &(mock.clone() as Arc<dyn CdpBrowser>), &target_id).await;

        assert_eq!(pane_id, Some("pane-1".to_string()));
        assert!(mock.grab_armed.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn preview_navigate_rejects_a_non_http_scheme_with_the_same_error_shape_as_preview_open() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();

        let err = preview_navigate_for_test(&state, &browser_state, "pane-1", "file:///etc/passwd")
            .await
            .unwrap_err();

        assert_eq!(err, "unsupported scheme 'file': only http and https are allowed");
        assert!(mock.navigated.lock().unwrap().is_empty());
    }

    // Full concurrency race (two overlapping preview_open calls both racing
    // ChromiumoxideBrowser::launch) isn't reproducible here: ensure_browser_launched
    // hardcodes ChromiumoxideBrowser::launch, which spawns a real Edge process, so it
    // can't be driven by MockCdpBrowser. This instead proves the single-flight
    // primitive itself — the actual fix — collapses concurrent initializers into one:
    // two `get_or_try_init` callers racing via `tokio::join!` still only run the
    // launch closure once and both observe the same launched instance.
    #[tokio::test]
    async fn once_cell_get_or_try_init_only_launches_once_under_concurrent_callers() {
        let cell: tokio::sync::OnceCell<Arc<dyn CdpBrowser>> = tokio::sync::OnceCell::new();
        let launch_count = std::sync::Arc::new(std::sync::atomic::AtomicU32::new(0));

        async fn launch_once<'a>(
            cell: &'a tokio::sync::OnceCell<Arc<dyn CdpBrowser>>,
            launch_count: &std::sync::Arc<std::sync::atomic::AtomicU32>,
        ) -> Result<&'a Arc<dyn CdpBrowser>, String> {
            cell.get_or_try_init(|| async {
                launch_count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                // Yield so a concurrent caller has a chance to race in while this
                // "launch" is still in flight — the exact window the TOCTOU bug
                // exploited when the old code dropped its lock before awaiting.
                tokio::task::yield_now().await;
                Ok::<_, String>(Arc::new(super::browser::MockCdpBrowser::default()) as Arc<dyn CdpBrowser>)
            })
            .await
        }

        let (a, b) = tokio::join!(launch_once(&cell, &launch_count), launch_once(&cell, &launch_count));

        assert_eq!(launch_count.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert!(Arc::ptr_eq(a.unwrap(), b.unwrap()));
    }

    #[tokio::test]
    async fn handle_browser_crash_clears_every_pane_and_resets_the_browser_slot() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        open_target_for_test(&state, &browser_state, "pane-2", "http://localhost:3000").await.unwrap();

        let mut crashed = handle_browser_crash(&state, &browser_state);
        crashed.sort();

        // Every currently-tracked pane is returned (each needs a "preview-crashed" emit)...
        assert_eq!(crashed, vec!["pane-1".to_string(), "pane-2".to_string()]);
        // ...and removed, since their targets all died with the process.
        assert!(lock_previews(&state).is_empty());
        // The slot is reset: the browser reads back as absent, so a subsequent
        // preview_open's ensure_browser_launched would run a real relaunch (not a no-op
        // against the dead OnceCell). Proven here by open_target_for_test now failing
        // with the uninitialized-slot error.
        assert!(browser_for(&browser_state).await.is_none());
        let err = open_target_for_test(&state, &browser_state, "pane-3", "http://localhost:5173")
            .await
            .unwrap_err();
        assert_eq!(err, "browser not launched");
    }

    #[tokio::test]
    async fn handle_browser_crash_is_a_no_op_returning_empty_when_no_panes_are_open() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));

        assert!(handle_browser_crash(&state, &browser_state).is_empty());
        assert!(browser_for(&browser_state).await.is_none());
    }

    // Guards the actual crash-event wiring the Disconnected arm relies on: the exact
    // "preview-crashed" event name, the camelCase `paneId` payload shape (a rename typo
    // would pass every other test), and one emit per pane that existed before the crash —
    // no more, no fewer, matching the real tracked pane_ids handle_browser_crash returned.
    #[tokio::test]
    async fn crash_events_emits_one_preview_crashed_per_tracked_pane_with_a_camelcase_paneid_payload() {
        let mock = Arc::new(super::browser::MockCdpBrowser::default());
        let state = PreviewState::default();
        let browser_state = BrowserProcessState::new_with(Some(mock.clone() as Arc<dyn CdpBrowser>));
        open_target_for_test(&state, &browser_state, "pane-1", "http://localhost:5173").await.unwrap();
        open_target_for_test(&state, &browser_state, "pane-2", "http://localhost:3000").await.unwrap();

        let mut events = crash_events(&state, &browser_state);
        events.sort_by(|a, b| a.1.pane_id.cmp(&b.1.pane_id));

        // One event per pane, every event named "preview-crashed", for exactly the panes
        // that were tracked before the crash.
        assert_eq!(events.len(), 2);
        assert!(events.iter().all(|(name, _)| *name == "preview-crashed"));
        let pane_ids: Vec<&str> = events.iter().map(|(_, p)| p.pane_id.as_str()).collect();
        assert_eq!(pane_ids, vec!["pane-1", "pane-2"]);

        // The payload the frontend listener receives must serialize with the camelCase
        // `paneId` key (via PreviewCrashedEvent's #[serde(rename_all = "camelCase")]).
        assert_eq!(
            serde_json::to_value(&events[0].1).unwrap(),
            serde_json::json!({ "paneId": "pane-1" })
        );

        // crash_events wraps handle_browser_crash, so it drains the tracked panes: a
        // second call after the "crash" yields nothing (no duplicate crashed emits).
        assert!(crash_events(&state, &browser_state).is_empty());
    }
}
