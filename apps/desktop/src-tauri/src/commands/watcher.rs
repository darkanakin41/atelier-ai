use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

pub struct WatcherMap(pub Mutex<HashMap<String, RecommendedWatcher>>);

impl Default for WatcherMap {
    fn default() -> Self {
        Self(Mutex::new(HashMap::new()))
    }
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

    let mut watcher =
        notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            if let Ok(event) = res {
                let relevant = matches!(
                    event.kind,
                    EventKind::Modify(_) | EventKind::Create(_) | EventKind::Remove(_)
                );
                if relevant {
                    let in_git = event.paths.iter().any(|p| p.starts_with(&git_path));
                    if !in_git {
                        let _ = app_clone.emit("git-changed", &folder_clone);
                    }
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
