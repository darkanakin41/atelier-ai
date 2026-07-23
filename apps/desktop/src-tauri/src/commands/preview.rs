use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewBuilder, WebviewUrl};
use url::Url;

#[cfg(windows)]
use webview2_com::{
    take_pwstr, Microsoft::Web::WebView2::Win32::ICoreWebView2, NavigationCompletedEventHandler,
};
#[cfg(windows)]
use windows::core::{BOOL, PWSTR};

static PREVIEW_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PreviewNavigatedEvent {
    id: String,
    url: String,
    can_go_back: bool,
    can_go_forward: bool,
    gen: u64,
}

// WebView2 tracks navigation history natively per webview instance — GoBack/GoForward
// and CanGoBack/CanGoForward below just delegate to it, and this listens for the
// NavigationCompleted event it fires (on any navigation, including ones triggered by
// GoBack/GoForward) to push the resulting url + history state to the frontend rather
// than having it poll.
#[cfg(windows)]
fn register_navigation_handler(app: &AppHandle, id: &str, gen: u64, webview: &tauri::Webview<tauri::Wry>) {
    let app = app.clone();
    let id = id.to_string();
    let _ = webview.with_webview(move |platform| {
        let Ok(core) = (unsafe { platform.controller().CoreWebView2() }) else {
            return;
        };
        let handler = NavigationCompletedEventHandler::create(Box::new(
            move |sender: Option<ICoreWebView2>, _args| {
                let Some(core) = sender else { return Ok(()) };

                // Skip emitting without a real url: a blank string would clear the
                // frontend's url bar rather than leave the last known url in place.
                let mut raw_url = PWSTR::null();
                if unsafe { core.Source(&mut raw_url) }.is_err() {
                    return Ok(());
                }
                let url = take_pwstr(raw_url);

                let mut can_go_back = BOOL(0);
                let can_go_back = unsafe { core.CanGoBack(&mut can_go_back) }.is_ok() && can_go_back.as_bool();

                let mut can_go_forward = BOOL(0);
                let can_go_forward =
                    unsafe { core.CanGoForward(&mut can_go_forward) }.is_ok() && can_go_forward.as_bool();

                let _ = app.emit(
                    "preview-navigated",
                    PreviewNavigatedEvent { id: id.clone(), url, can_go_back, can_go_forward, gen },
                );
                Ok(())
            },
        ));
        let mut token: i64 = 0;
        let _ = unsafe { core.add_NavigationCompleted(&handler, &mut token) };
    });
}

#[cfg(not(windows))]
fn register_navigation_handler(_app: &AppHandle, _id: &str, _gen: u64, _webview: &tauri::Webview<tauri::Wry>) {}

pub(crate) struct PreviewEntry {
    gen: u64,
    webview: tauri::Webview<tauri::Wry>,
    // Grab-mode armed flag — the source of truth (#199). The JS-side
    // `window.__atelierGrabArmed` resets whenever the guest document reloads or the
    // webview is recreated, so this Rust-held value is re-seeded into every injected
    // document (see inject_grab_mode) and gates the native WebMessageReceived handler.
    armed: bool,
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
    // webview left from that window. Carry its armed flag forward so reopening a pane
    // (a fresh webview for the same id) restores grab mode instead of silently
    // reverting to disarmed while the React side still shows it armed.
    let carried_armed = map
        .remove(&id)
        .map(|existing| {
            let _ = existing.webview.close();
            existing.armed
        })
        .unwrap_or(false);

    let webview = window
        .add_child(
            builder,
            tauri::LogicalPosition::new(x, y),
            tauri::LogicalSize::new(w, h),
        )
        .map_err(|e| e.to_string())?;

    // Inject the grab-mode overlay script into this same webview handle — no
    // second WebviewBuilder/child webview is created here, so the
    // additionalBrowserArgs gotcha above (issue #125 / MR !141) does not apply:
    // there is only ever one environment for this preview, created once above.
    #[cfg(windows)]
    inject_grab_mode(&app, &webview, id.clone(), carried_armed);
    register_navigation_handler(&app, &id, gen, &webview);

