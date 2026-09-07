use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::{HashMap, HashSet};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

// A watcher plus the flag that cancels its in-flight coalescing timers. Set
// to false on `stop_git_watch` so a batch thread already mid-sleep doesn't
// emit `git-changed` for a folder that is no longer watched. A restart
// (`start_git_watch` on an already-watched folder) leaves it alone: the
// folder is still watched under the same key, so a change collected by the
// outgoing watcher is still a real, worth-reporting change.
pub struct WatchHandle {
    #[allow(dead_code)] // held only so the watcher is dropped (stops watching) with the handle
    watcher: RecommendedWatcher,
    alive: Arc<AtomicBool>,
}

pub struct WatcherMap(pub Mutex<HashMap<String, WatchHandle>>);

impl Default for WatcherMap {
    fn default() -> Self {
        Self(Mutex::new(HashMap::new()))
    }
}

// Heavy generated directories that never affect git status. Matched on any path
// component so a tool churning them (npm install, cargo build) can't storm the
// watcher. Used as the fallback when the folder isn't a git repo; inside a repo,
// libgit2's ignore rules (incl. project .gitignore) are authoritative.
const IGNORED_DIRS: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".turbo",
    "coverage",
    ".venv",
    "__pycache__",
];

// Burst window: raw `notify` events landing within this window of each other
// are coalesced into a single deduplicated set of paths before any libgit2
// ignore-check runs, so a `pnpm install` or `cargo build` pays for one batch
// instead of one libgit2 call per file event.
const COALESCE_WINDOW: Duration = Duration::from_millis(200);

fn in_ignored_dir(path: &Path) -> bool {
    path.components().any(|c| {
        matches!(c, std::path::Component::Normal(name)
            if IGNORED_DIRS.iter().any(|d| name == OsStr::new(d)))
    })
}

// Cheap, libgit2-free filter: whether a path is even worth carrying into the
// coalesced batch. Skips the `.git` directory and the static heavy-dir list.
fn cheap_filter(path: &Path, git_path: &Path) -> bool {
    !path.starts_with(git_path) && !in_ignored_dir(path)
}

// Caches per-directory ignore decisions. Directories generated wholesale by a
// build/install (many uniquely-named files) pay for a single libgit2 call on
// the directory itself; once known-ignored, every file under it is skipped
// with no further libgit2 calls. A directory found NOT ignored still falls
// through to a per-file check, since some ignore rules are file-specific.
struct IgnoreCache(Mutex<HashMap<PathBuf, bool>>);

impl IgnoreCache {
    fn new() -> Self {
        Self(Mutex::new(HashMap::new()))
    }

    fn is_ignored(&self, repo: &git2::Repository, rel: &Path) -> bool {
        let dir = rel.parent().unwrap_or_else(|| Path::new(""));
        if !dir.as_os_str().is_empty() {
            let cached = self.0.lock().unwrap_or_else(|e| e.into_inner()).get(dir).copied();
            match cached {
                Some(true) => return true,
                Some(false) => {}
                None => {
                    let mut dir_str = dir.to_string_lossy().replace('\\', "/");
                    dir_str.push('/');
                    let dir_ignored = repo.is_path_ignored(&dir_str).unwrap_or(false);
                    self.0
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .insert(dir.to_path_buf(), dir_ignored);
                    if dir_ignored {
                        return true;
                    }
                }
            }
        }
        repo.is_path_ignored(rel.to_string_lossy().replace('\\', "/"))
            .unwrap_or(false)
    }

    // A `.gitignore` edit can change which directories/files are ignored, so
    // any cached decision must be dropped when one changes mid-session.
    fn clear(&self) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }

    #[cfg(test)]
    fn cached_dir_count(&self) -> usize {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).len()
    }
}

// Whether a changed path should trigger a git-status refresh. Skips the `.git`
// directory, common heavy dirs, and anything git itself ignores.
fn should_refresh(
    path: &Path,
    git_path: &Path,
    repo: Option<&git2::Repository>,
    cache: &IgnoreCache,
) -> bool {
    if !cheap_filter(path, git_path) {
        return false;
    }
    if let Some(repo) = repo {
        if let Some(workdir) = repo.workdir() {
            if let Ok(rel) = path.strip_prefix(workdir) {
                if cache.is_ignored(repo, rel) {
                    return false;
                }
            }
        }
    }
    true
}

// Applied once per coalesced batch: true if any path in the (deduplicated)
// batch should trigger a refresh.
fn evaluate_batch(
    paths: &HashSet<PathBuf>,
    git_path: &Path,
    repo: Option<&git2::Repository>,
    cache: &IgnoreCache,
) -> bool {
    paths.iter().any(|p| should_refresh(p, git_path, repo, cache))
}

