// The tray is the only way back into a hidden window (see lib.rs), so it
// needs its own passive signal for "a session needs you" (blocked or
// unread) rather than relying on the (invisible) main window's chip — see
// issue #258.

use serde::{Deserialize, Serialize};
use tauri::{
    image::Image,
    menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIcon,
    AppHandle, Emitter, Manager, Wry,
};

use crate::show_main_window;

const MAX_MENU_ENTRIES: usize = 10;
const MAX_LABEL_LEN: usize = 60;
const BADGE_RED: [u8; 4] = [220, 38, 38, 255];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttentionSessionSummary {
    pub workspace_id: String,
    pub session_id: String,
    pub label: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FocusSessionPayload {
    workspace_id: String,
    session_id: String,
}

// Holds the tray built in lib.rs's setup() so later commands can update its
// icon/menu/tooltip without rebuilding the tray itself.
pub struct TrayHandle(pub TrayIcon<Wry>);

// Paints a solid `color` circle of `radius` centered at (`cx`, `cy`) into a
// `width`x`height` RGBA buffer, clipping any part that falls outside it.
fn paint_circle(rgba: &mut [u8], width: i32, height: i32, cx: i32, cy: i32, radius: i32, color: [u8; 4]) {
    for y in 0..height {
        for x in 0..width {
            let dx = x - cx;
            let dy = y - cy;
            if dx * dx + dy * dy <= radius * radius {
                let idx = ((y * width + x) * 4) as usize;
                rgba[idx..idx + 4].copy_from_slice(&color);
            }
        }
    }
}

// Draws a solid red dot in the bottom-right corner of `base`'s pixels — used
// to badge the tray icon itself, which (unlike the taskbar overlay) is the
// same image on every platform.
pub fn icon_with_badge(base: &Image) -> Image<'static> {
    let width = base.width() as i32;
    let height = base.height() as i32;
    let mut rgba = base.rgba().to_vec();
    let radius = (width.min(height) as f32 * 0.32).round() as i32;
    let cx = width - radius - 1;
    let cy = height - radius - 1;
    paint_circle(&mut rgba, width, height, cx, cy, radius, BADGE_RED);
    Image::new_owned(rgba, width as u32, height as u32)
}

// Windows-only taskbar overlay: a standalone red dot on a transparent
// background (Window::set_overlay_icon draws it over the corner of the
// taskbar icon itself, so it doesn't need to match the app icon's shape).
#[cfg(target_os = "windows")]
fn overlay_badge_icon() -> Image<'static> {
    const SIZE: i32 = 32;
    let mut rgba = vec![0u8; (SIZE * SIZE * 4) as usize];
    let center = SIZE / 2;
    let radius = SIZE / 2 - 1;
    paint_circle(&mut rgba, SIZE, SIZE, center, center, radius, BADGE_RED);
    Image::new_owned(rgba, SIZE as u32, SIZE as u32)
}

// Menu labels cross into trusted OS chrome, so a session/workspace name
// (user- and agent-supplied) is sanitized here at the boundary: control
// characters stripped, length capped, and `&` doubled so Windows doesn't read
// it as a mnemonic accelerator.
fn sanitize_label(label: &str) -> String {
    label.chars().filter(|c| !c.is_control()).take(MAX_LABEL_LEN).collect::<String>().replace('&', "&&")
}

fn overflow_label(remaining: usize) -> String {
    format!("…and {remaining} more")
}

