use crate::commands::pending_registry::{start_or_reject, stop_or_mark_pending};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct FileWatcherMap {
    watchers: Mutex<HashMap<String, RecommendedWatcher>>,
    // See pending_registry: a pane can unmount (stop_file_watch) while its
    // start_file_watch is still in flight.
    pending_stops: Mutex<HashSet<String>>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FileChangedEvent {
    id: String,
}

// Whether a raw filesystem event should trigger a reload: only modify/create/
// remove kinds (skips pure metadata "access" events), and only when one of
// the event's paths names the watched file. Compared by file name rather than
// full path equality: the watch itself already confines events to `target`'s
// parent directory (non-recursive), and notify's backend (e.g. Windows'
// ReadDirectoryChangesW) can report that directory in a normalized/prefixed
// form that never equals the frontend-supplied, un-normalized `target` path
// byte-for-byte — an exact-path comparison would then silently never match.
fn is_relevant(kind: EventKind, event_paths: &[PathBuf], target: &Path) -> bool {
    let Some(target_name) = target.file_name() else {
        return false;
    };
    matches!(kind, EventKind::Modify(_) | EventKind::Create(_) | EventKind::Remove(_))
        && event_paths.iter().any(|p| p.file_name() == Some(target_name))
}

// Watches the file's parent directory (non-recursive) rather than the file
// itself: many editors save by writing a temp file and renaming it over the
// original, which on some platforms invalidates an inode-based watch on the
// original path. Watching the parent and filtering by file name (see
// is_relevant) survives that rename-over-original pattern.
#[tauri::command]
pub fn start_file_watch(app: AppHandle, id: String, path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    let parent = target
        .parent()
        .ok_or_else(|| "file path has no parent directory".to_string())?
        .to_path_buf();

    let app_c = app.clone();
    let id_c = id.clone();
    let target_c = target.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        if is_relevant(event.kind, &event.paths, &target_c) {
            let _ = app_c.emit("file-changed", FileChangedEvent { id: id_c.clone() });
        }
    })
    .map_err(|e| e.to_string())?;

    watcher
        .watch(&parent, RecursiveMode::NonRecursive)
        .map_err(|e| e.to_string())?;

    let state = app.state::<FileWatcherMap>();
    let mut watchers = state.watchers.lock().unwrap_or_else(|e| e.into_inner());
    let mut pending = state.pending_stops.lock().unwrap_or_else(|e| e.into_inner());
    let _ = start_or_reject(&mut watchers, &mut pending, id, watcher);
    Ok(())
}

#[tauri::command]
pub fn stop_file_watch(app: AppHandle, id: String) {
    let state = app.state::<FileWatcherMap>();
    let mut watchers = state.watchers.lock().unwrap_or_else(|e| e.into_inner());
    let mut pending = state.pending_stops.lock().unwrap_or_else(|e| e.into_inner());
    stop_or_mark_pending(&mut watchers, &mut pending, &id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relevant_for_modify_create_and_remove_on_the_same_file() {
        let target = Path::new("/repo/foo.rs");
        for kind in [
            EventKind::Modify(notify::event::ModifyKind::Any),
            EventKind::Create(notify::event::CreateKind::Any),
            EventKind::Remove(notify::event::RemoveKind::Any),
        ] {
            assert!(is_relevant(kind, &[PathBuf::from("/repo/foo.rs")], target));
        }
    }

    #[test]
    fn not_relevant_for_a_sibling_file_in_the_same_directory() {
        let target = Path::new("/repo/foo.rs");
        assert!(!is_relevant(
            EventKind::Modify(notify::event::ModifyKind::Any),
            &[PathBuf::from("/repo/bar.rs")],
            target,
        ));
    }

    #[test]
    fn not_relevant_for_access_events() {
        let target = Path::new("/repo/foo.rs");
        assert!(!is_relevant(
            EventKind::Access(notify::event::AccessKind::Any),
            &[PathBuf::from("/repo/foo.rs")],
            target,
        ));
    }

    #[test]
    fn relevant_when_target_is_one_of_several_changed_paths() {
        // A rename-over-original save reports both the temp and final paths
        // in the same event; only one of them needs to match.
        let target = Path::new("/repo/foo.rs");
        assert!(is_relevant(
            EventKind::Modify(notify::event::ModifyKind::Any),
            &[PathBuf::from("/repo/foo.rs.tmp"), PathBuf::from("/repo/foo.rs")],
            target,
        ));
    }

    #[test]
    fn relevant_even_when_the_reported_directory_differs_from_the_watched_one() {
        // The watch itself already confines events to target's parent directory
        // (non-recursive), so matching by file name alone still can't cross into
        // an unrelated file — but it does mean a differently-normalized parent
        // (e.g. a `\\?\`-prefixed path on Windows or a symlink-resolved one on macOS) still matches.
        let target = Path::new("/repo/foo.rs");
        let reported = if cfg!(windows) { r"\\?\C:\repo\foo.rs" } else { "/private/repo/foo.rs" };
        assert!(is_relevant(
            EventKind::Modify(notify::event::ModifyKind::Any),
            &[PathBuf::from(reported)],
            target,
        ));
    }

    #[test]
    fn not_relevant_when_the_target_has_no_file_name() {
        let target = Path::new("/");
        assert!(!is_relevant(
            EventKind::Modify(notify::event::ModifyKind::Any),
            &[PathBuf::from("/")],
            target,
        ));
    }

    #[test]
    fn not_relevant_for_no_changed_paths() {
        let target = Path::new("/repo/foo.rs");
        assert!(!is_relevant(EventKind::Modify(notify::event::ModifyKind::Any), &[], target));
    }
}
