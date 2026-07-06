use crate::commands::ssh::{check_ssh_output, ssh_exec};
use crate::AppError;
use serde_json::{json, Map, Value};
use std::path::PathBuf;

/// Marker embedded in every hook command we install, so uninstall removes
/// exactly our entries and never touches user-authored hooks.
pub const SENTINEL: &str = "atelier-status-hook";

/// Hook command for one event. `os` is "windows" (PowerShell) or "unix" (sh).
/// The command is env-gated on ATELIER_STATUS_FILE so it no-ops outside Atelier.
pub fn hook_command(event: &str, os: &str) -> String {
    if os == "windows" {
        format!(
            "if ($env:ATELIER_STATUS_FILE) {{ Add-Content -LiteralPath $env:ATELIER_STATUS_FILE -Value ('{{\"ts\":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + ',\"event\":\"{event}\"}}') }} # {SENTINEL}"
        )
    } else {
        format!(
            "[ -n \"$ATELIER_STATUS_FILE\" ] && printf '{{\"ts\":%s,\"event\":\"{event}\"}}\\n' \"$(date +%s%3N)\" >> \"$ATELIER_STATUS_FILE\" # {SENTINEL}"
        )
    }
}

fn managed_events() -> [(&'static str, &'static str, Option<&'static str>); 3] {
    [
        ("UserPromptSubmit", "started", None),
        ("Stop", "done", None),
        ("Notification", "blocked", Some("permission_prompt")),
    ]
}

fn is_ours(group: &Value) -> bool {
    group["hooks"].as_array().map_or(false, |hs| {
        hs.iter().any(|h| h["command"].as_str().map_or(false, |c| c.contains(SENTINEL)))
    })
}

/// Non-destructively add our env-gated hooks. Idempotent: existing Atelier
/// entries for an event are replaced, not duplicated. User hooks are preserved.
pub fn merge_status_hooks(settings: &mut Value, os: &str) {
    if !settings.is_object() {
        *settings = Value::Object(Map::new());
    }
    let root = settings.as_object_mut().unwrap();
    let hooks = root
        .entry("hooks")
        .or_insert_with(|| Value::Object(Map::new()));
    if !hooks.is_object() {
        *hooks = Value::Object(Map::new());
    }
    let hooks = hooks.as_object_mut().unwrap();
    for (event, mapped, matcher) in managed_events() {
        let slot = hooks
            .entry(event)
            .or_insert_with(|| Value::Array(vec![]));
        if !slot.is_array() {
            *slot = Value::Array(vec![]);
        }
        let arr = slot.as_array_mut().unwrap();
        arr.retain(|g| !is_ours(g));
        let mut group = Map::new();
        if let Some(m) = matcher {
            group.insert("matcher".into(), json!(m));
        }
        let mut cmd_obj = Map::new();
        cmd_obj.insert("type".into(), json!("command"));
        cmd_obj.insert("command".into(), json!(hook_command(mapped, os)));
        if os == "windows" {
            cmd_obj.insert("shell".into(), json!("powershell"));
        }
        group.insert("hooks".into(), Value::Array(vec![Value::Object(cmd_obj)]));
        arr.push(Value::Object(group));
    }
}

/// Remove only the entries we added; leaves user hooks intact.
pub fn unmerge_status_hooks(settings: &mut Value) {
    let Some(hooks) = settings
        .get_mut("hooks")
        .and_then(|h| h.as_object_mut())
    else {
        return;
    };
    for (event, _, _) in managed_events() {
        if let Some(arr) = hooks.get_mut(event).and_then(|e| e.as_array_mut()) {
            arr.retain(|g| !is_ours(g));
        }
    }
}

fn local_settings_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".claude")
        .join("settings.json")
}

fn host_os() -> &'static str {
    if cfg!(target_os = "windows") { "windows" } else { "unix" }
}

fn load_json(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or_else(|_| Value::Object(Map::new()))
}

fn write_remote_file(host: &str, remote_path: &str, body: &str) -> Result<(), AppError> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let b64 = STANDARD.encode(body.as_bytes());
    let cmd = format!(
        "mkdir -p \"$(dirname {p})\" && base64 -d > {p}",
        p = remote_path
    );
    let mut child = ssh_exec(host, &cmd)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(AppError::io)?;
    use std::io::Write;
    child.stdin.take().unwrap().write_all(b64.as_bytes()).map_err(AppError::io)?;
    let out = child.wait_with_output().map_err(AppError::io)?;
    check_ssh_output(&out).map_err(AppError::ssh)?;
    Ok(())
}

#[tauri::command]
pub async fn install_status_hooks(host: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || match host {
        None => {
            let path = local_settings_path();
            let text = std::fs::read_to_string(&path).unwrap_or_default();
            let mut json = load_json(&text);
            merge_status_hooks(&mut json, host_os());
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).map_err(AppError::io)?;
            }
            let body = serde_json::to_vec_pretty(&json)
                .map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            std::fs::write(&path, body).map_err(AppError::io)
        }
        Some(host) => {
            let text = String::from_utf8_lossy(
                &crate::commands::skills::ssh_run(&host, "cat ~/.claude/settings.json 2>/dev/null")?,
            )
            .to_string();
            let mut json = load_json(&text);
            merge_status_hooks(&mut json, "unix");
            let body = serde_json::to_string_pretty(&json)
                .map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            write_remote_file(&host, "~/.claude/settings.json", &body)
        }
    })
    .await
    .map_err(AppError::io)?
}