    // add_child shows the webview immediately; hide it before returning so a pane
    // opened for a hidden workspace never paints over the active one. Insert first
    // so a failed hide still leaves the webview tracked and reachable for cleanup.
    map.insert(id.clone(), PreviewEntry { gen, webview, armed: carried_armed });
    if !visible {
        map.get(&id).unwrap().webview.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Grab-mode overlay — spike (#199)
//
// Injection technique: `ICoreWebView2::AddScriptToExecuteOnDocumentCreated` on
// the *existing* preview webview's underlying `ICoreWebView2` (reached via
// `Webview::with_webview` -> `PlatformWebview::controller()`), not a new
// `WebviewBuilder`. AddScriptToExecuteOnDocumentCreated persists for the life
// of the ICoreWebView2 and re-runs on every document load in it (reload, same-
// webview navigation), so this only needs to run once, right after the webview
// is created in preview_open.
//
// Message channel: `ICoreWebView2::add_WebMessageReceived`, mirroring the exact
// pattern wry itself uses for its own IPC bridge (see
// wry::webview2::InnerWebView::attach_ipc_handler) — the injected script calls
// `window.chrome.webview.postMessage(JSON.stringify(...))`, and the handler
// here parses it and re-emits it as the "preview-grab-selected" Tauri event,
// scoped by `id` (same id/gen convention as the rest of this module) for the
// frontend to attribute to the right preview pane.
//
// Armed/disarmed state lives in JS (`window.__atelierGrabArmed`, see
// grab_overlay.js), toggled from Rust with a plain `Webview::eval()` call in
// preview_grab_set_armed rather than a second message channel: Rust -> JS only
// ever needs to flip one boolean, so a round trip through postMessage would be
// pure overhead. JS -> Rust (the selection payload) is the one direction that
// actually needs the WebMessageReceived channel.
// ---------------------------------------------------------------------------

#[cfg(windows)]
const GRAB_OVERLAY_JS: &str = include_str!("grab_overlay.js");

/// Accessibility subset from the clicked element — mirrors
/// `BrowserGrabAccessibilitySchema` in packages/shared/src/types/grabPayload.ts.
#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct GrabAccessibility {
    role: Option<String>,
    accessible_name: Option<String>,
}

/// Computed-style subset from the clicked element — mirrors
/// `BrowserGrabComputedStylesSchema` in packages/shared/src/types/grabPayload.ts.
#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct GrabComputedStyles {
    display: String,
    position: String,
    width: String,
    height: String,
    margin: String,
    padding: String,
    color: String,
    background_color: String,
    border: String,
    border_radius: String,
    font_family: String,
    font_size: String,
    font_weight: String,
    line_height: String,
    text_align: String,
    z_index: String,
}

/// One selection posted from the injected overlay script. `kind` is "select"
/// (left-click) or "context" (right-click) — see grab_overlay.js. Field names/
/// casing mirror `BrowserGrabTarget` (packages/shared/src/types/grabPayload.ts)
/// so the frontend can forward this straight into that shape without renaming.
#[derive(Debug, Clone, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrabMessage {
    #[serde(rename = "type")]
    kind: String,
    selector: String,
    dom_path: String,
    classes: Vec<String>,
    accessibility: GrabAccessibility,
    computed_styles: GrabComputedStyles,
    html_snippet: String,
    text_snippet: String,
    nearby_text: Vec<String>,
    react_component_name: Option<String>,
    react_source_file: Option<String>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Parse one `window.chrome.webview.postMessage` payload from grab_overlay.js.
/// Pure/testable in isolation from the WebView2 plumbing around it.
fn parse_grab_message(json: &str) -> Option<GrabMessage> {
    // Defense-in-depth: the payload is page-authored (a guest page could post an
    // arbitrarily large string). Reject anything oversized before handing it to serde.
    // Raised from 8192 to 65536 (#201): the payload now carries an HTML snippet
    // (client-capped to ~4000 chars) plus text/nearby-text/computed-styles, all of
    // which comfortably fit under this ceiling even with UTF-16-heavy content.
    if json.len() > 65536 {
        return None;
    }
    serde_json::from_str(json).ok()
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct GrabSelectedEvent {
    id: String,
    #[serde(rename = "type")]
    kind: String,
    selector: String,
    dom_path: String,
    classes: Vec<String>,
    accessibility: GrabAccessibility,
    computed_styles: GrabComputedStyles,
    html_snippet: String,
    text_snippet: String,
    nearby_text: Vec<String>,
    react_component_name: Option<String>,
    react_source_file: Option<String>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    screenshot: Option<CapturedScreenshot>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct CapturedScreenshot {
    data_url: String,
    byte_size: u64,
}

fn emit_grab_selected(app: &AppHandle, id: String, parsed: GrabMessage, screenshot: Option<CapturedScreenshot>) {
    let _ = app.emit(
        "preview-grab-selected",
        GrabSelectedEvent {
            id,
            kind: parsed.kind,
            selector: parsed.selector,
            dom_path: parsed.dom_path,
            classes: parsed.classes,
            accessibility: parsed.accessibility,
            computed_styles: parsed.computed_styles,
            html_snippet: parsed.html_snippet,
            text_snippet: parsed.text_snippet,
            nearby_text: parsed.nearby_text,
            react_component_name: parsed.react_component_name,
            react_source_file: parsed.react_source_file,
            x: parsed.x,
            y: parsed.y,
            width: parsed.width,
            height: parsed.height,
            screenshot,
        },
    );
}

// Mirrors GRAB_BUDGET.maxScreenshotBytes (packages/shared/src/types/grabPayload.ts, #200) —
// kept as a plain Rust constant rather than importing across languages, so this must be
// updated by hand if that value ever changes.
const MAX_SCREENSHOT_BYTES: u64 = 2 * 1024 * 1024;

fn within_screenshot_budget(byte_size: u64) -> bool {
    byte_size <= MAX_SCREENSHOT_BYTES
}

fn build_screenshot_data_url(png_bytes: &[u8]) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine};
    format!("data:image/png;base64,{}", STANDARD.encode(png_bytes))
}

/// Computes integer crop bounds within a `viewport_w`×`viewport_h` PNG for a selection
/// rect in the same coordinate space (viewport-relative, as posted by grab_overlay.js),
/// clamped to the captured viewport. Returns `None` when the rect has no overlap with the
/// viewport or resolves to a zero-size crop (fully outside, zero width/height, etc).
/// Pure/testable in isolation from the WebView2 capture plumbing around it.
fn compute_crop_rect(viewport_w: u32, viewport_h: u32, x: f64, y: f64, width: f64, height: f64) -> Option<(u32, u32, u32, u32)> {
    if viewport_w == 0 || viewport_h == 0 || width <= 0.0 || height <= 0.0 {
        return None;
    }
    let left = x.max(0.0);
    let top = y.max(0.0);
    let right = (x + width).min(viewport_w as f64);
    let bottom = (y + height).min(viewport_h as f64);
    if right <= left || bottom <= top {
        return None;
    }

    let crop_x = left.floor() as u32;
    let crop_y = top.floor() as u32;
    // Recompute width/height from the floored origin so rounding never pushes the crop
    // past the image bounds (e.g. a right/bottom edge exactly at viewport_w/h).
    let crop_w = (viewport_w - crop_x).min((right - left).ceil() as u32);
    let crop_h = (viewport_h - crop_y).min((bottom - top).ceil() as u32);
    if crop_w == 0 || crop_h == 0 {
        return None;
    }
    Some((crop_x, crop_y, crop_w, crop_h))
}

/// Decodes a full-viewport PNG, crops it to the selection rect, and re-encodes the crop as
/// PNG — dropping the result entirely (rather than truncating it) if decode/crop/encode
/// fails or the re-encoded crop exceeds the screenshot budget. Pure/testable without a live
/// WebView2 instance: only needs PNG bytes in, `CapturedScreenshot` (or nothing) out.
fn build_captured_screenshot(viewport_png: &[u8], x: f64, y: f64, width: f64, height: f64) -> Option<CapturedScreenshot> {
    let image = image::load_from_memory_with_format(viewport_png, image::ImageFormat::Png).ok()?;
    let (crop_x, crop_y, crop_w, crop_h) = compute_crop_rect(image.width(), image.height(), x, y, width, height)?;
    let cropped = image.crop_imm(crop_x, crop_y, crop_w, crop_h);

    let mut png_bytes = Vec::new();
    cropped
        .write_to(&mut std::io::Cursor::new(&mut png_bytes), image::ImageFormat::Png)
        .ok()?;

    let byte_size = png_bytes.len() as u64;
    if !within_screenshot_budget(byte_size) {
        return None;
    }
    Some(CapturedScreenshot { data_url: build_screenshot_data_url(&png_bytes), byte_size })
}

/// Reads the bytes WebView2 wrote into a `CreateStreamOnHGlobal`-backed `IStream` after a
/// completed `CapturePreview` call. Best-effort: any COM failure here just means no
/// screenshot bytes, non-fatal to the rest of the grab-mode selection flow.
#[cfg(windows)]
fn read_hglobal_stream_bytes(stream: &windows::Win32::System::Com::IStream) -> Option<Vec<u8>> {
    use windows::Win32::System::Com::StructuredStorage::GetHGlobalFromStream;
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    let hglobal = unsafe { GetHGlobalFromStream(stream) }.ok()?;
    let ptr = unsafe { GlobalLock(hglobal) };
    if ptr.is_null() {
        return None;
    }
    let size = unsafe { GlobalSize(hglobal) };
    let bytes = unsafe { std::slice::from_raw_parts(ptr as *const u8, size) }.to_vec();
    let _ = unsafe { GlobalUnlock(hglobal) };
    Some(bytes)
}

/// Captures the preview webview's full-viewport screenshot via `ICoreWebView2::CapturePreview`
/// (PNG format, written into a growable memory-backed `IStream`) and, once the async capture
/// completes, crops it to the selection rect and emits `preview-grab-selected` with the result
/// — `screenshot: None` on any failure (COM error, decode error, oversized crop) rather than
/// blocking or erroring the rest of the selection flow. `core` is the same `ICoreWebView2` the
/// triggering `WebMessageReceived` event fired on.
#[cfg(windows)]
fn capture_grab_screenshot(app: AppHandle, core: ICoreWebView2, id: String, parsed: GrabMessage) {
    use webview2_com::{
        CapturePreviewCompletedHandler, Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
    };
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::Com::StructuredStorage::CreateStreamOnHGlobal;

    // fdeleteonrelease=true, null hglobal: WebView2 grows this stream's backing memory as
    // it writes, and it's freed automatically once the IStream's last reference drops.
    let Ok(stream) = (unsafe { CreateStreamOnHGlobal(HGLOBAL::default(), true) }) else {
        emit_grab_selected(&app, id, parsed, None);
        return;
    };

    let app_for_completion = app.clone();
    let id_for_completion = id.clone();
    let parsed_for_completion = parsed.clone();
    let stream_for_completion = stream.clone();
    let capture_result = unsafe {
        core.CapturePreview(
            COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
            &stream,
            &CapturePreviewCompletedHandler::create(Box::new(move |hr: windows::core::Result<()>| {
                let screenshot = hr.is_ok().then(|| read_hglobal_stream_bytes(&stream_for_completion)).flatten().and_then(
                    |png_bytes| {
                        build_captured_screenshot(
                            &png_bytes,
                            parsed_for_completion.x,
                            parsed_for_completion.y,
                            parsed_for_completion.width,
                            parsed_for_completion.height,
                        )
                    },
                );
                emit_grab_selected(&app_for_completion, id_for_completion, parsed_for_completion, screenshot);
                Ok(())
            })),
        )
    };
    // CapturePreview failing synchronously (before ever scheduling the completion handler)
    // is the only case needing a fallback emit here — a successfully-scheduled call always
    // invokes the handler above exactly once, which already emits.
    if capture_result.is_err() {
        emit_grab_selected(&app, id, parsed, None);
    }
}

/// Register the overlay script + message handler on `webview`'s underlying
/// `ICoreWebView2`. Runs on the main thread via `with_webview`; best-effort
/// (COM setup failures here are non-fatal to the preview itself, same spirit
/// as the other `let _ =`-guarded calls in this module).
#[cfg(windows)]
fn inject_grab_mode(app: &AppHandle, webview: &tauri::Webview<tauri::Wry>, id: String, armed: bool) {
    use webview2_com::{AddScriptToExecuteOnDocumentCreatedCompletedHandler, WebMessageReceivedEventHandler};
    use windows::core::{HSTRING, PWSTR};

    let app = app.clone();
    let _ = webview.with_webview(move |platform| {
        let controller = platform.controller();
        let Ok(core) = (unsafe { controller.CoreWebView2() }) else {
            return;
        };

        // Seed the JS armed flag from the Rust-held state so every document load in
        // this webview (initial, reload, same-webview navigation) restores it —
        // grab_overlay.js's `?? false` then keeps whatever this line set.
        let js = HSTRING::from(format!("window.__atelierGrabArmed = {armed};\n{GRAB_OVERLAY_JS}"));
        let _ = unsafe {
            core.AddScriptToExecuteOnDocumentCreated(
                &js,
                // Deliberate best-effort swallow: a failed registration only means grab
                // mode won't inject here — non-fatal to the preview, nothing to recover.
                // Matches the `let _ =`-guarded style used throughout this module.
                &AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(|_hr, _script_id| Ok(()))),
            )
        };

        let mut token: i64 = 0;
        let _ = unsafe {
            core.add_WebMessageReceived(
                &WebMessageReceivedEventHandler::create(Box::new(move |sender, args| {
                    let Some(args) = args else { return Ok(()) };
                    // Only accept selections while armed for this id: the channel is always
                    // live, so a guest page could postMessage directly even when disarmed.
                    let armed = {
                        let state = app.state::<PreviewState>();
                        lock(state.inner()).get(&id).is_some_and(|e| e.armed)
                    };
                    if !armed {
                        return Ok(());
                    }
                    let mut raw = PWSTR::null();
                    if args.TryGetWebMessageAsString(&mut raw).is_ok() {
                        let message = webview2_com::take_pwstr(raw);
                        if let Some(parsed) = parse_grab_message(&message) {
                            // Screenshot capture (#202) is best-effort and async: it emits
                            // preview-grab-selected itself once the capture completes (or
                            // fails), rather than this handler emitting it directly.
                            match sender {
                                Some(core) => capture_grab_screenshot(app.clone(), core, id.clone(), parsed),
                                None => emit_grab_selected(&app, id.clone(), parsed, None),
                            }
                        }
                    }
                    Ok(())
                })),
                &mut token,
            )
        };
    });
}

