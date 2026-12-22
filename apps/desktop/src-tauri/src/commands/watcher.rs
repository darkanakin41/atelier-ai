use ignore::WalkBuilder;
use notify::{ErrorKind, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::{HashMap, HashSet};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::thread::JoinHandle;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

// FSEvents and ReadDirectoryChangesW cover a whole tree with one handle.
// inotify needs one watch per directory, so there Atelier picks the
// directories itself instead of registering `node_modules` and `target`.
const NATIVE_RECURSIVE: bool = cfg!(any(windows, target_os = "macos"));

// Empty while the watcher is still being set up. Its lock is held for the
// whole setup, so a batch that found a new directory waits for it.
type WatcherSlot = Mutex<Option<RecommendedWatcher>>;

// A watcher plus the flag that cancels its in-flight coalescing timers. Set
// to false on `stop_git_watch` so a batch thread already mid-sleep doesn't
// emit `git-changed` for a folder that is no longer watched. A restart
// (`start_git_watch` on an already-watched folder) leaves it alone: the
// folder is still watched under the same key, so a change collected by the
// outgoing watcher is still a real, worth-reporting change.
pub struct WatchHandle {
    #[allow(dead_code)] // held only so the watcher is dropped (stops watching) with the handle
    watcher: Arc<WatcherSlot>,
    alive: Arc<AtomicBool>,
}

pub struct WatcherMap(pub Mutex<HashMap<String, WatchHandle>>);

impl Default for WatcherMap {
    fn default() -> Self {
        Self(Mutex::new(HashMap::new()))
    }
}

impl WatcherMap {
    fn start(
        &self,
        folder: String,
        on_change: impl Fn() + Send + Sync + 'static,
        add_watches: impl FnOnce(&FolderWatch, &mut RecommendedWatcher) -> notify::Result<()> + Send + 'static,
    ) -> JoinHandle<()> {
        let alive = Arc::new(AtomicBool::new(true));
        let watcher = Arc::new(WatcherSlot::default());
        let root = PathBuf::from(&folder);
        // Replacing an existing entry leaves its `alive` flag untouched: the folder
        // is still watched under the same key, so a batch the outgoing watcher
        // already collected is still worth reporting once its timer fires.
        self.0.lock().unwrap_or_else(|e| e.into_inner()).insert(
            folder,
            WatchHandle { watcher: Arc::clone(&watcher), alive: Arc::clone(&alive) },
        );
        std::thread::spawn(move || {
            let watch = FolderWatch::new(root.clone(), alive, on_change);
            if let Err(e) = watch.open(&watcher, add_watches) {
                eprintln!("[watcher] {}: {e}", root.display());
            }
        })
    }

    fn stop(&self, folder: &str) {
        let mut map = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(handle) = map.remove(folder) {
            handle.alive.store(false, Ordering::Relaxed);
        }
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

// Where git keeps the state of the watched folder. In a linked worktree both
// directories are outside the folder: `own` holds its HEAD and index, `common`
// the refs it shares with the main checkout.
struct GitDirs {
    own: PathBuf,
    common: PathBuf,
}

impl GitDirs {
    fn of(folder: &Path, repo: Option<&git2::Repository>) -> Self {
        match repo {
            Some(repo) => Self { own: repo.path().to_path_buf(), common: repo.commondir().to_path_buf() },
            None => Self { own: folder.join(".git"), common: folder.join(".git") },
        }
    }

    // Whether a path inside a git directory is HEAD, the index or a ref, as
    // opposed to objects, logs and lock files. `None` outside git directories.
    fn is_state(&self, path: &Path) -> Option<bool> {
        let (rest, shared_only) = if let Ok(rest) = path.strip_prefix(&self.own) {
            (rest, false)
        } else if let Ok(rest) = path.strip_prefix(&self.common) {
            (rest, true)
        } else {
            let mut components = path.components();
            components.find(|c| c.as_os_str() == ".git")?;
            (components.as_path(), false)
        };
        if rest.extension() == Some(OsStr::new("lock")) {
            return Some(false);
        }
        let is_ref = rest.starts_with("refs") || rest == Path::new("packed-refs");
        let is_own_state = rest == Path::new("index")
            || rest.to_str().is_some_and(|name| {
                !name.contains(['/', '\\']) && name.ends_with("HEAD") && name != "FETCH_HEAD"
            });
        Some(is_ref || (!shared_only && is_own_state))
    }
}

// Cheap, libgit2-free filter: whether a path is even worth carrying into the
// coalesced batch. Skips git's own churn and the static heavy-dir list.
fn cheap_filter(path: &Path, git: &GitDirs) -> bool {
    git.is_state(path).unwrap_or_else(|| !in_ignored_dir(path))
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

// Whether a changed path should trigger a git-status refresh: git state, or a
// file outside the common heavy dirs that git itself doesn't ignore.
fn should_refresh(
    path: &Path,
    git: &GitDirs,
    repo: Option<&git2::Repository>,
    cache: &IgnoreCache,
) -> bool {
    if !cheap_filter(path, git) {
        return false;
    }
    if git.is_state(path).is_some() {
        return true;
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
    git: &GitDirs,
    repo: Option<&git2::Repository>,
    cache: &IgnoreCache,
) -> bool {
    paths.iter().any(|p| should_refresh(p, git, repo, cache))
}

// Every directory of `folder` that git doesn't ignore, limited to the subtrees
// in `within`. The walk starts at the folder even for a subtree, so the ignore
// rules above that subtree apply to it.
fn watchable_dirs(folder: &Path, within: Vec<PathBuf>) -> impl Iterator<Item = PathBuf> {
    WalkBuilder::new(folder)
        .hidden(false)
        .ignore(false)
        .filter_entry(move |entry| {
            let path = entry.path();
            let name = entry.file_name();
            entry.depth() == 0
                || (name != OsStr::new(".git")
                    && !IGNORED_DIRS.iter().any(|d| name == OsStr::new(d))
                    && within.iter().any(|dir| path.starts_with(dir) || dir.starts_with(path)))
        })
        .build()
        .flatten()
        .filter(|entry| entry.depth() == 0 || entry.file_type().is_some_and(|t| t.is_dir()))
        .map(|entry| entry.into_path())
}

// A directory can vanish or be unreadable, which must not end the whole watch;
// running out of inotify watches must.
fn watch_dir(watcher: &mut impl Watcher, dir: &Path, mode: RecursiveMode) -> notify::Result<()> {
    match watcher.watch(dir, mode) {
        Err(e) if !matches!(e.kind, ErrorKind::MaxFilesWatch) => Ok(()),
        result => result,
    }
}

struct FolderWatch {
    folder: PathBuf,
    git: GitDirs,
    repo: Mutex<Option<git2::Repository>>,
    ignore_cache: IgnoreCache,
    pending: Mutex<HashSet<PathBuf>>,
    scheduled: Mutex<bool>,
    alive: Arc<AtomicBool>,
    on_change: Box<dyn Fn() + Send + Sync>,
}

impl FolderWatch {
    fn new(folder: PathBuf, alive: Arc<AtomicBool>, on_change: impl Fn() + Send + Sync + 'static) -> Arc<Self> {
        let repo = git2::Repository::discover(&folder).ok();
        Arc::new(Self {
            git: GitDirs::of(&folder, repo.as_ref()),
            folder,
            repo: Mutex::new(repo),
            ignore_cache: IgnoreCache::new(),
            pending: Mutex::new(HashSet::new()),
            scheduled: Mutex::new(false),
            alive,
            on_change: Box::new(on_change),
        })
    }

    fn open(
        self: &Arc<Self>,
        slot: &Arc<WatcherSlot>,
        add_watches: impl FnOnce(&Self, &mut RecommendedWatcher) -> notify::Result<()>,
    ) -> notify::Result<()> {
        let mut current = slot.lock().unwrap_or_else(|e| e.into_inner());
        let watch = Arc::clone(self);
        // Weak: the slot owns the watcher that owns this closure.
        let weak_slot = Arc::downgrade(slot);
        let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            if let Ok(event) = res {
                watch.collect(event, &weak_slot);
            }
        })?;
        add_watches(self, &mut watcher)?;
        *current = Some(watcher);
        Ok(())
    }

    fn watch_all(&self, watcher: &mut RecommendedWatcher) -> notify::Result<()> {
        if NATIVE_RECURSIVE {
            watcher.watch(&self.folder, RecursiveMode::Recursive)?;
        } else {
            self.watch_subtrees(watcher, vec![self.folder.clone()])?;
        }
        self.watch_git_dirs(watcher)
    }

    fn watch_subtrees(&self, watcher: &mut impl Watcher, within: Vec<PathBuf>) -> notify::Result<()> {
        for dir in watchable_dirs(&self.folder, within) {
            watch_dir(watcher, &dir, RecursiveMode::NonRecursive)?;
            let nested_git = dir.join(".git");
            if nested_git.is_dir() {
                watch_dir(watcher, &nested_git, RecursiveMode::NonRecursive)?;
            }
        }
        Ok(())
    }

    fn watch_git_dirs(&self, watcher: &mut RecommendedWatcher) -> notify::Result<()> {
        let refs = self.git.common.join("refs");
        for (dir, mode) in [
            (&self.git.own, RecursiveMode::NonRecursive),
            (&self.git.common, RecursiveMode::NonRecursive),
            (&refs, RecursiveMode::Recursive),
        ] {
            if !(NATIVE_RECURSIVE && dir.starts_with(&self.folder)) {
                watch_dir(watcher, dir, mode)?;
            }
        }
        Ok(())
    }

    fn collect(self: &Arc<Self>, event: notify::Event, slot: &Weak<WatcherSlot>) {
        if !matches!(
            event.kind,
            EventKind::Modify(_) | EventKind::Create(_) | EventKind::Remove(_)
        ) {
            return;
        }

        {
            let mut pending = self.pending.lock().unwrap_or_else(|e| e.into_inner());
            let before = pending.len();
            pending.extend(event.paths.into_iter().filter(|p| cheap_filter(p, &self.git)));
            if pending.len() == before {
                return;
            }
        }

        {
            let mut sched = self.scheduled.lock().unwrap_or_else(|e| e.into_inner());
            if *sched {
                return;
            }
            *sched = true;
        }

        let watch = Arc::clone(self);
        let slot = Weak::clone(slot);
        std::thread::spawn(move || {
            std::thread::sleep(COALESCE_WINDOW);
            watch.flush(&slot);
        });
    }

    fn flush(&self, slot: &Weak<WatcherSlot>) {
        // Reset before draining: a path inserted between the drain and
        // this reset would otherwise sit in `pending` with `scheduled`
        // already false and no timer left to flush it. Resetting first
        // means any such insert instead sees `scheduled == false` and
        // spawns a fresh batch of its own.
        *self.scheduled.lock().unwrap_or_else(|e| e.into_inner()) = false;
        let batch = std::mem::take(&mut *self.pending.lock().unwrap_or_else(|e| e.into_inner()));

        if !self.alive.load(Ordering::Relaxed) {
            return;
        }

        // A changed `.gitignore` can change what's ignored, so drop any
        // cached decisions before evaluating this batch.
        let rules_changed = batch.iter().any(|p| p.file_name() == Some(OsStr::new(".gitignore")));
        if rules_changed {
            self.ignore_cache.clear();
        }
        // Before the emit, so a change this misses is one the refresh sees.
        if !NATIVE_RECURSIVE {
            if let Some(slot) = slot.upgrade() {
                if let Err(e) = self.follow_new_dirs(&batch, rules_changed, &slot) {
                    eprintln!("[watcher] {}: {e}", self.folder.display());
                }
            }
        }

        let repo = self.repo.lock().unwrap_or_else(|e| e.into_inner());
        if evaluate_batch(&batch, &self.git, repo.as_ref(), &self.ignore_cache)
            && self.alive.load(Ordering::Relaxed)
        {
            (self.on_change)();
        }
    }

    // Changed rules add the directories they no longer ignore to the same
    // watcher: a second one could exceed `max_user_instances` (128 by default).
    // Directories they newly ignore stay watched, and `should_refresh` drops
    // their events.
    fn follow_new_dirs(
        &self,
        batch: &HashSet<PathBuf>,
        rules_changed: bool,
        slot: &WatcherSlot,
    ) -> notify::Result<()> {
        let dirs: Vec<PathBuf> = if rules_changed {
            vec![self.folder.clone()]
        } else {
            batch
                .iter()
                .filter(|p| !p.ancestors().skip(1).any(|a| batch.contains(a)) && p.is_dir())
                .cloned()
                .collect()
        };
        if dirs.is_empty() {
            return Ok(());
        }
        match slot.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
            Some(watcher) => self.watch_subtrees(watcher, dirs),
            None => Ok(()),
        }
    }
}

// Not async: Tauri runs both commands on the main thread in call order, so a
// stop always finds the entry of the start before it, even while the thread
// below is still setting that watcher up. The watcher dies with its last owner.
#[tauri::command]
pub fn start_git_watch(folder: String, app: AppHandle) {
    let emitter = app.clone();
    let key = folder.clone();
    let on_change = move || {
        let _ = emitter.emit("git-changed", &folder);
    };
    app.state::<WatcherMap>().start(key, on_change, FolderWatch::watch_all);
}

#[tauri::command]
pub fn stop_git_watch(folder: String, app: AppHandle) -> Result<(), String> {
    app.state::<WatcherMap>().stop(&folder);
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
        let git = GitDirs::of(Path::new("/repo"), None);
        let cache = IgnoreCache::new();
        assert!(!should_refresh(Path::new("/repo/.git/objects/ab/cd"), &git, None, &cache));
        assert!(!should_refresh(
            Path::new("/repo/node_modules/pkg/index.js"),
            &git,
            None,
            &cache
        ));
        assert!(should_refresh(Path::new("/repo/src/main.rs"), &git, None, &cache));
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
        let git = GitDirs::of(&dir, Some(&repo));
        let cache = IgnoreCache::new();

        // Ignored by the project .gitignore.
        assert!(!should_refresh(&dir.join("secret.txt"), &git, Some(&repo), &cache));
        assert!(!should_refresh(
            &dir.join("logs/app.log"),
            &git,
            Some(&repo),
            &cache
        ));
        // A tracked source file still triggers a refresh.
        assert!(should_refresh(&dir.join("src/main.rs"), &git, Some(&repo), &cache));
        // The static heavy-dir set still applies inside a repo.
        assert!(!should_refresh(
            &dir.join("node_modules/pkg/index.js"),
            &git,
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
        let git = GitDirs::of(&dir, Some(&repo));
        let cache = IgnoreCache::new();

        // Two-step join produces a path joined with the platform's native
        // separator (backslash on Windows), matching what a real `notify`
        // event reports — unlike a single string literal containing a
        // literal forward slash.
        let ignored = dir.join("src").join("secret.txt");
        let tracked = dir.join("src").join("main.rs");

        assert!(!should_refresh(&ignored, &git, Some(&repo), &cache));
        assert!(should_refresh(&tracked, &git, Some(&repo), &cache));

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
        let git = GitDirs::of(&dir, Some(&repo));
        let cache = IgnoreCache::new();

        let mut batch = HashSet::new();
        batch.insert(dir.join("logs/a.log"));
        batch.insert(dir.join("logs/b.log"));
        batch.insert(dir.join("src/main.rs"));

        assert!(evaluate_batch(&batch, &git, Some(&repo), &cache));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn evaluate_batch_false_when_all_paths_ignored() {
        let dir = temp_dir();
        let repo = git2::Repository::init(&dir).unwrap();
        std::fs::write(dir.join(".gitignore"), "logs/\n").unwrap();
        let git = GitDirs::of(&dir, Some(&repo));
        let cache = IgnoreCache::new();

        let mut batch = HashSet::new();
        batch.insert(dir.join("logs/a.log"));
        batch.insert(dir.join("logs/b.log"));
        batch.insert(dir.join("node_modules/pkg/index.js"));

        assert!(!evaluate_batch(&batch, &git, Some(&repo), &cache));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cheap_filter_skips_git_dir_and_heavy_dirs_without_libgit2() {
        let git = GitDirs::of(Path::new("/repo"), None);
        assert!(!cheap_filter(Path::new("/repo/.git/objects/ab/cd"), &git));
        assert!(!cheap_filter(Path::new("/repo/target/debug/foo"), &git));
        assert!(cheap_filter(Path::new("/repo/src/main.rs"), &git));
    }

    #[test]
    fn git_state_is_head_the_index_and_refs_only() {
        let git = GitDirs::of(Path::new("/repo"), None);
        for state in ["HEAD", "index", "MERGE_HEAD", "packed-refs", "refs/heads/build/x", "refs/remotes/origin/main"] {
            assert_eq!(git.is_state(&Path::new("/repo/.git").join(state)), Some(true), "{state}");
        }
        for noise in ["", "index.lock", "refs/heads/main.lock", "FETCH_HEAD", "logs/HEAD", "objects/ab/cd", "config"] {
            assert_eq!(git.is_state(&Path::new("/repo/.git").join(noise)), Some(false), "{noise}");
        }
        assert_eq!(git.is_state(Path::new("/repo/vendor/lib/.git/HEAD")), Some(true));
        assert_eq!(git.is_state(Path::new("/repo/index")), None);
    }

    #[test]
    fn a_linked_worktree_ignores_the_main_checkouts_own_state() {
        let git = GitDirs { own: "/repo/.git/worktrees/x".into(), common: "/repo/.git".into() };
        assert_eq!(git.is_state(Path::new("/repo/.git/worktrees/x/HEAD")), Some(true));
        assert_eq!(git.is_state(Path::new("/repo/.git/refs/heads/main")), Some(true));
        assert_eq!(git.is_state(Path::new("/repo/.git/index")), Some(false));
        assert_eq!(git.is_state(Path::new("/repo/.git/HEAD")), Some(false));
    }

    fn make_dirs(root: &Path, dirs: &[&str]) {
        for dir in dirs {
            std::fs::create_dir_all(root.join(dir)).unwrap();
        }
    }

    fn watched_under(folder: &Path, within: &[&str]) -> Vec<String> {
        let within = within.iter().map(|d| folder.join(d)).collect();
        let mut dirs: Vec<String> = watchable_dirs(folder, within)
            .map(|d| d.strip_prefix(folder).unwrap().to_string_lossy().replace('\\', "/"))
            .collect();
        dirs.sort();
        dirs
    }

    #[test]
    fn ignored_and_heavy_dirs_are_not_watched() {
        let dir = temp_dir();
        git2::Repository::init(&dir).unwrap();
        make_dirs(&dir, &["src/logs", "src/lib", "logs/deep", "node_modules/pkg", ".github", "own/skipped"]);
        std::fs::write(dir.join(".gitignore"), "logs/\n").unwrap();
        std::fs::write(dir.join("own/.gitignore"), "skipped/\n").unwrap();

        assert_eq!(watched_under(&dir, &[""]), ["", ".github", "own", "src", "src/lib"]);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_subtree_still_obeys_the_rules_above_it() {
        let dir = temp_dir();
        git2::Repository::init(&dir).unwrap();
        make_dirs(&dir, &["src/new/logs", "src/new/a", "src/other", "logs/deep"]);
        std::fs::write(dir.join(".gitignore"), "logs/\n").unwrap();

        assert_eq!(watched_under(&dir, &["src/new"]), ["", "src", "src/new", "src/new/a"]);
        assert_eq!(watched_under(&dir, &["logs"]), [""]);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_worktree_inside_an_ignored_dir_of_its_main_checkout_is_watched() {
        let dir = temp_dir();
        std::fs::write(dir.join(".gitignore"), ".worktrees/\n").unwrap();
        let repo = git2::Repository::init(&dir).unwrap();
        let worktree = add_worktree(&repo, &dir);
        make_dirs(&worktree, &["src"]);

        assert_eq!(watched_under(&worktree, &[""]), ["", "src"]);
        assert!(!watched_under(&dir, &[""]).iter().any(|d| d.starts_with(".worktrees")));

        let _ = std::fs::remove_dir_all(&dir);
    }

    fn commit(repo: &git2::Repository, message: &str) {
        let tree = repo.find_tree(repo.index().unwrap().write_tree().unwrap()).unwrap();
        let who = git2::Signature::now("t", "t@example.com").unwrap();
        let parent = repo.head().ok().map(|h| h.peel_to_commit().unwrap());
        let parents: Vec<&git2::Commit> = parent.iter().collect();
        repo.commit(Some("HEAD"), &who, &who, message, &tree, &parents).unwrap();
    }

    fn add_worktree(repo: &git2::Repository, dir: &Path) -> PathBuf {
        commit(repo, "first");
        make_dirs(dir, &[".worktrees"]);
        let path = dir.join(".worktrees/x");
        repo.worktree("x", &path, None).unwrap();
        path
    }

    // Accepts every directory except the refused one.
    struct RefusingWatcher {
        refused: PathBuf,
        error: fn() -> notify::Error,
        accepted: Vec<PathBuf>,
    }

    impl Watcher for RefusingWatcher {
        fn new<F: notify::EventHandler>(_: F, _: notify::Config) -> notify::Result<Self> {
            unimplemented!()
        }

        fn watch(&mut self, dir: &Path, _: RecursiveMode) -> notify::Result<()> {
            if dir == self.refused {
                return Err((self.error)());
            }
            self.accepted.push(dir.to_path_buf());
            Ok(())
        }

        fn unwatch(&mut self, _: &Path) -> notify::Result<()> {
            Ok(())
        }

        fn kind() -> notify::WatcherKind {
            notify::WatcherKind::NullWatcher
        }
    }

    #[test]
    fn a_vanished_or_unreadable_dir_is_skipped() {
        let dir = temp_dir();
        make_dirs(&dir, &["a", "b", "c"]);
        let watch = FolderWatch::new(dir.clone(), Arc::new(AtomicBool::new(true)), || {});
        let vanished = || notify::Error::path_not_found();
        let unreadable = || notify::Error::io(std::io::ErrorKind::PermissionDenied.into());
        for error in [vanished as fn() -> notify::Error, unreadable] {
            let mut watcher = RefusingWatcher { refused: dir.join("b"), error, accepted: Vec::new() };
            watch.watch_subtrees(&mut watcher, vec![dir.clone()]).unwrap();
            watcher.accepted.sort();
            assert_eq!(watcher.accepted, [dir.clone(), dir.join("a"), dir.join("c")]);
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    // Real watches, on Linux only: that is where Atelier picks the directories.
    #[cfg(target_os = "linux")]
    mod watching {
        use super::*;
        use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
        use std::sync::MutexGuard;

        // One at a time: a busy machine has few inotify instances left.
        static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

        struct Watching {
            _slot: Arc<WatcherSlot>,
            changes: Receiver<()>,
            _turn: MutexGuard<'static, ()>,
        }

        fn watch(folder: &Path) -> Watching {
            let turn = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
            let (tx, changes) = channel();
            let slot = Arc::new(WatcherSlot::default());
            let alive = Arc::new(AtomicBool::new(true));
            let watch = FolderWatch::new(folder.to_path_buf(), alive, move || {
                let _ = tx.send(());
            });
            watch.open(&slot, FolderWatch::watch_all).unwrap();
            Watching { _slot: slot, changes, _turn: turn }
        }

        impl Watching {
            fn sees_change(&self) -> bool {
                let seen = self.changes.recv_timeout(Duration::from_secs(10)).is_ok();
                self.settle();
                seen
            }

            fn settle(&self) {
                while self.changes.recv_timeout(COALESCE_WINDOW * 3).is_ok() {}
            }

            fn stays_quiet(&self) -> bool {
                self.changes.recv_timeout(COALESCE_WINDOW * 4).is_err()
            }
        }

        #[test]
        fn sees_files_in_dirs_created_after_the_start() {
            let dir = temp_dir();
            git2::Repository::init(&dir).unwrap();
            std::fs::write(dir.join(".gitignore"), "logs/\n").unwrap();
            let watching = watch(&dir);

            make_dirs(&dir, &["a/b/c", "a/logs"]);
            assert!(watching.sees_change());
            std::fs::write(dir.join("a/b/c/f.txt"), "x").unwrap();
            assert!(watching.sees_change());
            std::fs::write(dir.join("a/logs/f.txt"), "x").unwrap();
            assert!(watching.stays_quiet());

            std::fs::rename(dir.join("a"), dir.join("moved")).unwrap();
            assert!(watching.sees_change());
            std::fs::write(dir.join("moved/b/c/f.txt"), "y").unwrap();
            assert!(watching.sees_change());

            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn follows_a_changed_gitignore() {
            let dir = temp_dir();
            git2::Repository::init(&dir).unwrap();
            std::fs::write(dir.join(".gitignore"), "one/\n").unwrap();
            make_dirs(&dir, &["one", "two"]);
            let watching = watch(&dir);
            std::fs::write(dir.join("one/f.txt"), "x").unwrap();
            assert!(watching.stays_quiet());

            std::fs::write(dir.join(".gitignore"), "two/\n").unwrap();
            assert!(watching.sees_change());
            std::fs::write(dir.join("two/f.txt"), "x").unwrap();
            assert!(watching.stays_quiet());
            std::fs::write(dir.join("one/f.txt"), "y").unwrap();
            assert!(watching.sees_change());

            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn sees_git_state_change_in_a_checkout_and_a_linked_worktree() {
            let dir = temp_dir();
            let repo = git2::Repository::init(&dir).unwrap();
            let worktree = add_worktree(&repo, &dir);
            for (folder, name) in [(&dir, "main"), (&worktree, "linked")] {
                let repo = git2::Repository::open(folder).unwrap();
                let watching = watch(folder);
                commit(&repo, name);
                assert!(watching.sees_change(), "{name}: commit");
                let head = repo.head().unwrap().peel_to_commit().unwrap();
                repo.branch(&format!("feature/{name}"), &head, false).unwrap();
                assert!(watching.sees_change(), "{name}: new branch");
                repo.set_head(&format!("refs/heads/feature/{name}")).unwrap();
                assert!(watching.sees_change(), "{name}: HEAD");
                repo.index().unwrap().write().unwrap();
                assert!(watching.sees_change(), "{name}: index");
                repo.blob(name.as_bytes()).unwrap();
                assert!(watching.stays_quiet(), "{name}: object");
            }

            let _ = std::fs::remove_dir_all(&dir);
        }

        // The watch's thread owns the sender, so a disconnect without a change
        // before it proves that the thread is gone and reported nothing.
        fn ended_quietly(changes: &Receiver<()>) -> bool {
            changes.recv_timeout(Duration::from_secs(10)) == Err(RecvTimeoutError::Disconnected)
        }

        #[test]
        fn a_stop_during_the_setup_leaves_no_watcher_behind() {
            let _turn = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
            let dir = temp_dir();
            let folder = dir.display().to_string();
            let map = WatcherMap::default();
            let (tx, changes) = channel();
            let (watching_tx, watching) = channel();
            let (resume, resumed) = channel::<()>();
            let setup = map.start(
                folder.clone(),
                move || {
                    let _ = tx.send(());
                },
                move |watch, watcher| {
                    watch.watch_all(watcher)?;
                    watching_tx.send(()).unwrap();
                    let _ = resumed.recv();
                    Ok(())
                },
            );
            watching.recv().unwrap();

            map.stop(&folder);
            std::fs::write(dir.join("f.txt"), "x").unwrap();
            assert_eq!(changes.recv_timeout(COALESCE_WINDOW * 4), Err(RecvTimeoutError::Timeout));
            assert!(!setup.is_finished());

            resume.send(()).unwrap();
            setup.join().unwrap();
            assert!(ended_quietly(&changes));

            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn a_restart_replaces_the_running_watch_and_a_stop_ends_it() {
            let _turn = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
            let dir = temp_dir();
            let folder = dir.display().to_string();
            let map = WatcherMap::default();
            let start = || {
                let (tx, changes) = channel();
                let on_change = move || {
                    let _ = tx.send(());
                };
                map.start(folder.clone(), on_change, FolderWatch::watch_all).join().unwrap();
                changes
            };

            let first = start();
            let first_alive = Arc::clone(&map.0.lock().unwrap()[&folder].alive);
            let second = start();
            assert!(ended_quietly(&first));
            assert!(first_alive.load(Ordering::Relaxed), "a change the first watch collected is still reported");
            std::fs::write(dir.join("f.txt"), "x").unwrap();
            assert_eq!(second.recv_timeout(Duration::from_secs(10)), Ok(()));

            map.stop(&folder);
            assert!(map.0.lock().unwrap().is_empty());
            while second.recv_timeout(Duration::from_secs(10)).is_ok() {}
            assert!(ended_quietly(&second));

            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn running_out_of_inotify_watches_ends_the_watch() {
            let _turn = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
            let dir = temp_dir();
            make_dirs(&dir, &["a/b"]);
            let refused = dir.join("a");
            let map = WatcherMap::default();
            let (tx, changes) = channel();
            let (accepted_tx, accepted) = channel();
            let setup = map.start(
                dir.display().to_string(),
                move || {
                    let _ = tx.send(());
                },
                move |watch, _| {
                    let error = || notify::Error::new(ErrorKind::MaxFilesWatch);
                    let mut watcher = RefusingWatcher { refused, error, accepted: Vec::new() };
                    let result = watch.watch_subtrees(&mut watcher, vec![watch.folder.clone()]);
                    accepted_tx.send(watcher.accepted).unwrap();
                    result
                },
            );
            setup.join().unwrap();

            assert_eq!(accepted.recv().unwrap(), std::slice::from_ref(&dir));
            assert!(ended_quietly(&changes));

            let _ = std::fs::remove_dir_all(&dir);
        }
    }
}
