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
pub struct ScrollbackLocks {
    // Each entry pairs its lock with the generation it was created at, so
    // tests can tell a freshly-created mutex apart from a removed one
    // without comparing raw pointer addresses — the allocator can (and does,
    // under parallel `cargo test`) hand a fresh Arc's allocation the same
    // address as one just freed, making address inequality flaky.
    map: std::sync::Mutex<std::collections::HashMap<String, (std::sync::Arc<tokio::sync::Mutex<()>>, u64)>>,
    next_generation: std::sync::atomic::AtomicU64,
}

impl ScrollbackLocks {
    fn lock_for(&self, id: &str) -> std::sync::Arc<tokio::sync::Mutex<()>> {
        let mut map = self.map.lock().unwrap_or_else(|e| e.into_inner());
        let next_generation = &self.next_generation;
        map.entry(id.to_string())
            .or_insert_with(|| {
                let generation = next_generation.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                (std::sync::Arc::new(tokio::sync::Mutex::new(())), generation)
            })
            .0
            .clone()
    }

    // Removes `id`'s entry only if nothing besides this map currently holds a
    // clone of its Arc (strong_count == 1) — i.e. no concurrent
    // append/read/clear for this id is in flight. Safe against a race with a
    // fresh `lock_for` for the same id because both lock the same outer
    // std::sync::Mutex: a `lock_for` that's already cloned the Arc bumps the
    // count before we can observe 1, and any `lock_for` that runs after we
    // remove just creates a brand-new Mutex — which is fine, since removal
    // only happens when no one was relying on the old one.
    fn remove_if_unused(&self, id: &str) {
        let mut map = self.map.lock().unwrap_or_else(|e| e.into_inner());
        if map.get(id).is_some_and(|(arc, _)| std::sync::Arc::strong_count(arc) == 1) {
            map.remove(id);
        }
    }

