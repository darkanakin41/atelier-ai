use super::id_validation::is_safe_id;
use crate::AppError;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::collections::HashSet;
use std::fs::{File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Manager};

// A session's writer flushes lazily on its own next write once this much time
// has passed since the last flush, rather than on every chunk — see
// ScrollbackWriter::write_and_maybe_trim. scrollback_read/scrollback_clear and
// app shutdown (lib.rs's RunEvent::Exit) all flush explicitly regardless of
// this timer, so a reader never observes stale data.
const FLUSH_INTERVAL: Duration = Duration::from_millis(500);

// Ring-buffer cap: once a session's scrollback exceeds this, it's trimmed back
// to the last MAX_SCROLLBACK_BYTES so a long-lived pane can't grow its file
// without bound.
const MAX_SCROLLBACK_BYTES: u64 = 2 * 1024 * 1024;

// Slack above the cap before a trim fires. Trimming rewrites the whole file, so
// firing on every append past the cap would rewrite ~2 MiB per PTY chunk. With
// slack we only rewrite once per ~512 KiB of extra growth, then trim back down
// to MAX_SCROLLBACK_BYTES.
const TRIM_SLACK_BYTES: u64 = 512 * 1024;

type WriterSlot = std::sync::Arc<tokio::sync::Mutex<Option<ScrollbackWriter>>>;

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
pub struct ScrollbackLocks {
    // Each entry pairs its lock (which also holds the session's open, buffered
    // writer — None until the first append) with the generation it was
    // created at, so tests can tell a freshly-created mutex apart from a
    // removed one without comparing raw pointer addresses — the allocator can
    // (and does, under parallel `cargo test`) hand a fresh Arc's allocation
    // the same address as one just freed, making address inequality flaky.
    map: std::sync::Mutex<std::collections::HashMap<String, (WriterSlot, u64)>>,
    next_generation: std::sync::atomic::AtomicU64,
    // scrollback_prune skips the files written since then, and shortly before.
    started_at: SystemTime,
}

impl Default for ScrollbackLocks {
    fn default() -> Self {
        Self {
            map: Default::default(),
            next_generation: Default::default(),
            started_at: SystemTime::now(),
        }
    }
}

impl ScrollbackLocks {
    fn lock_for(&self, id: &str) -> WriterSlot {
        let mut map = self.map.lock().unwrap_or_else(|e| e.into_inner());
        let next_generation = &self.next_generation;
        map.entry(id.to_string())
            .or_insert_with(|| {
                let generation = next_generation.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                (std::sync::Arc::new(tokio::sync::Mutex::new(None)), generation)
            })
            .0
            .clone()
    }

    // Like lock_for, but never creates an entry for an id that has none —
    // used by close_blocking (session exit) so a pane whose scrollback id was
    // never appended to (or was already cleared) doesn't leave behind an
    // orphaned map entry with nothing left to ever remove it.
    fn get_if_present(&self, id: &str) -> Option<WriterSlot> {
        self.map
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .map(|(slot, _)| slot.clone())
    }

    // Flushes every still-open session's buffered writer, in no particular
    // order. Called once on app shutdown (lib.rs's flush_before_exit) to catch
    // any pane still running (and so still holding its writer open) when the
    // app quits — a pane whose PTY session already exited was already closed
    // via close_blocking and holds no buffer to flush.
    pub fn flush_all_blocking(&self) {
        let ids: Vec<String> = self
            .map
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .keys()
            .cloned()
            .collect();
        // The Windows updater calls this from an async command, where tokio's
        // blocking_lock panics; a plain thread is outside the runtime.
        std::thread::scope(|scope| {
            scope.spawn(|| {
                for id in ids {
                    flush_blocking(self, &id);
                }
            });
        });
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

fn scrollback_path(app: &AppHandle, id: &str) -> Result<PathBuf, AppError> {
    if !is_safe_id(id) {
        return Err(AppError::io("invalid scrollback id"));
    }
    Ok(scrollback_dir(app)?.join(format!("{id}.bin")))
}

fn scrollback_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    let dir = app.path().app_cache_dir().map_err(AppError::io)?.join("scrollback");
    std::fs::create_dir_all(&dir).map_err(AppError::io)?;
    // Scrollback can contain secrets echoed in the terminal; keep the dir
    // owner-only. Windows' AppData\Local is already ACL-scoped to the user.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).map_err(AppError::io)?;
    }
    Ok(dir)
}