#[tauri::command]
pub fn start_git_watch(folder: String, app: AppHandle) -> Result<(), String> {
    let state = app.state::<WatcherMap>();
    // Drop any existing watcher for this folder before creating a new one.
    // Its `alive` flag is left untouched: the folder is still watched under
    // the same key, so a batch the outgoing watcher already collected is
    // still worth reporting once its coalescing timer fires.
    {
        let mut map = state.0.lock().unwrap_or_else(|e| e.into_inner());
        map.remove(&folder);
    }

    let git_path = std::path::Path::new(&folder).join(".git");
    let folder_clone = folder.clone();
    let app_clone = app.clone();
    let repo = Arc::new(Mutex::new(git2::Repository::discover(&folder).ok()));
    let ignore_cache = Arc::new(IgnoreCache::new());
    let pending: Arc<Mutex<HashSet<PathBuf>>> = Arc::new(Mutex::new(HashSet::new()));
    let scheduled = Arc::new(Mutex::new(false));
    let alive = Arc::new(AtomicBool::new(true));
    let alive_clone = Arc::clone(&alive);

    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        if !matches!(
            event.kind,
            EventKind::Modify(_) | EventKind::Create(_) | EventKind::Remove(_)
        ) {
            return;
        }

        {
            let mut pending = pending.lock().unwrap_or_else(|e| e.into_inner());
            for p in &event.paths {
                if cheap_filter(p, &git_path) {
                    pending.insert(p.clone());
                }
            }
        }

        {
            let mut sched = scheduled.lock().unwrap_or_else(|e| e.into_inner());
            if *sched {
                return;
            }
            *sched = true;
        }

        let pending = Arc::clone(&pending);
        let scheduled = Arc::clone(&scheduled);
        let repo = Arc::clone(&repo);
        let ignore_cache = Arc::clone(&ignore_cache);
        let alive = Arc::clone(&alive_clone);
        let git_path = git_path.clone();
        let app = app_clone.clone();
        let folder = folder_clone.clone();

        std::thread::spawn(move || {
            std::thread::sleep(COALESCE_WINDOW);

            // Reset before draining: a path inserted between the drain and
            // this reset would otherwise sit in `pending` with `scheduled`
            // already false and no timer left to flush it. Resetting first
            // means any such insert instead sees `scheduled == false` and
            // spawns a fresh batch of its own.
            *scheduled.lock().unwrap_or_else(|e| e.into_inner()) = false;
            let batch = {
                let mut pending = pending.lock().unwrap_or_else(|e| e.into_inner());
                std::mem::take(&mut *pending)
            };

            if !alive.load(Ordering::Relaxed) {
                return;
            }

            // A changed `.gitignore` can change what's ignored, so drop any
            // cached decisions before evaluating this batch.
            if batch
                .iter()
                .any(|p| p.file_name() == Some(OsStr::new(".gitignore")))
            {
                ignore_cache.clear();
            }

            let repo_guard = repo.lock().unwrap_or_else(|e| e.into_inner());
            if evaluate_batch(&batch, &git_path, repo_guard.as_ref(), &ignore_cache)
                && alive.load(Ordering::Relaxed)
            {
                let _ = app.emit("git-changed", &folder);
            }
        });
    })
    .map_err(|e| e.to_string())?;

    watcher
        .watch(std::path::Path::new(&folder), RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    let mut map = state.0.lock().unwrap_or_else(|e| e.into_inner());
    map.insert(folder, WatchHandle { watcher, alive });
    Ok(())
}

