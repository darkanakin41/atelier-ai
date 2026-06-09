# Web Preview Pane — Design Spec

**Issue:** #15
**Date:** 2026-06-09
**Status:** Approved

## Context

A common ADE loop is: agent runs `pnpm dev` in a terminal, developer alt-tabs to a browser to verify the result. Atelier already owns the PTY stream; this feature closes the loop by surfacing a native in-app web preview without leaving the app.

## Scope

- Auto-detect a local dev server URL from terminal output and offer a preview.
- Render the preview via a Tauri child WebView2, embedded as a native overlay in the WorkspacePanel.
- Allow manually entering a URL.
- Persist the active preview URL per workspace.
- One preview per workspace; no multi-preview grid.

Out of scope: DevTools integration, multi-preview, remote URLs beyond what the user types manually.

---

## Architecture

```
PTY bytes → usePtySession.onData
                │
                ▼
         detectDevServer(text)          ← pure helper, src/lib/devServerDetector.ts
                │ match → URL
                ▼
         workspace preview store        ← persisted url, ephemeral detectedUrl
                │
                ├─ sonner toast         ← "Dev server detected — Open preview"
                │
                └─ WorkspacePanel       ← new "preview" tab (4th tab)
                        │
                        ▼
              Tauri child Webview       ← preview_open / preview_resize / preview_close
              (native WebView2 overlay
               bounds-synced via ResizeObserver)
```

---

## 1. Detection helper

**File:** `apps/desktop/src/lib/devServerDetector.ts`

```ts
export function detectDevServer(text: string): string | null
```

- Scans a raw PTY text chunk for `http://localhost:<port>` or `http://127.0.0.1:<port>`.
- Returns the first match, or `null`.
- Pure and stateless — no side effects.
- Called inside `usePtySession`'s `onData` callback after writing bytes to xterm. The `Uint8Array` is decoded to a string before passing in.

**Patterns to match (non-exhaustive):**
- Vite: `Local: http://localhost:5173/`
- Next.js: `ready on http://localhost:3000`
- CRA: `On Your Network: http://192.168.x.x:3000` (localhost variant)
- `127.0.0.1` equivalent

**Unit tests** (`devServerDetector.test.ts`):
- Vite output → correct URL
- Next.js output → correct URL
- CRA output → correct URL
- `127.0.0.1` variant → correct URL
- Plain terminal output with no URL → `null`
- Partial chunk (no URL) → `null`

---

## 2. Preview state

**Location:** `apps/desktop/src/store/workspaces.ts` (extends existing workspace store)

### Types

```ts
// Added to the Workspace type
preview?: {
  url: string; // persisted — the actively-displayed URL
};
```

`detectedUrl` is **not** persisted. It is held in ephemeral in-memory store state (a `Record<string, string>`) keyed by workspace ID. It represents the pending suggestion shown in the toast and banner.

### New store actions

| Action | Effect |
|---|---|
| `setDetectedPreviewUrl(workspaceId, url)` | Sets ephemeral `detectedUrl`; fires sonner toast |
| `openPreview(workspaceId, url)` | Sets `workspace.preview.url`; persists to `workspaces.json` |
| `closePreview(workspaceId)` | Removes `workspace.preview`; persists |

`setDetectedPreviewUrl` is a no-op if `detectedUrl` is already equal to the incoming URL (prevents toast spam on repeated terminal output).

---

## 3. Tauri child webview commands

**File:** `apps/desktop/src-tauri/src/commands/preview.rs`

### Managed state

```rust
pub struct PreviewState(pub Mutex<HashMap<String, Webview>>);
```

Registered in `lib.rs` via `manage(PreviewState::default())`.

### Commands

```rust
#[tauri::command]
pub fn preview_open(
    app: AppHandle,
    state: State<PreviewState>,
    id: String,      // workspace ID
    url: String,
    x: f64, y: f64, w: f64, h: f64,  // logical pixels
)

#[tauri::command]
pub fn preview_resize(
    app: AppHandle,
    state: State<PreviewState>,
    id: String,
    x: f64, y: f64, w: f64, h: f64,
)

#[tauri::command]
pub fn preview_close(
    state: State<PreviewState>,
    id: String,
)
```

- `preview_open` — creates a child `Webview` via `WebviewBuilder` attached to the main `Window`, positioned at `(x, y)` with size `(w×h)` in logical pixels, navigated to `url`. If a webview for `id` already exists, closes it first.
- `preview_resize` — calls `.set_bounds()` on the existing handle. No-op if no webview for `id`.
- `preview_close` — destroys the webview and removes it from the map.