// True when the file has grown far enough past the cap to be worth a full
// rewrite. Amortizes trimming so it fires once per TRIM_SLACK_BYTES of growth
// rather than on every append past the cap.
fn should_trim(len: u64) -> bool {
    len > MAX_SCROLLBACK_BYTES + TRIM_SLACK_BYTES
}

// A session's open scrollback file, held across calls instead of being
// reopened per chunk — the reader thread calls append for every PTY output
// chunk (hundreds/sec for fast-scrolling output), so opening/closing a file
// handle per call was the hot path this replaces. `len` is tracked in memory
// so should_trim doesn't need a metadata() syscall on every write either.
struct ScrollbackWriter {
    file: BufWriter<File>,
    len: u64,
    // Bytes the ring-buffer trim has removed from the front since this writer
    // opened. Offsets handed out stay absolute across a trim: a position
    // published before a trim still addresses the same byte afterwards.
    dropped: u64,
    last_flush: Instant,
}

impl ScrollbackWriter {
    fn open(path: &Path) -> Result<Self, AppError> {
        let mut opts = OpenOptions::new();
        opts.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let file = opts.open(path).map_err(AppError::io)?;
        let len = file.metadata().map_err(AppError::io)?.len();
        Ok(Self {
            file: BufWriter::new(file),
            len,
            dropped: 0,
            last_flush: Instant::now(),
        })
    }

    fn flush(&mut self) -> Result<(), AppError> {
        self.file.flush().map_err(AppError::io)?;
        self.last_flush = Instant::now();
        Ok(())
    }

    // Absolute offset of the end of the bytes this writer has persisted — what a
    // reader has to replay to cover everything up to and including the last
    // chunk. A trim moves bytes off the front without moving the end.
    fn absolute_end(&self) -> u64 {
        self.dropped + self.len
    }

    // Write the chunk, then amortized-trim if the file has grown past the
    // cap. Flushes only every FLUSH_INTERVAL (or right before a trim, since
    // trimming reads the file back from disk) rather than after every write.
    // Reports the absolute end offset of the chunk just written.
    fn write_and_maybe_trim(&mut self, path: &Path, bytes: &[u8]) -> Result<u64, AppError> {
        self.file.write_all(bytes).map_err(AppError::io)?;
        self.len += bytes.len() as u64;

        if self.last_flush.elapsed() >= FLUSH_INTERVAL {
            self.flush()?;
        }

        if should_trim(self.len) {
            // The trim below reads the file straight off disk, so any bytes
            // still sitting in the buffer must land first.
            self.flush()?;
            let existing = std::fs::read(path).map_err(AppError::io)?;
            let trimmed = trim_to_cap(&existing, MAX_SCROLLBACK_BYTES as usize);
            std::fs::write(path, trimmed).map_err(AppError::io)?;
            self.dropped += (existing.len() - trimmed.len()) as u64;
            self.len = trimmed.len() as u64;
        }
        Ok(self.absolute_end())
    }
}

// Flushes id's buffered writer, if one is open; a no-op if none is (nothing
// has been appended yet, or the session was already closed). Only used by
// ScrollbackLocks::flush_all_blocking on app shutdown, to catch sessions
// still running (and so still holding a writer) at that point.
fn flush_blocking(locks: &ScrollbackLocks, id: &str) {
    let slot = locks.lock_for(id);
    let mut guard = slot.blocking_lock();
    if let Some(writer) = guard.as_mut() {
        let _ = writer.flush();
    }
}