#[tauri::command]
pub fn stop_git_watch(folder: String, app: AppHandle) -> Result<(), String> {
    let state = app.state::<WatcherMap>();
    let mut map = state.0.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(handle) = map.remove(&folder) {
        handle.alive.store(false, Ordering::Relaxed);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    #[test]
    fn ignores_heavy_dir_components() {
        assert!(in_ignored_dir(Path::new("/repo/node_modules/pkg/index.js")));
        assert!(in_ignored_dir(Path::new("/repo/target/debug/foo")));
        assert!(in_ignored_dir(Path::new("/repo/app/dist/bundle.js")));
        assert!(in_ignored_dir(Path::new("/repo/__pycache__/x.pyc")));
    }

    #[test]
    fn keeps_normal_source_paths() {
        assert!(!in_ignored_dir(Path::new("/repo/src/main.rs")));
        // Substring of an ignored name must not match a different component.
        assert!(!in_ignored_dir(Path::new("/repo/src/node_modules_helper.ts")));
        assert!(!in_ignored_dir(Path::new("/repo/targeting/foo")));
    }

    #[test]
    fn should_refresh_skips_git_and_heavy_dirs_without_repo() {
        let git_path = Path::new("/repo/.git");
        let cache = IgnoreCache::new();
        assert!(!should_refresh(Path::new("/repo/.git/index"), git_path, None, &cache));
        assert!(!should_refresh(
            Path::new("/repo/node_modules/pkg/index.js"),
            git_path,
            None,
            &cache
        ));
        assert!(should_refresh(Path::new("/repo/src/main.rs"), git_path, None, &cache));
    }

    fn temp_dir() -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let n = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir()
            .join(format!("atelier_watcher_test_{}_{}", std::process::id(), n));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn should_refresh_respects_gitignore_in_repo() {
        let dir = temp_dir();
        let repo = git2::Repository::init(&dir).unwrap();
        std::fs::write(dir.join(".gitignore"), "secret.txt\nlogs/\n").unwrap();
        let git_path = dir.join(".git");
        let cache = IgnoreCache::new();

        // Ignored by the project .gitignore.
        assert!(!should_refresh(&dir.join("secret.txt"), &git_path, Some(&repo), &cache));
        assert!(!should_refresh(
            &dir.join("logs/app.log"),
            &git_path,
            Some(&repo),
            &cache
        ));
        // A tracked source file still triggers a refresh.
        assert!(should_refresh(&dir.join("src/main.rs"), &git_path, Some(&repo), &cache));
        // The static heavy-dir set still applies inside a repo.
        assert!(!should_refresh(
            &dir.join("node_modules/pkg/index.js"),
            &git_path,
            Some(&repo),
            &cache
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn should_refresh_normalizes_native_separators_for_file_level_ignore_check() {
        let dir = temp_dir();
        let repo = git2::Repository::init(&dir).unwrap();
        std::fs::write(dir.join(".gitignore"), "src/secret.txt\n").unwrap();
        let git_path = dir.join(".git");
        let cache = IgnoreCache::new();

        // Two-step join produces a path joined with the platform's native
        // separator (backslash on Windows), matching what a real `notify`
        // event reports — unlike a single string literal containing a
        // literal forward slash.
        let ignored = dir.join("src").join("secret.txt");
        let tracked = dir.join("src").join("main.rs");

        assert!(!should_refresh(&ignored, &git_path, Some(&repo), &cache));
        assert!(should_refresh(&tracked, &git_path, Some(&repo), &cache));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ignore_cache_caches_ignored_directory_decision() {
        let dir = temp_dir();
        let repo = git2::Repository::init(&dir).unwrap();
        std::fs::write(dir.join(".gitignore"), "logs/\n").unwrap();
        let cache = IgnoreCache::new();

        // Many uniquely-named files under the same ignored directory (as a
        // build tool would produce) should all resolve to ignored, backed by
        // a single cached directory-level decision.
        assert!(cache.is_ignored(&repo, Path::new("logs/build-a1b2.log")));
        assert!(cache.is_ignored(&repo, Path::new("logs/build-c3d4.log")));
        assert!(cache.is_ignored(&repo, Path::new("logs/nested/deep.log")));
        assert_eq!(cache.cached_dir_count(), 2); // "logs" and "logs/nested"

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ignore_cache_falls_through_to_file_level_check_for_non_ignored_dir() {
        let dir = temp_dir();
        let repo = git2::Repository::init(&dir).unwrap();
        std::fs::write(dir.join(".gitignore"), "src/secret.txt\n").unwrap();
        let cache = IgnoreCache::new();

        // The directory itself isn't ignored, so a sibling file must still
        // resolve correctly rather than inheriting a cached "not ignored".
        assert!(cache.is_ignored(&repo, Path::new("src/secret.txt")));
        assert!(!cache.is_ignored(&repo, Path::new("src/main.rs")));
        assert_eq!(cache.cached_dir_count(), 1); // "src", recorded as not-ignored

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn evaluate_batch_true_when_any_path_is_relevant() {
        let dir = temp_dir();
        let repo = git2::Repository::init(&dir).unwrap();
        std::fs::write(dir.join(".gitignore"), "logs/\n").unwrap();
        let git_path = dir.join(".git");
        let cache = IgnoreCache::new();

        let mut batch = HashSet::new();
        batch.insert(dir.join("logs/a.log"));
        batch.insert(dir.join("logs/b.log"));
        batch.insert(dir.join("src/main.rs"));

        assert!(evaluate_batch(&batch, &git_path, Some(&repo), &cache));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn evaluate_batch_false_when_all_paths_ignored() {
        let dir = temp_dir();
        let repo = git2::Repository::init(&dir).unwrap();
        std::fs::write(dir.join(".gitignore"), "logs/\n").unwrap();
        let git_path = dir.join(".git");
        let cache = IgnoreCache::new();

        let mut batch = HashSet::new();
        batch.insert(dir.join("logs/a.log"));
        batch.insert(dir.join("logs/b.log"));
        batch.insert(dir.join("node_modules/pkg/index.js"));

        assert!(!evaluate_batch(&batch, &git_path, Some(&repo), &cache));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cheap_filter_skips_git_dir_and_heavy_dirs_without_libgit2() {
        let git_path = Path::new("/repo/.git");
        assert!(!cheap_filter(Path::new("/repo/.git/index"), git_path));
        assert!(!cheap_filter(Path::new("/repo/target/debug/foo"), git_path));
        assert!(cheap_filter(Path::new("/repo/src/main.rs"), git_path));
    }
}
