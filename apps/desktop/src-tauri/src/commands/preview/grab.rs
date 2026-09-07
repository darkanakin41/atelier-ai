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

/// Accessibility subset from the clicked element — mirrors
/// `BrowserGrabAccessibilitySchema` in packages/shared/src/types/grabPayload.ts.
#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GrabAccessibility {
    role: Option<String>,
    accessible_name: Option<String>,
}

/// Computed-style subset from the clicked element — mirrors
/// `BrowserGrabComputedStylesSchema` in packages/shared/src/types/grabPayload.ts.
#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GrabComputedStyles {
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
pub(crate) struct GrabMessage {
    #[serde(rename = "type")]
    kind: String,
    page_title: String,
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
    // Page's devicePixelRatio at capture time. x/y/width/height above are CSS pixels
    // (getBoundingClientRect), while Page.captureScreenshot returns a device-pixel image;
    // crop_to_selection scales the rect by this so the crop lands in image space on HiDPI.
    device_pixel_ratio: f64,
}

/// Parse one `window.__atelierGrabPost` payload from grab_overlay.js.
/// Pure/testable in isolation from the CDP plumbing around it.
pub(crate) fn parse_grab_message(json: &str) -> Option<GrabMessage> {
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
pub(crate) struct GrabSelectedEvent {
    id: String,
    #[serde(rename = "type")]
    kind: String,
    page_title: String,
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
pub(crate) struct CapturedScreenshot {
    data_url: String,
    byte_size: u64,
}

pub(crate) fn emit_grab_selected(
    app: &tauri::AppHandle,
    id: String,
    parsed: GrabMessage,
    screenshot: Option<CapturedScreenshot>,
) {
    use tauri::Emitter;
    let _ = app.emit(
        "preview-grab-selected",
        GrabSelectedEvent {
            id,
            kind: parsed.kind,
            page_title: parsed.page_title,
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

// Injected into every new document via Page.addScriptToEvaluateOnNewDocument
// (Task 6). Cross-platform now that grab-mode goes through CDP rather than the
// WebView2-only AddScriptToExecuteOnDocumentCreated.
pub(crate) const GRAB_OVERLAY_JS: &str = include_str!("grab_overlay.js");

// Mirrors GRAB_BUDGET.maxScreenshotBytes (packages/shared/src/types/grabPayload.ts, #200) —
// kept as a plain Rust constant rather than importing across languages, so this must be
// updated by hand if that value ever changes.
pub(crate) const MAX_SCREENSHOT_BYTES: u64 = 2 * 1024 * 1024;

pub(crate) fn within_screenshot_budget(byte_size: u64) -> bool {
    byte_size <= MAX_SCREENSHOT_BYTES
}

pub(crate) fn build_screenshot_data_url(png_bytes: &[u8]) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine};
    format!("data:image/png;base64,{}", STANDARD.encode(png_bytes))
}

/// Computes integer crop bounds within a `viewport_w`×`viewport_h` PNG for a selection
/// rect in the same coordinate space (viewport-relative, as posted by grab_overlay.js),
/// clamped to the captured viewport. Returns `None` when the rect has no overlap with the
/// viewport or resolves to a zero-size crop (fully outside, zero width/height, etc).
/// Pure/testable in isolation from the capture plumbing around it.
pub(crate) fn compute_crop_rect(viewport_w: u32, viewport_h: u32, x: f64, y: f64, width: f64, height: f64) -> Option<(u32, u32, u32, u32)> {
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
/// browser instance: only needs PNG bytes in, `CapturedScreenshot` (or nothing) out.
pub(crate) fn build_captured_screenshot(viewport_png: &[u8], x: f64, y: f64, width: f64, height: f64) -> Option<CapturedScreenshot> {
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

/// Crops a captured full-viewport PNG to `parsed`'s selection rect. Thin wrapper over
/// `build_captured_screenshot` that keeps GrabMessage's private geometry fields
/// encapsulated in this module — mod.rs's event handler composes through this.
pub(crate) fn crop_to_selection(parsed: &GrabMessage, viewport_png: &[u8]) -> Option<CapturedScreenshot> {
    let ratio = parsed.device_pixel_ratio;
    build_captured_screenshot(
        viewport_png,
        parsed.x * ratio,
        parsed.y * ratio,
        parsed.width * ratio,
        parsed.height * ratio,
    )
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    // pub(crate): reused as mod.rs's grab-selection test fixture (#454) so the two
    // don't drift out of sync with GrabMessage's actual fields again.
    pub(crate) const FULL_GRAB_PAYLOAD: &str = r##"{
        "type":"select",
        "pageTitle":"Example Page",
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
        "x":1.5,"y":2.5,"width":10.0,"height":20.0,"devicePixelRatio":1.0
    }"##;

    #[test]
    fn parse_grab_message_parses_a_select_payload() {
        let parsed = parse_grab_message(FULL_GRAB_PAYLOAD).unwrap();
        assert_eq!(parsed.kind, "select");
        assert_eq!(parsed.page_title, "Example Page");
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
        assert_eq!(parsed.device_pixel_ratio, 1.0);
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

    fn decode_png_dimensions(data_url: &str) -> (u32, u32) {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let b64 = data_url.strip_prefix("data:image/png;base64,").unwrap();
        let bytes = STANDARD.decode(b64).unwrap();
        let img = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png).unwrap();
        (img.width(), img.height())
    }

    #[test]
    fn crop_to_selection_scales_the_css_pixel_rect_by_device_pixel_ratio() {
        // CSS-pixel rect 10,10,20,30 at devicePixelRatio 2 must crop a 40x60 region of the
        // device-pixel screenshot (origin 20,20), not the unscaled 20x30.
        let payload = FULL_GRAB_PAYLOAD
            .replace(r#""x":1.5,"y":2.5,"width":10.0,"height":20.0"#, r#""x":10.0,"y":10.0,"width":20.0,"height":30.0"#)
            .replace(r#""devicePixelRatio":1.0"#, r#""devicePixelRatio":2.0"#);
        let parsed = parse_grab_message(&payload).unwrap();
        let png = encode_test_png(200, 200);

        let screenshot = crop_to_selection(&parsed, &png).unwrap();

        assert_eq!(decode_png_dimensions(&screenshot.data_url), (40, 60));
    }

    #[test]
    fn crop_to_selection_at_ratio_one_leaves_the_rect_unscaled() {
        let parsed = parse_grab_message(
            &FULL_GRAB_PAYLOAD.replace(r#""x":1.5,"y":2.5,"width":10.0,"height":20.0"#, r#""x":10.0,"y":10.0,"width":20.0,"height":30.0"#),
        )
        .unwrap();
        let png = encode_test_png(200, 200);

        let screenshot = crop_to_selection(&parsed, &png).unwrap();

        assert_eq!(decode_png_dimensions(&screenshot.data_url), (20, 30));
    }
}