Coordinates are in **logical pixels** (device-independent). The frontend converts from physical pixels using `window.devicePixelRatio`.

### Capability

`preview_open`, `preview_resize`, and `preview_close` must be added to `apps/desktop/src-tauri/capabilities/default.json`.

---

## 4. WorkspacePanel — preview tab

**File:** `apps/desktop/src/components/WorkspacePanel.tsx`

### Tab type change

```ts
type Tab = "tools" | "files" | "skills" | "preview";
```

### Tab button badge

The "preview" tab button shows a green dot badge when:
- `detectedUrl` is set for the active workspace, **and**
- `detectedUrl !== workspace.preview?.url` (i.e., it's a new, unconfirmed detection)

### Preview tab body

Layout (top to bottom):

1. **URL bar** — an `<input>` pre-filled with `workspace.preview?.url ?? detectedUrl ?? ""`. Has a reload button (re-invokes `preview_open` with current URL) and a close/clear button (`closePreview`). Pressing Enter opens the URL via `openPreview`.

2. **Detection banner** (conditional) — shown when `detectedUrl` is set and differs from `workspace.preview?.url`:
   > "Dev server detected — localhost:5173 [Open]"
   Dismissible (clears `detectedUrl` from ephemeral state). "Open" calls `openPreview(workspaceId, detectedUrl)`.

3. **Panel body div** (`ref={panelBodyRef}`) — fills remaining space. A `ResizeObserver` on this element:
   - On resize: calls `preview_resize` with updated logical-pixel bounds.
   - On tab switch away from "preview": calls `preview_close` (hides the native overlay).
   - On tab switch to "preview" when `workspace.preview?.url` is set: calls `preview_open`.
   - On workspace change or component unmount: calls `preview_close`.

Bounds are computed from `panelBodyRef.current.getBoundingClientRect()` divided by `window.devicePixelRatio`.

### Toast

Fired by `setDetectedPreviewUrl` using the existing `sonner` instance:

```
"Dev server detected — localhost:5173"
[Open preview]  (action button)
```

Clicking "Open preview" calls `openPreview(workspaceId, detectedUrl)` and switches `activeTab` to `"preview"`.

The toast is dismissed automatically if the same workspace later calls `closePreview`.

---

## 5. Integration point in `usePtySession`

Inside the `onData` callback, after `term.write(bytes)`:

```ts
const text = new TextDecoder().decode(bytes);
const url = detectDevServer(text);
if (url) setDetectedPreviewUrl(options.workspaceId, url);
```

`setDetectedPreviewUrl` is imported from the workspace store. The `workspaceId` is already threaded through `usePtySession` options (it's used by `PtyStreamer`).

---

## 6. File checklist

| File | Change |
|---|---|
| `src/lib/devServerDetector.ts` | New — pure detection helper |
| `src/lib/devServerDetector.test.ts` | New — unit tests |
| `src/lib/usePtySession.ts` | Call `detectDevServer` in `onData` |
| `src/store/workspaces.ts` | Add `preview` to `Workspace`, ephemeral `detectedUrl` map, 3 new actions |
| `src/store/workspaces.test.ts` | Tests for new actions |
| `src/components/WorkspacePanel.tsx` | Add "preview" tab, URL bar, banner, `ResizeObserver` wiring |
| `src/components/WorkspacePanel.test.tsx` | New — test preview tab rendering + detection banner |
| `src-tauri/src/commands/preview.rs` | New — `preview_open`, `preview_resize`, `preview_close` |
| `src-tauri/src/lib.rs` | Register `PreviewState`, add commands to handler |
| `src-tauri/capabilities/default.json` | Grant the 3 new preview commands |

---

## Acceptance criteria

- [ ] When a workspace terminal prints a local dev-server URL, a sonner toast appears with "Open preview" and a green dot appears on the preview tab.
- [ ] Clicking "Open preview" (toast or banner) opens the URL in the preview tab via a native WebView2 child webview.
- [ ] A URL can be entered manually in the URL bar.
- [ ] The preview URL persists per workspace and is restored on next open.
- [ ] Closing/switching away from the preview tab hides the native webview.
- [ ] `detectDevServer` has unit tests covering Vite, Next.js, CRA, `127.0.0.1`, no-match, and partial-chunk cases.