    #[cfg(test)]
    fn generation_for(&self, id: &str) -> Option<u64> {
        self.map
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .map(|(_, generation)| *generation)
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

// Shared by the (blocking, reader-thread) and async append paths: write the
// chunk, then amortized-trim if the file has grown past the cap.
fn write_and_maybe_trim(path: &PathBuf, bytes: &[u8]) -> Result<(), AppError> {
    use std::io::Write;
    let mut opts = std::fs::OpenOptions::new();
    opts.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(path).map_err(AppError::io)?;
    file.write_all(bytes).map_err(AppError::io)?;
    drop(file);

    let len = std::fs::metadata(path).map_err(AppError::io)?.len();
    if should_trim(len) {
        let existing = std::fs::read(path).map_err(AppError::io)?;
        std::fs::write(path, trim_to_cap(&existing, MAX_SCROLLBACK_BYTES as usize))
            .map_err(AppError::io)?;
    }
    Ok(())
}

// Persist a PTY chunk directly from the reader thread (a plain OS thread, not
// an async task) so scrollback capture doesn't depend on the frontend having
// a mounted listener — a backgrounded pane's output is still on disk when its
// workspace is switched back to. `blocking_lock` (rather than `.lock_owned().await`)
// is the tokio Mutex's documented escape hatch for exactly this: acquiring its
// FIFO wait queue from outside the async runtime.
pub fn append_bytes_blocking(
    app: &AppHandle,
    locks: &ScrollbackLocks,
    id: &str,
    bytes: &[u8],
) -> Result<(), AppError> {
    let path = scrollback_path(app, id)?;
    append_bytes_blocking_at(&path, locks, id, bytes)
}

// AppHandle-independent core of append_bytes_blocking: acquire id's FIFO lock,
// then write. Split out so the lock+write path is testable without a real
// AppHandle (path resolution is the only AppHandle-dependent step).
fn append_bytes_blocking_at(
    path: &PathBuf,
    locks: &ScrollbackLocks,
    id: &str,
    bytes: &[u8],
) -> Result<(), AppError> {
    let lock = locks.lock_for(id);
    let _guard = lock.blocking_lock();
    write_and_maybe_trim(path, bytes)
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

    let result = tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        match std::fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(AppError::io(e)),
        }
    })
    .await
    .map_err(AppError::io)?;

    // The scrollback file (and this id) are gone for good once cleared — a
    // pane's scrollbackId is never reused after a reset/close — so this is
    // the right point to drop the id's lock entry instead of growing forever.
    locks.remove_if_unused(&id);
    result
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

    // write_and_maybe_trim is the pure file-IO core shared by the blocking
    // (reader-thread) and, previously, async append paths — exercised directly
    // against a scratch file so it doesn't need a Tauri AppHandle.
    #[test]
    fn write_and_maybe_trim_appends_across_multiple_calls() {
        let dir = std::env::temp_dir().join(format!("atelier-scrollback-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("append.bin");
        let _ = std::fs::remove_file(&path);

        write_and_maybe_trim(&path, b"hello ").unwrap();
        write_and_maybe_trim(&path, b"world").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"hello world");

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn write_and_maybe_trim_trims_once_past_cap_plus_slack() {
        let dir = std::env::temp_dir().join(format!("atelier-scrollback-test-trim-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("trim.bin");
        let _ = std::fs::remove_file(&path);

        // Prime the file just past the trim threshold in one write, then
        // append one more byte to trigger the trim on the next call.
        let filler = vec![b'a'; (MAX_SCROLLBACK_BYTES + TRIM_SLACK_BYTES) as usize];
        write_and_maybe_trim(&path, &filler).unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().len(), MAX_SCROLLBACK_BYTES + TRIM_SLACK_BYTES);

        write_and_maybe_trim(&path, b"z").unwrap();
        let len = std::fs::metadata(&path).unwrap().len();
        assert_eq!(len, MAX_SCROLLBACK_BYTES, "must be trimmed back down to the cap");
        let contents = std::fs::read(&path).unwrap();
        assert_eq!(contents.last(), Some(&b'z'), "the newest byte must survive the trim");

        let _ = std::fs::remove_file(&path);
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
    fn remove_if_unused_removes_the_entry_when_no_other_clone_is_held() {
        let locks = ScrollbackLocks::default();
        let arc1 = locks.lock_for("id");
        let generation1 = locks.generation_for("id").unwrap();
        drop(arc1);
        locks.remove_if_unused("id");
        let _arc2 = locks.lock_for("id");
        let generation2 = locks.generation_for("id").unwrap();
        assert_ne!(generation2, generation1, "a fresh mutex must be created after removal");
    }

    #[test]
    fn remove_if_unused_keeps_the_entry_when_another_clone_is_held() {
        let locks = ScrollbackLocks::default();
        let arc1 = locks.lock_for("id");
        let ptr1 = std::sync::Arc::as_ptr(&arc1);
        let _held = locks.lock_for("id"); // simulates a concurrent in-flight operation
        locks.remove_if_unused("id");
        let arc2 = locks.lock_for("id");
        assert_eq!(std::sync::Arc::as_ptr(&arc2), ptr1, "must not remove while another clone is in use");
    }

    #[test]
    fn remove_if_unused_is_a_no_op_for_an_absent_id() {
        let locks = ScrollbackLocks::default();
        locks.remove_if_unused("never-inserted");
    }

    // Exercises the real append_bytes_blocking_at (the AppHandle-independent
    // core of append_bytes_blocking): the id lock is acquired and the chunk is
    // written and appended across calls.
    #[test]
    fn append_bytes_blocking_at_appends_under_the_id_lock() {
        let dir =
            std::env::temp_dir().join(format!("atelier-scrollback-test-blk-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("blocking.bin");
        let _ = std::fs::remove_file(&path);
        let locks = ScrollbackLocks::default();

        append_bytes_blocking_at(&path, &locks, "id", b"hello ").unwrap();
        append_bytes_blocking_at(&path, &locks, "id", b"world").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"hello world");

        let _ = std::fs::remove_file(&path);
    }

    // Two threads appending to the SAME id must serialize on the shared lock, so
    // both large writes land intact rather than interleaving byte-for-byte.
    #[test]
    fn append_bytes_blocking_at_serializes_concurrent_same_id_writes() {
        let dir = std::env::temp_dir()
            .join(format!("atelier-scrollback-test-race-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("race.bin");
        let _ = std::fs::remove_file(&path);
        let locks = std::sync::Arc::new(ScrollbackLocks::default());

        let chunk_a = vec![b'a'; 256 * 1024];
        let chunk_b = vec![b'b'; 256 * 1024];

        let (p1, l1, c1) = (path.clone(), locks.clone(), chunk_a.clone());
        let (p2, l2, c2) = (path.clone(), locks.clone(), chunk_b.clone());
        let t1 = std::thread::spawn(move || append_bytes_blocking_at(&p1, &l1, "same", &c1));
        let t2 = std::thread::spawn(move || append_bytes_blocking_at(&p2, &l2, "same", &c2));
        t1.join().unwrap().unwrap();
        t2.join().unwrap().unwrap();

        let contents = std::fs::read(&path).unwrap();
        assert_eq!(contents.len(), chunk_a.len() + chunk_b.len());
        // Each write is atomic under the lock: the file is one full chunk
        // followed by the other, never interleaved.
        let first_ok = contents[..chunk_a.len()].iter().all(|&b| b == b'a')
            && contents[chunk_a.len()..].iter().all(|&b| b == b'b');
        let second_ok = contents[..chunk_b.len()].iter().all(|&b| b == b'b')
            && contents[chunk_b.len()..].iter().all(|&b| b == b'a');
        assert!(first_ok || second_ok, "concurrent same-id writes interleaved");

        let _ = std::fs::remove_file(&path);
    }

    // Different ids resolve to different lock Arcs, so they never block each
    // other and each writes to its own file.
    #[test]
    fn append_bytes_blocking_at_uses_distinct_locks_per_id() {
        let dir =
            std::env::temp_dir().join(format!("atelier-scrollback-test-ids-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path_a = dir.join("a.bin");
        let path_b = dir.join("b.bin");
        let _ = std::fs::remove_file(&path_a);
        let _ = std::fs::remove_file(&path_b);
        let locks = ScrollbackLocks::default();

        append_bytes_blocking_at(&path_a, &locks, "id-a", b"aaa").unwrap();
        append_bytes_blocking_at(&path_b, &locks, "id-b", b"bbb").unwrap();

        assert!(!std::sync::Arc::ptr_eq(&locks.lock_for("id-a"), &locks.lock_for("id-b")));
        assert_eq!(std::fs::read(&path_a).unwrap(), b"aaa");
        assert_eq!(std::fs::read(&path_b).unwrap(), b"bbb");

        let _ = std::fs::remove_file(&path_a);
        let _ = std::fs::remove_file(&path_b);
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
