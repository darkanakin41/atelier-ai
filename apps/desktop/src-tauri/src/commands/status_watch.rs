use crate::commands::skills::ssh_run;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct StatusWatcherMap {
    pub local: Mutex<HashMap<String, RecommendedWatcher>>,
    pub remote: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

#[derive(Serialize, Clone)]
struct StatusEvent {
    id: String,
    event: String,
}

/// Mirror of the TS parseStatusLine: line -> event string or None.
fn parse_event(line: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
    let e = v.get("event")?.as_str()?;
    matches!(e, "started" | "done" | "blocked").then(|| e.to_string())
}

/// Read new bytes from `offset`, emit one status-event per parsed line, update offset.
fn drain(app: &AppHandle, id: &str, path: &PathBuf, offset: &mut u64) {
    let Ok(mut f) = std::fs::File::open(path) else {
        return;
    };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    if len < *offset {
        *offset = 0;
    } // file truncated/replaced
    if f.seek(SeekFrom::Start(*offset)).is_err() {
        return;
    }
    let mut buf = String::new();
    if f.read_to_string(&mut buf).is_err() {
        return;
    }
    // Only consume up to the last newline so a line read mid-append isn't
    // dropped; the rest is reread on the next event from the same offset.
    let Some(idx) = buf.rfind('\n') else {
        return;
    };
    let consumed = idx + 1;
    *offset += consumed as u64;
    for line in buf[..consumed].lines() {
        if let Some(event) = parse_event(line) {
            let _ = app.emit("status-event", StatusEvent { id: id.to_string(), event });
        }
    }
}

/// Resolve the local status-file path for a session id under the app cache dir.
fn local_status_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("status");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(format!("{}.jsonl", id.replace(':', "_"))))
}

#[tauri::command]
pub fn status_watch_start(app: AppHandle, id: String) -> Result<String, String> {
    let path = local_status_path(&app, &id)?;
    let _ = std::fs::write(&path, b""); // truncate stale file from a prior session
    let mut offset: u64 = 0;
    let app_c = app.clone();
    let id_c = id.clone();
    let path_c = path.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(ev) = res {
            if matches!(ev.kind, EventKind::Modify(_) | EventKind::Create(_)) {
                drain(&app_c, &id_c, &path_c, &mut offset);
            }
        }
    })
    .map_err(|e| e.to_string())?;
    watcher.watch(&path, RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
    app.state::<StatusWatcherMap>()
        .local
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id, watcher);
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn status_watch_stop(app: AppHandle, id: String) {
    let map = app.state::<StatusWatcherMap>();
    map.local.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
    if let Ok(p) = local_status_path(&app, &id) {
        let _ = std::fs::remove_file(p);
    }
}

/// The remote status path is app-generated as `$HOME/.atelier/status/<id>.jsonl`
/// (colon-sanitized id). Reject anything outside that safe alphabet so an IPC
/// caller cannot inject shell metacharacters into the remote command.
fn is_safe_remote_path(path: &str) -> bool {
    !path.is_empty()
        && !path.contains("..")
        && path.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '$' | '/' | '.' | '_' | '-'))
}

// SECURITY: `path` is the $HOME-relative expression produced by the frontend
// `remoteStatusFilePath` (e.g. `$HOME/.atelier/status/<id>.jsonl`). It is
// interpolated UNQUOTED so the remote shell expands `$HOME`. The id segment is
// colon-sanitised and app-controlled (no shell metacharacters), and `host` is
// passed as a separate ssh arg (never shell-concatenated). Do NOT quote `path` —
// quoting would prevent `$HOME` expansion.
#[tauri::command]
pub fn status_watch_remote_start(app: AppHandle, id: String, host: String, path: String) {
    if !is_safe_remote_path(&path) {
        return; // refuse to poll an unexpected/unsafe remote path
    }
    let stop = Arc::new(AtomicBool::new(false));
    app.state::<StatusWatcherMap>()
        .remote
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id.clone(), stop.clone());
    std::thread::spawn(move || {
        let mut offset: u64 = 0;
        // Best-effort: start from a clean file so a prior run doesn't replay.
        let _ = ssh_run(&host, &format!("mkdir -p \"$(dirname {p})\" && : > {p}", p = path));
        while !stop.load(Ordering::Relaxed) {
            // tail -c +N is 1-based, so request from offset+1.
            let cmd = format!("tail -c +{} {} 2>/dev/null", offset + 1, path);
            if let Ok(bytes) = ssh_run(&host, &cmd) {
                // Only consume up to the last newline so a line read mid-append
                // isn't dropped; the rest is reread next tick from the same offset.
                if let Some(idx) = bytes.iter().rposition(|&b| b == b'\n') {
                    let consumed = idx + 1;
                    offset += consumed as u64;
                    let chunk = String::from_utf8_lossy(&bytes[..consumed]);
                    for line in chunk.lines() {
                        if let Some(event) = parse_event(line) {
                            let _ = app.emit("status-event", StatusEvent { id: id.clone(), event });
                        }
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_secs(1));
        }
    });
}

#[tauri::command]
pub fn status_watch_remote_stop(app: AppHandle, id: String) {
    if let Some(flag) = app
        .state::<StatusWatcherMap>()
        .remote
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id)
    {
        flag.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parse_event_maps_and_rejects() {
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"started\"}"), Some("started".into()));
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"done\"}"), Some("done".into()));
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"blocked\"}"), Some("blocked".into()));
        assert_eq!(parse_event("garbage"), None);
        assert_eq!(parse_event("{\"event\":\"nope\"}"), None);
    }

    #[test]
    fn accepts_expected_remote_path() {
        assert!(is_safe_remote_path("$HOME/.atelier/status/abc-123_0.jsonl"));
    }

    #[test]
    fn rejects_shell_metacharacters_and_empty() {
        assert!(!is_safe_remote_path(""));
        assert!(!is_safe_remote_path("$HOME/x; rm -rf ~"));
        assert!(!is_safe_remote_path("$(touch pwned)"));
        assert!(!is_safe_remote_path("a`b`"));
        assert!(!is_safe_remote_path("a|b"));
        assert!(!is_safe_remote_path("a b"));
        assert!(!is_safe_remote_path("$HOME/../etc/x"));
    }
}
