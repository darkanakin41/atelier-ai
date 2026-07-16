use crate::AppError;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

// Ring-buffer cap: once a session's scrollback exceeds this, it's trimmed back
// to the last MAX_SCROLLBACK_BYTES so a long-lived pane can't grow its file
// without bound.
const MAX_SCROLLBACK_BYTES: u64 = 2 * 1024 * 1024;

// Slack above the cap before a trim fires. Trimming rewrites the whole file, so
// firing on every append past the cap would rewrite ~2 MiB per PTY chunk. With
// slack we only rewrite once per ~512 KiB of extra growth, then trim back down
// to MAX_SCROLLBACK_BYTES.
const TRIM_SLACK_BYTES: u64 = 512 * 1024;

// Serialize file access per scrollback id, IN INVOCATION ORDER. Making the
// commands async (so the IO runs off the main thread) removes the implicit
// serialization that non-async Tauri commands got from the main thread, so
// append/read/clear for the SAME id could otherwise interleave on the blocking
// pool and corrupt (or reorder) the byte stream. A std::sync::Mutex only gives
// mutual exclusion, not ordering, so it can't be acquired *inside*
// spawn_blocking and still guarantee two racing appends land in call order —
// tokio's Mutex is used instead specifically because its wait queue is FIFO:
// acquiring it with .lock_owned().await BEFORE spawning the blocking closure
// (each command's async fn body runs synchronously up to that await, so
// commands reach the queue in the same order they were invoked) guarantees
// same-id operations complete in invocation order. Different ids never
// contend. Mirrors the Mutex-guarded managed-state pattern used by
// PtyMap / WatcherMap, swapped to an async-aware primitive for the reason above.
#[derive(Default)]
pub struct ScrollbackLocks(
    std::sync::Mutex<std::collections::HashMap<String, std::sync::Arc<tokio::sync::Mutex<()>>>>,
);

impl ScrollbackLocks {
    fn lock_for(&self, id: &str) -> std::sync::Arc<tokio::sync::Mutex<()>> {
        let mut map = self.0.lock().unwrap_or_else(|e| e.into_inner());
        map.entry(id.to_string())
            .or_insert_with(|| std::sync::Arc::new(tokio::sync::Mutex::new(())))
            .clone()
    }
}

// `id` is a pane-generated UUID, never user input, but treat it as untrusted
// anyway: reject anything that could escape the scrollback directory.
fn is_safe_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn scrollback_path(app: &AppHandle, id: &str) -> Result<PathBuf, AppError> {
    if !is_safe_id(id) {
        return Err(AppError::io("invalid scrollback id"));
    }
    let dir = app.path().app_cache_dir().map_err(AppError::io)?.join("scrollback");
    std::fs::create_dir_all(&dir).map_err(AppError::io)?;
    // Scrollback can contain secrets echoed in the terminal; keep the dir
    // owner-only. Windows' AppData\Local is already ACL-scoped to the user.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).map_err(AppError::io)?;
    }
    Ok(dir.join(format!("{id}.bin")))
}

// True when the file has grown far enough past the cap to be worth a full
// rewrite. Amortizes trimming so it fires once per TRIM_SLACK_BYTES of growth
// rather than on every append past the cap.
fn should_trim(len: u64) -> bool {
    len > MAX_SCROLLBACK_BYTES + TRIM_SLACK_BYTES
}

#[tauri::command]
pub async fn scrollback_append(
    app: AppHandle,
    locks: tauri::State<'_, ScrollbackLocks>,
    id: String,
    data: String,
) -> Result<(), AppError> {
    let bytes = STANDARD.decode(&data).map_err(AppError::parse)?;
    let path = scrollback_path(&app, &id)?;
    let guard = locks.lock_for(&id).lock_owned().await;

    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;

        use std::io::Write;
        let mut opts = std::fs::OpenOptions::new();
        opts.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts.open(&path).map_err(AppError::io)?;
        file.write_all(&bytes).map_err(AppError::io)?;
        drop(file);

        let len = std::fs::metadata(&path).map_err(AppError::io)?.len();
        if should_trim(len) {
            let existing = std::fs::read(&path).map_err(AppError::io)?;
            std::fs::write(&path, trim_to_cap(&existing, MAX_SCROLLBACK_BYTES as usize))
                .map_err(AppError::io)?;
        }
        Ok(())
    })
    .await
    .map_err(AppError::io)?
}

// Keep only the last `cap` bytes — a session's scrollback is read back
// oldest-first, so trimming the front (not the tail) preserves the most
// recent output.
fn trim_to_cap(data: &[u8], cap: usize) -> &[u8] {
    if data.len() <= cap {
        data
    } else {
        &data[data.len() - cap..]
    }
}

#[tauri::command]
pub async fn scrollback_read(
    app: AppHandle,
    locks: tauri::State<'_, ScrollbackLocks>,
    id: String,
) -> Result<String, AppError> {
    let path = scrollback_path(&app, &id)?;
    let guard = locks.lock_for(&id).lock_owned().await;

    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        match std::fs::read(&path) {
            Ok(bytes) => Ok(STANDARD.encode(bytes)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
            Err(e) => Err(AppError::io(e)),
        }
    })
    .await
    .map_err(AppError::io)?
}

#[tauri::command]
pub async fn scrollback_clear(
    app: AppHandle,
    locks: tauri::State<'_, ScrollbackLocks>,
    id: String,
) -> Result<(), AppError> {
    let path = scrollback_path(&app, &id)?;
    let guard = locks.lock_for(&id).lock_owned().await;

    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        match std::fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(AppError::io(e)),
        }
    })
    .await
    .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_safe_id_accepts_uuid_shape() {
        assert!(is_safe_id("3f9b6b3a-1c2d-4e5f-8a9b-0c1d2e3f4a5b"));
    }

    #[test]
    fn is_safe_id_rejects_path_escapes_and_empty() {
        assert!(!is_safe_id(""));
        assert!(!is_safe_id("../../etc/passwd"));
        assert!(!is_safe_id("a/b"));
        assert!(!is_safe_id("a.bin"));
        assert!(!is_safe_id("a b"));
    }

    #[test]
    fn trim_to_cap_leaves_short_data_untouched() {
        assert_eq!(trim_to_cap(b"hello", 10), b"hello");
    }

    #[test]
    fn trim_to_cap_keeps_only_the_tail() {
        assert_eq!(trim_to_cap(b"abcdef", 3), b"def");
    }

    #[test]
    fn lock_for_returns_the_same_arc_for_the_same_id_and_distinct_arcs_for_others() {
        let locks = ScrollbackLocks::default();
        let a1 = locks.lock_for("session-a");
        let a2 = locks.lock_for("session-a");
        let b = locks.lock_for("session-b");
        assert!(std::sync::Arc::ptr_eq(&a1, &a2));
        assert!(!std::sync::Arc::ptr_eq(&a1, &b));
    }

    #[test]
    fn should_trim_boundaries() {
        let cap = MAX_SCROLLBACK_BYTES;
        let slack = TRIM_SLACK_BYTES;
        // Exactly at the cap: no trim.
        assert!(!should_trim(cap));
        // At cap + slack (the threshold itself): still no trim.
        assert!(!should_trim(cap + slack));
        // One byte over cap + slack: trim.
        assert!(should_trim(cap + slack + 1));
    }
}