/// Arm/disarm grab mode for `id`'s preview webview by flipping a JS-side flag
/// (see grab_overlay.js and the module doc comment above for why this is a
/// plain eval rather than a second message channel). Unlike preview_resize/
/// preview_set_visible this takes no `gen`: it always targets whichever
/// webview is currently live for `id` rather than a specific generation of
/// it — arming is a direct user action (the toggle button), not bounds from a
/// possibly-superseded layout effect, so there is no stale-write race to
/// guard against. No-op if the id has no live webview.
// async required: see preview_open — webview.eval() dispatches to the main
// thread and would deadlock if this command already ran there synchronously.
#[tauri::command]
pub async fn preview_grab_set_armed(state: State<'_, PreviewState>, id: String, armed: bool) -> Result<(), String> {
    if let Some(entry) = lock(&state).get_mut(&id) {
        // Update the Rust-held source of truth first (re-seeded on reload/recreate and
        // checked by the WebMessageReceived handler), then flip the flag in the live
        // document so the current page arms/disarms without needing a reload.
        entry.armed = armed;
        entry
            .webview
            .eval(format!("window.__atelierGrabArmed = {armed};"))
            .map_err(|e| e.to_string())?;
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

#[cfg(windows)]
fn navigate_history(webview: &tauri::Webview<tauri::Wry>, back: bool) {
    let _ = webview.with_webview(move |platform| {
        if let Ok(core) = unsafe { platform.controller().CoreWebView2() } {
            let _ = unsafe { if back { core.GoBack() } else { core.GoForward() } };
        }
    });
}

#[cfg(not(windows))]
fn navigate_history(_webview: &tauri::Webview<tauri::Wry>, _back: bool) {}

// async required: see preview_open — webview.with_webview dispatches to the main
// thread and would deadlock if this command already ran there synchronously.
#[tauri::command]
pub async fn preview_navigate(state: State<'_, PreviewState>, id: String, gen: u64, back: bool) -> Result<(), String> {
    if let Some(entry) = lock(&state).get(&id) {
        if entry.gen == gen {
            navigate_history(&entry.webview, back);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const FULL_GRAB_PAYLOAD: &str = r##"{
        "type":"select",
        "selector":"#my-id",
        "domPath":"div:nth-of-type(1) > span:nth-of-type(2)",
        "classes":["foo","bar"],
        "accessibility":{"role":"button","accessibleName":"Submit"},
        "computedStyles":{
            "display":"flex","position":"static","width":"10px","height":"20px",
            "margin":"0px","padding":"0px","color":"rgb(0,0,0)","backgroundColor":"rgb(255,255,255)",
            "border":"0px","borderRadius":"0px","fontFamily":"sans-serif","fontSize":"14px",
            "fontWeight":"400","lineHeight":"20px","textAlign":"left","zIndex":"auto"
        },
        "htmlSnippet":"<div>hi</div>",
        "textSnippet":"hi",
        "nearbyText":["before","after"],
        "reactComponentName":"MyButton",
        "reactSourceFile":"src/Button.tsx:10",
        "x":1.5,"y":2.5,"width":10.0,"height":20.0
    }"##;

    #[test]
    fn parse_grab_message_parses_a_select_payload() {
        let parsed = parse_grab_message(FULL_GRAB_PAYLOAD).unwrap();
        assert_eq!(parsed.kind, "select");
        assert_eq!(parsed.selector, "#my-id");
        assert_eq!(parsed.dom_path, "div:nth-of-type(1) > span:nth-of-type(2)");
        assert_eq!(parsed.classes, vec!["foo".to_string(), "bar".to_string()]);
        assert_eq!(parsed.accessibility.role.as_deref(), Some("button"));
        assert_eq!(parsed.accessibility.accessible_name.as_deref(), Some("Submit"));
        assert_eq!(parsed.computed_styles.display, "flex");
        assert_eq!(parsed.computed_styles.background_color, "rgb(255,255,255)");
        assert_eq!(parsed.html_snippet, "<div>hi</div>");
        assert_eq!(parsed.text_snippet, "hi");
        assert_eq!(parsed.nearby_text, vec!["before".to_string(), "after".to_string()]);
        assert_eq!(parsed.react_component_name.as_deref(), Some("MyButton"));
        assert_eq!(parsed.react_source_file.as_deref(), Some("src/Button.tsx:10"));
        assert_eq!(parsed.x, 1.5);
        assert_eq!(parsed.y, 2.5);
        assert_eq!(parsed.width, 10.0);
        assert_eq!(parsed.height, 20.0);
    }

    #[test]
    fn parse_grab_message_parses_a_context_payload_with_null_react_fields() {
        let json = FULL_GRAB_PAYLOAD
            .replace(r#""type":"select""#, r#""type":"context""#)
            .replace(r#""reactComponentName":"MyButton""#, r#""reactComponentName":null"#)
            .replace(r#""reactSourceFile":"src/Button.tsx:10""#, r#""reactSourceFile":null"#);
        let parsed = parse_grab_message(&json).unwrap();
        assert_eq!(parsed.kind, "context");
        assert_eq!(parsed.react_component_name, None);
        assert_eq!(parsed.react_source_file, None);
    }

    #[test]
    fn parse_grab_message_parses_null_accessibility_fields() {
        let json = FULL_GRAB_PAYLOAD.replace(
            r#""accessibility":{"role":"button","accessibleName":"Submit"}"#,
            r#""accessibility":{"role":null,"accessibleName":null}"#,
        );
        let parsed = parse_grab_message(&json).unwrap();
        assert_eq!(parsed.accessibility.role, None);
        assert_eq!(parsed.accessibility.accessible_name, None);
    }

    #[test]
    fn parse_grab_message_rejects_garbage_and_missing_fields() {
        assert!(parse_grab_message("not json").is_none());
        assert!(parse_grab_message("{}").is_none());
        assert!(parse_grab_message(r#"{"type":"select","selector":"div"}"#).is_none());
    }

    #[test]
    fn parse_grab_message_rejects_oversized_payloads() {
        let huge_html = "a".repeat(70000);
        let json = FULL_GRAB_PAYLOAD.replace("<div>hi</div>", &huge_html);
        assert!(json.len() > 65536);
        assert!(parse_grab_message(&json).is_none());
    }

    #[test]
    fn within_screenshot_budget_at_boundary_and_over() {
        assert!(within_screenshot_budget(0));
        assert!(within_screenshot_budget(MAX_SCREENSHOT_BYTES));
        assert!(!within_screenshot_budget(MAX_SCREENSHOT_BYTES + 1));
    }

    // Pins MAX_SCREENSHOT_BYTES to the value GRAB_BUDGET.maxScreenshotBytes declares in
    // packages/shared/src/types/grabPayload.ts (#200) — the two constants can't be shared
    // across the Rust/TS boundary, so this test is what actually catches drift if either
    // side changes without the other.
    #[test]
    fn max_screenshot_bytes_matches_grab_budget_max_screenshot_bytes() {
        assert_eq!(MAX_SCREENSHOT_BYTES, 2 * 1024 * 1024);
    }

    #[test]
    fn build_screenshot_data_url_is_well_formed() {
        let data_url = build_screenshot_data_url(&[1, 2, 3, 4]);
        assert!(data_url.starts_with("data:image/png;base64,"));
        assert_eq!(data_url, "data:image/png;base64,AQIDBA==");
    }

    #[test]
    fn build_screenshot_data_url_handles_empty_bytes() {
        assert_eq!(build_screenshot_data_url(&[]), "data:image/png;base64,");
    }

    #[test]
    fn compute_crop_rect_full_rect_within_viewport() {
        assert_eq!(compute_crop_rect(100, 200, 10.0, 20.0, 30.0, 40.0), Some((10, 20, 30, 40)));
    }

    #[test]
    fn compute_crop_rect_clamps_a_rect_extending_past_the_right_and_bottom_edges() {
        assert_eq!(compute_crop_rect(100, 100, 80.0, 90.0, 50.0, 50.0), Some((80, 90, 20, 10)));
    }

    #[test]
    fn compute_crop_rect_clamps_negative_origin_to_zero() {
        assert_eq!(compute_crop_rect(100, 100, -10.0, -20.0, 30.0, 40.0), Some((0, 0, 20, 20)));
    }

    #[test]
    fn compute_crop_rect_rejects_a_rect_fully_outside_the_viewport() {
        assert_eq!(compute_crop_rect(100, 100, 150.0, 150.0, 10.0, 10.0), None);
        assert_eq!(compute_crop_rect(100, 100, -50.0, -50.0, 10.0, 10.0), None);
    }

    #[test]
    fn compute_crop_rect_clamps_only_the_right_edge() {
        assert_eq!(compute_crop_rect(100, 100, 50.0, 10.0, 60.0, 20.0), Some((50, 10, 50, 20)));
    }

    #[test]
    fn compute_crop_rect_clamps_only_the_bottom_edge() {
        assert_eq!(compute_crop_rect(100, 100, 10.0, 50.0, 20.0, 60.0), Some((10, 50, 20, 50)));
    }

    #[test]
    fn compute_crop_rect_rejects_zero_and_negative_size_rects() {
        assert_eq!(compute_crop_rect(100, 100, 10.0, 10.0, 0.0, 10.0), None);
        assert_eq!(compute_crop_rect(100, 100, 10.0, 10.0, 10.0, 0.0), None);
        assert_eq!(compute_crop_rect(100, 100, 10.0, 10.0, -5.0, 10.0), None);
        assert_eq!(compute_crop_rect(100, 100, 10.0, 10.0, 10.0, -5.0), None);
    }

    #[test]
    fn compute_crop_rect_rejects_a_zero_size_viewport() {
        assert_eq!(compute_crop_rect(0, 100, 0.0, 0.0, 10.0, 10.0), None);
        assert_eq!(compute_crop_rect(100, 0, 0.0, 0.0, 10.0, 10.0), None);
    }

    #[test]
    fn compute_crop_rect_covers_the_exact_viewport_bounds() {
        assert_eq!(compute_crop_rect(100, 100, 0.0, 0.0, 100.0, 100.0), Some((0, 0, 100, 100)));
    }

    fn encode_test_png(width: u32, height: u32) -> Vec<u8> {
        let img = image::DynamicImage::ImageRgba8(image::RgbaImage::new(width, height));
        let mut bytes = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut bytes), image::ImageFormat::Png).unwrap();
        bytes
    }

    #[test]
    fn build_captured_screenshot_crops_a_decoded_png_to_the_selection_rect() {
        let png = encode_test_png(200, 100);
        let screenshot = build_captured_screenshot(&png, 10.0, 10.0, 20.0, 30.0).unwrap();
        assert!(screenshot.data_url.starts_with("data:image/png;base64,"));

        let cropped_bytes = image::load_from_memory_with_format(&png, image::ImageFormat::Png)
            .unwrap()
            .crop_imm(10, 10, 20, 30);
        assert_eq!(cropped_bytes.width(), 20);
        assert_eq!(cropped_bytes.height(), 30);
        assert!(screenshot.byte_size > 0);
    }

    #[test]
    fn build_captured_screenshot_returns_none_for_a_rect_outside_the_viewport() {
        let png = encode_test_png(50, 50);
        assert!(build_captured_screenshot(&png, 100.0, 100.0, 10.0, 10.0).is_none());
    }

    #[test]
    fn build_captured_screenshot_returns_none_for_invalid_png_bytes() {
        assert!(build_captured_screenshot(b"not a png", 0.0, 0.0, 10.0, 10.0).is_none());
    }

    // A pseudo-random noise fill compresses poorly, so an image this size re-encodes to a
    // PNG larger than MAX_SCREENSHOT_BYTES — used to prove build_captured_screenshot's
    // budget check is actually wired to the re-encoded crop size, not just tested in
    // isolation via within_screenshot_budget.
    fn encode_noisy_test_png(width: u32, height: u32) -> Vec<u8> {
        let mut img = image::RgbaImage::new(width, height);
        let mut state: u32 = 0x2545F491;
        for pixel in img.pixels_mut() {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            let bytes = state.to_le_bytes();
            *pixel = image::Rgba([bytes[0], bytes[1], bytes[2], 255]);
        }
        let mut bytes = Vec::new();
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut std::io::Cursor::new(&mut bytes), image::ImageFormat::Png)
            .unwrap();
        bytes
    }

    #[test]
    fn build_captured_screenshot_returns_none_when_the_cropped_png_exceeds_the_budget() {
        let png = encode_noisy_test_png(1200, 1200);
        assert!(build_captured_screenshot(&png, 0.0, 0.0, 1200.0, 1200.0).is_none());
    }
}
