use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, WebviewBuilder, WebviewUrl};
use url::Url;

static PREVIEW_COUNTER: AtomicU64 = AtomicU64::new(0);

pub(crate) struct PreviewEntry {
    gen: u64,
    webview: tauri::Webview<tauri::Wry>,
}

pub struct PreviewState(pub Mutex<HashMap<String, PreviewEntry>>);

impl Default for PreviewState {
    fn default() -> Self {
        Self(Mutex::new(HashMap::new()))
    }
}

fn lock(
    state: &PreviewState,
) -> std::sync::MutexGuard<'_, HashMap<String, PreviewEntry>> {
    state.0.lock().unwrap_or_else(|e| e.into_inner())
}

// async required: WebView2 initialization on Windows can deadlock when called synchronously from a command handler
#[tauri::command]
pub async fn preview_open(
    app: AppHandle,
    state: State<'_, PreviewState>,
    id: String,
    url: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    gen: u64,
    visible: bool,
) -> Result<(), String> {
    let parsed = Url::parse(&url).map_err(|e| e.to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(format!(
            "unsupported scheme '{}': only http and https are allowed",
            parsed.scheme()
        ));
    }
    let window = app
        .get_window("main")
        .ok_or_else(|| "main window not found".to_string())?;

    // WebView2 shares one browser process per user-data folder, and silently fails
    // to attach a controller when a second environment is created with different
    // browser arguments: add_child still reports success, but the child stays an
    // empty input-swallowing host that also leaks its HWND on close. Mirror the
    // main window's configured args so the environments always match.
    let main_args = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .and_then(|w| w.additional_browser_args.clone());

    let label = format!("preview-{id}-{}", PREVIEW_COUNTER.fetch_add(1, Ordering::Relaxed));
    let mut builder = WebviewBuilder::new(label, WebviewUrl::External(parsed));
    if let Some(args) = &main_args {
        builder = builder.additional_browser_args(args);
    }

    // Hold the lock across evict + add_child + insert (no awaits, and the main
    // thread never takes this lock, so blocking here is safe): two concurrent
    // opens for the same id could otherwise interleave, and the loser's insert
    // would replace the winner's entry — orphaning a live webview that nothing
    // can ever close.
    let mut map = lock(&state);
    if map.get(&id).is_some_and(|e| e.gen > gen) {
        // A newer open already won. Opening anyway would evict its webview, and
        // this stale webview would then be closed by its own effect cleanup,
        // leaving the pane blank.
        return Ok(());
    }
    // Evict any previous webview for this id: if cleanup fired preview_close before
    // this open's insert, the close was a no-op (map was empty); this removes any
    // webview left from that window.
    if let Some(existing) = map.remove(&id) {
        let _ = existing.webview.close();
    }

    let webview = window
        .add_child(
            builder,
            tauri::LogicalPosition::new(x, y),
            tauri::LogicalSize::new(w, h),
        )
        .map_err(|e| e.to_string())?;

    // add_child shows the webview immediately; hide it before returning so a pane
    // opened for a hidden workspace never paints over the active one. Insert first
    // so a failed hide still leaves the webview tracked and reachable for cleanup.
    map.insert(id.clone(), PreviewEntry { gen, webview });
    if !visible {
        map.get(&id).unwrap().webview.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// async required: see preview_open — set_position/set_size dispatch to the main
// thread and would deadlock if this command already ran there synchronously.
#[tauri::command]
pub async fn preview_resize(
    state: State<'_, PreviewState>,
    id: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    gen: u64,
) -> Result<(), String> {
    if let Some(entry) = lock(&state).get(&id) {
        if entry.gen == gen {
            entry.webview
                .set_position(tauri::LogicalPosition::new(x, y))
                .map_err(|e| e.to_string())?;
            entry.webview
                .set_size(tauri::LogicalSize::new(w, h))
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

// async required: see preview_open — webview.hide()/show() dispatch to the main
// thread and would deadlock if this command already ran there synchronously.
#[tauri::command]
pub async fn preview_set_visible(
    state: State<'_, PreviewState>,
    id: String,
    visible: bool,
    gen: u64,
) -> Result<(), String> {
    if let Some(entry) = lock(&state).get(&id) {
        if entry.gen == gen {
            if visible { entry.webview.show() } else { entry.webview.hide() }
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

// async required: see preview_open — webview.close() dispatches to the main
// thread and would deadlock if this command already ran there synchronously.
#[tauri::command]
pub async fn preview_close(state: State<'_, PreviewState>, id: String, gen: u64) -> Result<(), String> {
    let mut map = lock(&state);
    if map.get(&id).map_or(false, |e| e.gen == gen) {
        if let Some(entry) = map.remove(&id) {
            let _ = entry.webview.close();
        }
    }
    Ok(())
}