pub fn build_tray_menu(app: &AppHandle, attention: &[AttentionSessionSummary]) -> tauri::Result<Menu<Wry>> {
    let show_i = MenuItem::with_id(app, "show", "Show Atelier", true, None::<&str>)?;
    let quit_i = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;

    if attention.is_empty() {
        return Menu::with_items(app, &[&show_i, &quit_i]);
    }

    let top_separator = PredefinedMenuItem::separator(app)?;
    let bottom_separator = PredefinedMenuItem::separator(app)?;
    // workspace_id/session_id are always crypto.randomUUID() (see
    // store/workspaces.ts), so they never contain ':' and this join/split
    // round-trips safely.
    let attention_items = attention
        .iter()
        .take(MAX_MENU_ENTRIES)
        .map(|session| {
            let id = format!("focus-session:{}:{}", session.workspace_id, session.session_id);
            MenuItem::with_id(app, id, sanitize_label(&session.label), true, None::<&str>)
        })
        .collect::<tauri::Result<Vec<_>>>()?;
    let overflow_i = if attention.len() > MAX_MENU_ENTRIES {
        Some(MenuItem::with_id(app, "overflow", overflow_label(attention.len() - MAX_MENU_ENTRIES), false, None::<&str>)?)
    } else {
        None
    };

    let mut items: Vec<&dyn IsMenuItem<Wry>> = vec![&show_i, &top_separator];
    items.extend(attention_items.iter().map(|item| item as &dyn IsMenuItem<Wry>));
    if let Some(overflow_i) = &overflow_i {
        items.push(overflow_i);
    }
    items.push(&bottom_separator);
    items.push(&quit_i);
    Menu::with_items(app, &items)
}

#[tauri::command]
pub fn update_tray_attention_state(app: AppHandle, sessions: Vec<AttentionSessionSummary>) {
    let count = sessions.len();
    let tray = app.state::<TrayHandle>();

    if let Ok(menu) = build_tray_menu(&app, &sessions) {
        let _ = tray.0.set_menu(Some(menu));
    }
    let icon = if count > 0 { app.default_window_icon().map(icon_with_badge) } else { app.default_window_icon().cloned() };
    if let Some(icon) = icon {
        let _ = tray.0.set_icon(Some(icon));
    }
    let tooltip = if count > 0 {
        format!("Atelier — {count} session{} need{} you", if count == 1 { "" } else { "s" }, if count == 1 { "s" } else { "" })
    } else {
        "Atelier".to_string()
    };
    let _ = tray.0.set_tooltip(Some(tooltip));

    if let Some(window) = app.get_webview_window("main") {
        #[cfg(target_os = "windows")]
        {
            let overlay = if count > 0 { Some(overlay_badge_icon()) } else { None };
            let _ = window.set_overlay_icon(overlay);
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = window.set_badge_count(if count > 0 { Some(count as i64) } else { None });
        }
    }
}

