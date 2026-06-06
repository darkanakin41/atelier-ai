use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashMap;
use std::ffi::OsStr;
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

pub struct WatcherMap(pub Mutex<HashMap<String, RecommendedWatcher>>);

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

fn in_ignored_dir(path: &Path) -> bool {
    path.components().any(|c| {
        matches!(c, std::path::Component::Normal(name)
            if IGNORED_DIRS.iter().any(|d| name == OsStr::new(d)))
    })
}

// Whether a changed path should trigger a git-status refresh. Skips the `.git`
// directory, common heavy dirs, and anything git itself ignores.
fn should_refresh(path: &Path, git_path: &Path, repo: Option<&git2::Repository>) -> bool {
    if path.starts_with(git_path) {
        return false;
    }
    if in_ignored_dir(path) {
        return false;
    }
    if let Some(repo) = repo {
        if let Some(workdir) = repo.workdir() {
            if let Ok(rel) = path.strip_prefix(workdir) {
                if repo.is_path_ignored(rel).unwrap_or(false) {
                    return false;
                }
            }
        }
    }
    true
}

#[tauri::command]
pub fn start_git_watch(folder: String, app: AppHandle) -> Result<(), String> {
    let state = app.state::<WatcherMap>();
    // Drop any existing watcher for this folder before creating a new one
    {
        let mut map = state.0.lock().unwrap_or_else(|e| e.into_inner());
        map.remove(&folder);
    }

    let git_path = std::path::Path::new(&folder).join(".git");
    let folder_clone = folder.clone();
    let app_clone = app.clone();
    let repo = git2::Repository::discover(&folder).ok();

    let mut watcher =
        notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            if let Ok(event) = res {
                let relevant = matches!(
                    event.kind,
                    EventKind::Modify(_) | EventKind::Create(_) | EventKind::Remove(_)
                );
                if relevant
                    && event
                        .paths
                        .iter()
                        .any(|p| should_refresh(p, &git_path, repo.as_ref()))
                {
                    let _ = app_clone.emit("git-changed", &folder_clone);
                }
            }
        })
        .map_err(|e| e.to_string())?;

    watcher
        .watch(std::path::Path::new(&folder), RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    let mut map = state.0.lock().unwrap_or_else(|e| e.into_inner());
    map.insert(folder, watcher);
    Ok(())
}

#[tauri::command]
pub fn stop_git_watch(folder: String, app: AppHandle) -> Result<(), String> {
    let state = app.state::<WatcherMap>();
    let mut map = state.0.lock().unwrap_or_else(|e| e.into_inner());
    map.remove(&folder);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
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
        assert!(!should_refresh(Path::new("/repo/.git/index"), git_path, None));
        assert!(!should_refresh(
            Path::new("/repo/node_modules/pkg/index.js"),
            git_path,
            None
        ));
        assert!(should_refresh(Path::new("/repo/src/main.rs"), git_path, None));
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

        // Ignored by the project .gitignore.
        assert!(!should_refresh(&dir.join("secret.txt"), &git_path, Some(&repo)));
        assert!(!should_refresh(
            &dir.join("logs/app.log"),
            &git_path,
            Some(&repo)
        ));
        // A tracked source file still triggers a refresh.
        assert!(should_refresh(&dir.join("src/main.rs"), &git_path, Some(&repo)));
        // The static heavy-dir set still applies inside a repo.
        assert!(!should_refresh(
            &dir.join("node_modules/pkg/index.js"),
            &git_path,
            Some(&repo)
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