#[tauri::command]
pub async fn uninstall_status_hooks(host: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || match host {
        None => {
            let path = local_settings_path();
            let Ok(text) = std::fs::read_to_string(&path) else { return Ok(()) };
            let mut json = load_json(&text);
            unmerge_status_hooks(&mut json);
            let body = serde_json::to_vec_pretty(&json)
                .map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            std::fs::write(&path, body).map_err(AppError::io)
        }
        Some(host) => {
            let text = String::from_utf8_lossy(
                &crate::commands::skills::ssh_run(&host, "cat ~/.claude/settings.json 2>/dev/null")?,
            )
            .to_string();
            if text.trim().is_empty() { return Ok(()); }
            let mut json = load_json(&text);
            unmerge_status_hooks(&mut json);
            let body = serde_json::to_string_pretty(&json)
                .map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            write_remote_file(&host, "~/.claude/settings.json", &body)
        }
    })
    .await
    .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn windows_command_is_env_gated_and_marked() {
        let cmd = hook_command("done", "windows");
        assert!(cmd.contains("$env:ATELIER_STATUS_FILE"));
        assert!(cmd.contains("\"event\":\"done\""));
        assert!(cmd.contains(SENTINEL));
    }

    #[test]
    fn unix_command_is_env_gated_and_marked() {
        let cmd = hook_command("blocked", "unix");
        assert!(cmd.contains("$ATELIER_STATUS_FILE"));
        assert!(cmd.contains("\"event\":\"blocked\""));
        assert!(cmd.contains(SENTINEL));
    }

    #[test]
    fn merge_adds_three_events_preserving_user_hooks() {
        let mut settings = json!({
            "hooks": {
                "Stop": [
                    {
                        "hooks": [{"type": "command", "command": "user-thing"}]
                    }
                ]
            }
        });
        merge_status_hooks(&mut settings, "unix");

        let stop_arr = settings["hooks"]["Stop"].as_array().unwrap();
        let commands: Vec<&str> = stop_arr
            .iter()
            .flat_map(|g| g["hooks"].as_array().unwrap())
            .map(|h| h["command"].as_str().unwrap())
            .collect();
        assert!(commands.iter().any(|c| *c == "user-thing"));
        assert!(commands.iter().any(|c| c.contains(SENTINEL)));

        let user_submit = settings["hooks"]["UserPromptSubmit"].as_array().unwrap();
        assert!(user_submit.iter().flat_map(|g| g["hooks"].as_array().unwrap()).any(|h| {
            h["command"].as_str().map_or(false, |c| c.contains(SENTINEL))
        }));

        let notif = settings["hooks"]["Notification"].as_array().unwrap();
        let notif_group = notif.iter().find(|g| is_ours(g)).unwrap();
        assert_eq!(notif_group["matcher"].as_str().unwrap(), "permission_prompt");
    }

    #[test]
    fn merge_coerces_non_object_hooks_value() {
        // A malformed user settings.json where `hooks` is an array (not an object)
        // must be coerced rather than panicking.
        let mut settings = json!({ "hooks": [] });
        merge_status_hooks(&mut settings, "unix");
        assert!(settings["hooks"].is_object());
        assert!(settings["hooks"]["Stop"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|g| g["hooks"].as_array().unwrap())
            .any(|h| h["command"].as_str().map_or(false, |c| c.contains(SENTINEL))));
    }

    #[test]
    fn merge_coerces_non_array_hook_value() {
        let mut settings = json!({ "hooks": { "Stop": {} } });
        merge_status_hooks(&mut settings, "unix");

        let stop = &settings["hooks"]["Stop"];
        assert!(stop.is_array());
        let stop_arr = stop.as_array().unwrap();
        assert!(stop_arr
            .iter()
            .flat_map(|g| g["hooks"].as_array().unwrap())
            .any(|h| h["command"].as_str().map_or(false, |c| c.contains(SENTINEL))));
    }

    #[test]
    fn windows_hooks_set_shell_unix_does_not() {
        let mut win = json!({});
        merge_status_hooks(&mut win, "windows");
        let win_cmd = &win["hooks"]["Stop"].as_array().unwrap()[0]["hooks"].as_array().unwrap()[0];
        assert_eq!(win_cmd["shell"].as_str().unwrap(), "powershell");

        let mut nix = json!({});
        merge_status_hooks(&mut nix, "unix");
        let nix_cmd = &nix["hooks"]["Stop"].as_array().unwrap()[0]["hooks"].as_array().unwrap()[0];
        assert!(nix_cmd.get("shell").is_none());
    }

    #[test]
    fn merge_is_idempotent() {
        let mut settings = json!({});
        merge_status_hooks(&mut settings, "unix");
        let after_first = settings.clone();
        merge_status_hooks(&mut settings, "unix");
        assert_eq!(settings, after_first);
    }

    #[test]
    fn unmerge_removes_only_ours() {
        let mut settings = json!({
            "hooks": {
                "Stop": [
                    {
                        "hooks": [{"type": "command", "command": "user-thing"}]
                    }
                ]
            }
        });
        merge_status_hooks(&mut settings, "unix");
        unmerge_status_hooks(&mut settings);

        let stop_arr = settings["hooks"]["Stop"].as_array().unwrap();
        let commands: Vec<&str> = stop_arr
            .iter()
            .flat_map(|g| g["hooks"].as_array().unwrap())
            .map(|h| h["command"].as_str().unwrap())
            .collect();
        assert!(commands.iter().any(|c| *c == "user-thing"));
        assert!(!commands.iter().any(|c| c.contains(SENTINEL)));

        let user_submit_arr = settings["hooks"]["UserPromptSubmit"].as_array().unwrap();
        assert!(user_submit_arr.is_empty());
    }
}