pub fn handle_menu_event(app: &AppHandle, id: &str) {
    match id {
        "show" => show_main_window(app),
        "quit" => {
            let _ = app.emit("tray://quit-requested", ());
        }
        _ => {
            if let Some(rest) = id.strip_prefix("focus-session:") {
                if let Some((workspace_id, session_id)) = rest.split_once(':') {
                    show_main_window(app);
                    let _ = app.emit(
                        "tray://focus-session",
                        FocusSessionPayload { workspace_id: workspace_id.to_string(), session_id: session_id.to_string() },
                    );
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paint_circle_paints_only_pixels_within_radius() {
        let mut rgba = vec![0u8; 5 * 5 * 4];
        paint_circle(&mut rgba, 5, 5, 2, 2, 1, BADGE_RED);

        assert_eq!(&rgba[((2 * 5 + 2) * 4) as usize..][..4], &BADGE_RED);
        assert_eq!(&rgba[0..4], &[0, 0, 0, 0]);
    }

    #[test]
    fn paint_circle_clips_at_the_buffer_edge_without_panicking() {
        let mut rgba = vec![0u8; 4 * 4 * 4];
        // Center + radius both extend past the buffer on every side.
        paint_circle(&mut rgba, 4, 4, 0, 0, 10, BADGE_RED);

        assert_eq!(&rgba[0..4], &BADGE_RED);
        assert_eq!(&rgba[((3 * 4 + 3) * 4) as usize..][..4], &BADGE_RED);
    }

    #[test]
    fn paint_circle_with_zero_radius_paints_only_the_center_pixel() {
        let mut rgba = vec![0u8; 3 * 3 * 4];
        paint_circle(&mut rgba, 3, 3, 1, 1, 0, BADGE_RED);

        assert_eq!(&rgba[((1 * 3 + 1) * 4) as usize..][..4], &BADGE_RED);
        assert_eq!(&rgba[0..4], &[0, 0, 0, 0]);
        assert_eq!(&rgba[((2 * 3 + 2) * 4) as usize..][..4], &[0, 0, 0, 0]);
    }

    #[test]
    fn icon_with_badge_paints_the_badge_circle_red() {
        const SIZE: i32 = 32;
        let base = Image::new_owned(vec![10, 20, 30, 255].repeat((SIZE * SIZE) as usize), SIZE as u32, SIZE as u32);
        let badged = icon_with_badge(&base);

        let radius = (SIZE as f32 * 0.32).round() as i32;
        let center = SIZE - radius - 1;
        let idx = ((center * SIZE + center) * 4) as usize;
        assert_eq!(&badged.rgba()[idx..idx + 4], &BADGE_RED);
    }

    #[test]
    fn icon_with_badge_leaves_top_left_corner_untouched() {
        let base = Image::new_owned(vec![10, 20, 30, 255].repeat(16), 4, 4);
        let badged = icon_with_badge(&base);

        assert_eq!(&badged.rgba()[0..4], &[10, 20, 30, 255]);
    }

    #[test]
    fn icon_with_badge_handles_a_non_square_base_image() {
        const WIDTH: i32 = 40;
        const HEIGHT: i32 = 20;
        let base = Image::new_owned(vec![10, 20, 30, 255].repeat((WIDTH * HEIGHT) as usize), WIDTH as u32, HEIGHT as u32);
        let badged = icon_with_badge(&base);

        let radius = (WIDTH.min(HEIGHT) as f32 * 0.32).round() as i32;
        let cx = WIDTH - radius - 1;
        let cy = HEIGHT - radius - 1;
        let idx = ((cy * WIDTH + cx) * 4) as usize;
        assert_eq!(&badged.rgba()[idx..idx + 4], &BADGE_RED);
        assert_eq!(&badged.rgba()[0..4], &[10, 20, 30, 255]);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn overlay_badge_icon_is_red_at_center_and_transparent_at_corner() {
        let icon = overlay_badge_icon();
        let center_idx = ((16 * 32 + 16) * 4) as usize;
        assert_eq!(&icon.rgba()[center_idx..center_idx + 4], &BADGE_RED);
        assert_eq!(&icon.rgba()[0..4], &[0, 0, 0, 0]);
    }

    #[test]
    fn sanitize_label_doubles_ampersands() {
        assert_eq!(sanitize_label("build & test"), "build && test");
    }

    #[test]
    fn sanitize_label_strips_control_characters() {
        assert_eq!(sanitize_label("hello\nworld\t!"), "helloworld!");
    }

    #[test]
    fn sanitize_label_truncates_to_max_len() {
        let long = "x".repeat(MAX_LABEL_LEN + 20);
        assert_eq!(sanitize_label(&long).chars().count(), MAX_LABEL_LEN);
    }

    #[test]
    fn sanitize_label_handles_an_empty_string() {
        assert_eq!(sanitize_label(""), "");
    }

    #[test]
    fn sanitize_label_combines_control_stripping_and_escaping() {
        assert_eq!(sanitize_label("build\t& test\n!"), "build&& test!");
    }

    #[test]
    fn sanitize_label_can_exceed_max_len_after_escaping_a_truncated_ampersand_run() {
        // Truncation runs before '&' doubling, so a label built entirely of
        // '&' comes out longer than MAX_LABEL_LEN once escaped — the cap is
        // on character count going in, not on the final rendered length.
        let long = "&".repeat(MAX_LABEL_LEN);
        assert_eq!(sanitize_label(&long).chars().count(), MAX_LABEL_LEN * 2);
    }

    #[test]
    fn overflow_label_reports_the_remaining_count() {
        assert_eq!(overflow_label(3), "…and 3 more");
    }
}