// Drops id's buffered writer, if one is open (BufWriter's own Drop flushes it
// first), releasing its file handle instead of holding it open for the rest
// of the app's lifetime. A no-op — and importantly, one that does NOT create
// a map entry — if there is no writer for id. Used by the PTY reader thread
// once a session's process has exited: at that point nothing will append to
// this id again (unless a new pty_start reuses it, which just reopens).
pub fn close_blocking(locks: &ScrollbackLocks, id: &str) {
    if let Some(slot) = locks.get_if_present(id) {
        *slot.blocking_lock() = None;
    }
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
) -> Result<u64, AppError> {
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
) -> Result<u64, AppError> {
    let slot = locks.lock_for(id);
    let mut guard = slot.blocking_lock();
    if guard.is_none() {
        *guard = Some(ScrollbackWriter::open(path)?);
    }
    guard.as_mut().unwrap().write_and_maybe_trim(path, bytes)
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

// The bytes on disk still at or below the absolute offset `up_to`. `dropped` is
// what the trim already removed from the front, so it comes off the limit
// before it indexes the file.
fn prefix_at_or_below(file: &[u8], dropped: u64, up_to: u64) -> &[u8] {
    let take = up_to.saturating_sub(dropped).min(file.len() as u64);
    &file[..take as usize]
}

// AppHandle-independent core of scrollback_read: flush the session's writer (it
// may still hold recent chunks in its buffer), then read the file back off disk,
// narrowed to `up_to` when a replay mark was supplied.
fn read_blocking_at(
    path: &PathBuf,
    writer: &mut Option<ScrollbackWriter>,
    up_to: Option<u64>,
) -> Result<Vec<u8>, AppError> {
    let dropped = match writer.as_mut() {
        Some(writer) => {
            writer.flush()?;
            writer.dropped
        }
        None => 0,
    };
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(AppError::io(e)),
    };
    Ok(match up_to {
        None => bytes,
        Some(up_to) => prefix_at_or_below(&bytes, dropped, up_to).to_vec(),
    })
}

#[tauri::command]
pub async fn scrollback_read(
    app: AppHandle,
    locks: tauri::State<'_, ScrollbackLocks>,
    id: String,
    up_to: Option<u64>,
) -> Result<String, AppError> {
    let path = scrollback_path(&app, &id)?;
    let guard = locks.lock_for(&id).lock_owned().await;

    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = guard;
        read_blocking_at(&path, &mut guard, up_to).map(|bytes| STANDARD.encode(bytes))
    })
    .await
    .map_err(AppError::io)?
}

// Size of a session's scrollback file, or 0 when it has none yet. pty_start
// seeds the sink's published offset with this, so a live session that has not
// emitted a chunk yet still reports a mark instead of "replay nothing".
pub fn len_hint_blocking(
    app: &AppHandle,
    locks: &ScrollbackLocks,
    id: &str,
) -> Result<u64, AppError> {
    let path = scrollback_path(app, id)?;
    len_hint_at(&path, locks, id)
}

