use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, WebviewBuilder, WebviewUrl};
use url::Url;

static PREVIEW_COUNTER: AtomicU64 = AtomicU64::new(0);

pub struct PreviewState(pub Mutex<HashMap<String, tauri::Webview<tauri::Wry>>>);

impl Default for PreviewState {
    fn default() -> Self {
        Self(Mutex::new(HashMap::new()))
    }
}

fn lock(
    state: &PreviewState,
) -> std::sync::MutexGuard<'_, HashMap<String, tauri::Webview<tauri::Wry>>> {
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

    if let Some(existing) = lock(&state).remove(&id) {
        let _ = existing.close();
    }

    let label = format!("preview-{id}-{}", PREVIEW_COUNTER.fetch_add(1, Ordering::Relaxed));
    let webview = window
        .add_child(
            WebviewBuilder::new(label, WebviewUrl::External(parsed)),
            tauri::LogicalPosition::new(x, y),
            tauri::LogicalSize::new(w, h),
        )
        .map_err(|e| e.to_string())?;

    lock(&state).insert(id, webview);
    Ok(())
}

#[tauri::command]
pub fn preview_resize(
    state: State<'_, PreviewState>,
    id: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
) -> Result<(), String> {
    if let Some(webview) = lock(&state).get(&id) {
        webview
            .set_position(tauri::LogicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
        webview
            .set_size(tauri::LogicalSize::new(w, h))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn preview_close(state: State<'_, PreviewState>, id: String) -> Result<(), String> {
    if let Some(webview) = lock(&state).remove(&id) {
        let _ = webview.close();
    }
    Ok(())
}