fn len_hint_at(path: &PathBuf, locks: &ScrollbackLocks, id: &str) -> Result<u64, AppError> {
    let slot = locks.lock_for(id);
    let mut guard = slot.blocking_lock();
    let dropped = match guard.as_mut() {
        Some(writer) => {
            writer.flush()?;
            writer.dropped
        }
        None => 0,
    };
    match std::fs::metadata(path) {
        Ok(metadata) => Ok(dropped + metadata.len()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(0),
        Err(e) => Err(AppError::io(e)),
    }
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
        // Drop any open writer before removing the file, so a fresh append
        // reopens a clean file rather than resuming on a handle whose
        // underlying file was just deleted out from under it.
        let mut guard = guard;
        *guard = None;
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

// Deletes the files of earlier runs that no saved pane names: those of panes that
// were closed, or never saved, before a quit or a crash. The margin spares what a
// second running copy of the app may still reopen.
const LEFTOVER_MARGIN: Duration = Duration::from_secs(24 * 60 * 60);

fn prune_dir(dir: &Path, keep: &HashSet<String>, started_at: SystemTime) -> Result<(), AppError> {
    let leftover_before = started_at - LEFTOVER_MARGIN;
    for entry in std::fs::read_dir(dir).map_err(AppError::io)?.flatten() {
        let path = entry.path();
        let is_scrollback = path.extension().is_some_and(|ext| ext == "bin");
        let kept = path.file_stem().is_some_and(|id| keep.contains(&*id.to_string_lossy()));
        let recent = !entry.metadata().and_then(|m| m.modified()).is_ok_and(|at| at < leftover_before);
        if is_scrollback && !kept && !recent {
            let _ = std::fs::remove_file(path);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn scrollback_prune(
    app: AppHandle,
    locks: tauri::State<'_, ScrollbackLocks>,
    keep: HashSet<String>,
) -> Result<(), AppError> {
    let dir = scrollback_dir(&app)?;
    let started_at = locks.started_at;
    tauri::async_runtime::spawn_blocking(move || prune_dir(&dir, &keep, started_at))
        .await
        .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;

    // Only leftovers go: not a saved pane's file, not one written in the last day,
    // and nothing that is not a scrollback file.
    #[test]
    fn prune_deletes_only_old_unnamed_files() {
        let dir = std::env::temp_dir().join(format!("atelier-scrollback-test-prune-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let started_at = SystemTime::now();
        let write = |name: &str, modified: SystemTime| {
            let file = File::create(dir.join(name)).unwrap();
            file.set_modified(modified).unwrap();
        };
        let earlier = started_at - LEFTOVER_MARGIN - Duration::from_secs(60);
        write("leftover.bin", earlier);
        write("saved.bin", earlier);
        write("new.bin", started_at + Duration::from_secs(1));
        write("recent.bin", started_at - Duration::from_secs(60));
        write("notes.txt", earlier);

        prune_dir(&dir, &HashSet::from(["saved".to_string()]), started_at).unwrap();

        let mut left: Vec<_> =
            std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(left, ["new.bin", "notes.txt", "recent.bin", "saved.bin"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // is_safe_id's own charset behavior is tested in id_validation.rs, where
    // it now lives — nothing scrollback-specific to re-test here.

    #[test]
    fn trim_to_cap_leaves_short_data_untouched() {
        assert_eq!(trim_to_cap(b"hello", 10), b"hello");
    }

    #[test]
    fn trim_to_cap_keeps_only_the_tail() {
        assert_eq!(trim_to_cap(b"abcdef", 3), b"def");
    }

    // ScrollbackWriter::write_and_maybe_trim is the pure file-IO core behind
    // append_bytes_blocking (called from the PTY reader thread) — exercised
    // directly against a scratch file so it doesn't need a Tauri AppHandle.
    #[test]
    fn write_and_maybe_trim_appends_across_multiple_calls() {
        let dir = std::env::temp_dir().join(format!("atelier-scrollback-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("append.bin");
        let _ = std::fs::remove_file(&path);

        let mut writer = ScrollbackWriter::open(&path).unwrap();
        writer.write_and_maybe_trim(&path, b"hello ").unwrap();
        writer.write_and_maybe_trim(&path, b"world").unwrap();
        writer.flush().unwrap();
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
        let mut writer = ScrollbackWriter::open(&path).unwrap();
        writer.write_and_maybe_trim(&path, &filler).unwrap();
        writer.flush().unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().len(), MAX_SCROLLBACK_BYTES + TRIM_SLACK_BYTES);

        writer.write_and_maybe_trim(&path, b"z").unwrap();
        writer.flush().unwrap();
        let len = std::fs::metadata(&path).unwrap().len();
        assert_eq!(len, MAX_SCROLLBACK_BYTES, "must be trimmed back down to the cap");
        assert_eq!(writer.len, MAX_SCROLLBACK_BYTES, "in-memory len must track the post-trim size");
        let contents = std::fs::read(&path).unwrap();
        assert_eq!(contents.last(), Some(&b'z'), "the newest byte must survive the trim");

        let _ = std::fs::remove_file(&path);
    }

    // The other half of the amortized-flush contract: once FLUSH_INTERVAL has
    // elapsed since the last flush, the NEXT write must flush automatically,
    // with no explicit flush() call.
    #[test]
    fn write_and_maybe_trim_flushes_automatically_once_the_interval_elapses() {
        let dir = std::env::temp_dir().join(format!("atelier-scrollback-test-interval-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("interval.bin");
        let _ = std::fs::remove_file(&path);

        let mut writer = ScrollbackWriter::open(&path).unwrap();
        writer.write_and_maybe_trim(&path, b"first").unwrap();
        assert_eq!(
            std::fs::read(&path).unwrap(),
            Vec::<u8>::new(),
            "still within the interval: must stay buffered"
        );

        writer.last_flush = Instant::now() - FLUSH_INTERVAL;
        writer.write_and_maybe_trim(&path, b"-second").unwrap();

        assert_eq!(
            std::fs::read(&path).unwrap(),
            b"first-second",
            "the interval elapsed: this write must flush automatically, with no explicit flush() call"
        );

        let _ = std::fs::remove_file(&path);
    }

    // The whole point of the buffered writer: small writes must NOT hit disk
    // until flushed (either explicitly, or because FLUSH_INTERVAL elapsed).
    #[test]
    fn small_writes_stay_buffered_until_flushed() {
        let dir = std::env::temp_dir().join(format!("atelier-scrollback-test-buf-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("buffered.bin");
        let _ = std::fs::remove_file(&path);

        let mut writer = ScrollbackWriter::open(&path).unwrap();
        writer.write_and_maybe_trim(&path, b"hi").unwrap();
        assert_eq!(
            std::fs::read(&path).unwrap(),
            Vec::<u8>::new(),
            "bytes below the buffer capacity must not be visible on disk before a flush"
        );

        writer.flush().unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"hi");

        let _ = std::fs::remove_file(&path);
    }

    // flush_blocking is what ScrollbackLocks::flush_all_blocking calls (once
    // per still-open session) on app shutdown — it must make a session's
    // buffered-but-unflushed bytes visible on disk.
    #[test]
    fn flush_blocking_makes_buffered_bytes_visible_on_disk() {
        let dir = std::env::temp_dir().join(format!("atelier-scrollback-test-flushblk-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("flush.bin");
        let _ = std::fs::remove_file(&path);
        let locks = ScrollbackLocks::default();

        append_bytes_blocking_at(&path, &locks, "id", b"hi").unwrap();
        assert_eq!(
            std::fs::read(&path).unwrap(),
            Vec::<u8>::new(),
            "must still be buffered before an explicit flush"
        );

        flush_blocking(&locks, "id");
        assert_eq!(std::fs::read(&path).unwrap(), b"hi");

        let _ = std::fs::remove_file(&path);
    }

    // close_blocking is what the PTY reader thread calls when a session's
    // process exits: it must flush buffered bytes AND release the file
    // handle (rather than just flushing and leaving it open for the rest of
    // the app's lifetime), so a later append reopens cleanly.
    #[test]
    fn close_blocking_flushes_and_releases_the_handle_so_a_later_append_reopens_cleanly() {
        let dir = std::env::temp_dir().join(format!("atelier-scrollback-test-closeblk-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("close.bin");
        let _ = std::fs::remove_file(&path);
        let locks = ScrollbackLocks::default();

        append_bytes_blocking_at(&path, &locks, "id", b"before").unwrap();
        close_blocking(&locks, "id");
        assert_eq!(
            std::fs::read(&path).unwrap(),
            b"before",
            "close must flush buffered bytes before releasing the handle"
        );

        append_bytes_blocking_at(&path, &locks, "id", b"-after").unwrap();
        flush_blocking(&locks, "id");
        assert_eq!(std::fs::read(&path).unwrap(), b"before-after");

        let _ = std::fs::remove_file(&path);
    }

    // The PTY reader thread calls close_blocking unconditionally on exit,
    // even for a scrollback id nothing was ever appended to (or one already
    // cleared) — it must not resurrect a permanently orphaned map entry.
    #[test]
    fn close_blocking_creates_no_entry_for_an_id_it_never_touched() {
        let locks = ScrollbackLocks::default();
        close_blocking(&locks, "never-appended");
        assert!(
            locks.generation_for("never-appended").is_none(),
            "close_blocking must not create a map entry for an id with no writer"
        );
    }

    // flush_all_blocking must flush every open session, not just one id.
    #[test]
    fn flush_all_blocking_flushes_every_open_session() {
        let dir = std::env::temp_dir().join(format!("atelier-scrollback-test-flushall-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path_a = dir.join("a.bin");
        let path_b = dir.join("b.bin");
        let _ = std::fs::remove_file(&path_a);
        let _ = std::fs::remove_file(&path_b);
        let locks = ScrollbackLocks::default();

        append_bytes_blocking_at(&path_a, &locks, "id-a", b"aaa").unwrap();
        append_bytes_blocking_at(&path_b, &locks, "id-b", b"bbb").unwrap();

        locks.flush_all_blocking();

        assert_eq!(std::fs::read(&path_a).unwrap(), b"aaa");
        assert_eq!(std::fs::read(&path_b).unwrap(), b"bbb");

        let _ = std::fs::remove_file(&path_a);
        let _ = std::fs::remove_file(&path_b);
    }

    // The updater runs the exit flush from inside an async command on Windows,
    // where a tokio blocking_lock panics and the installer never starts.
    #[test]
    fn flush_all_blocking_works_inside_the_async_runtime() {
        let dir = std::env::temp_dir().join(format!("atelier-scrollback-test-flushasync-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("async.bin");
        let _ = std::fs::remove_file(&path);
        let locks = ScrollbackLocks::default();
        append_bytes_blocking_at(&path, &locks, "id", b"hi").unwrap();

        tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(async { locks.flush_all_blocking() });

        assert_eq!(std::fs::read(&path).unwrap(), b"hi");
        let _ = std::fs::remove_file(&path);
    }

    // scrollback_clear's contract (verified here at the writer-slot level
    // rather than through the full Tauri command, per the Tauri-IPC-wrapper
    // testing exemption): once cleared, a subsequent append must reopen a
    // fresh writer rather than resuming on a stale, now-deleted file handle.
    #[test]
    fn clearing_the_writer_slot_lets_a_later_append_reopen_a_fresh_file() {
        let dir = std::env::temp_dir().join(format!("atelier-scrollback-test-clear-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("clear.bin");
        let _ = std::fs::remove_file(&path);
        let locks = ScrollbackLocks::default();

        append_bytes_blocking_at(&path, &locks, "id", b"before").unwrap();
        flush_blocking(&locks, "id");
        assert_eq!(std::fs::read(&path).unwrap(), b"before");

        // Mirrors scrollback_clear: drop the writer slot, then delete the file.
        *locks.lock_for("id").blocking_lock() = None;
        std::fs::remove_file(&path).unwrap();

        append_bytes_blocking_at(&path, &locks, "id", b"after").unwrap();
        flush_blocking(&locks, "id");
        assert_eq!(std::fs::read(&path).unwrap(), b"after");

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
        flush_blocking(&locks, "id");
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
        flush_blocking(&locks, "same");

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
        flush_blocking(&locks, "id-a");
        flush_blocking(&locks, "id-b");

        assert!(!std::sync::Arc::ptr_eq(&locks.lock_for("id-a"), &locks.lock_for("id-b")));
        assert_eq!(std::fs::read(&path_a).unwrap(), b"aaa");
        assert_eq!(std::fs::read(&path_b).unwrap(), b"bbb");

        let _ = std::fs::remove_file(&path_a);
        let _ = std::fs::remove_file(&path_b);
    }

    // Fresh scratch file per test, so the absolute-offset tests below never
    // inherit bytes from an earlier run.
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir()
            .join(format!("atelier-scrollback-test-{}-{}", name, std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("{name}.bin"));
        let _ = std::fs::remove_file(&path);
        path
    }

    // The reader thread publishes this offset with each chunk so pty_attach can
    // report how much of the file the replay must cover.
    #[test]
    fn append_reports_the_absolute_end_offset() {
        let path = scratch("offset");
        let locks = ScrollbackLocks::default();

        assert_eq!(append_bytes_blocking_at(&path, &locks, "id", b"hello ").unwrap(), 6);
        assert_eq!(append_bytes_blocking_at(&path, &locks, "id", b"world").unwrap(), 11);

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn read_blocking_at_returns_only_the_prefix_at_or_below_the_limit() {
        let path = scratch("prefix");
        let locks = ScrollbackLocks::default();
        append_bytes_blocking_at(&path, &locks, "id", b"hello world").unwrap();

        let slot = locks.lock_for("id");
        let mut writer = slot.blocking_lock();
        assert_eq!(read_blocking_at(&path, &mut writer, Some(6)).unwrap(), b"hello ");
        assert_eq!(read_blocking_at(&path, &mut writer, None).unwrap(), b"hello world");

        let _ = std::fs::remove_file(&path);
    }

    // Trimming rewrites the file from the front, so a position captured before
    // the trim must still address the same byte afterwards.
    #[test]
    fn read_blocking_at_subtracts_the_dropped_front_from_the_limit() {
        let path = scratch("trim-offset");
        let locks = ScrollbackLocks::default();

        let filler = vec![b'a'; (MAX_SCROLLBACK_BYTES + TRIM_SLACK_BYTES) as usize];
        append_bytes_blocking_at(&path, &locks, "id", &filler).unwrap();
        // One more byte tips it past the threshold and triggers the trim.
        let end = append_bytes_blocking_at(&path, &locks, "id", b"z").unwrap();

        let slot = locks.lock_for("id");
        let mut writer = slot.blocking_lock();
        let dropped = writer.as_ref().unwrap().dropped;
        assert!(dropped > 0, "the trim must have dropped a front prefix");
        assert_eq!(end, dropped + MAX_SCROLLBACK_BYTES);

        let surviving = read_blocking_at(&path, &mut writer, Some(end)).unwrap();
        assert_eq!(surviving.len(), MAX_SCROLLBACK_BYTES as usize);
        assert_eq!(surviving.last(), Some(&b'z'));
        assert_eq!(surviving, std::fs::read(&path).unwrap());

        assert!(read_blocking_at(&path, &mut writer, Some(dropped)).unwrap().is_empty());
        assert!(read_blocking_at(&path, &mut writer, Some(dropped - 1)).unwrap().is_empty());

        let _ = std::fs::remove_file(&path);
    }

    // What pty_start seeds the published offset with before the first chunk of a
    // fresh session lands: the file's size, or 0 when there is no file yet.
    #[test]
    fn scrollback_len_hint_reports_the_file_size_or_zero() {
        let path = scratch("len-hint");
        let locks = ScrollbackLocks::default();

        assert_eq!(len_hint_at(&path, &locks, "id").unwrap(), 0);

        append_bytes_blocking_at(&path, &locks, "id", b"hello ").unwrap();
        append_bytes_blocking_at(&path, &locks, "id", b"world").unwrap();
        assert_eq!(len_hint_at(&path, &locks, "id").unwrap(), 11);

        let _ = std::fs::remove_file(&path);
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
