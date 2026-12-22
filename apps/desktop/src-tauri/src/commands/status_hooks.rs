use crate::commands::agent_sync::{edit_remote_settings, parse_settings, read_remote_file, read_settings};
use crate::commands::claude_config_dir::profile_dir;
use crate::commands::remote_file::{resolve_local, resolve_remote, write_local_file, write_remote_file};
use crate::commands::ssh::shell_quote;
use crate::AppError;
use serde_json::{json, Map, Value};
use std::path::PathBuf;

/// Marker embedded in every hook command we install, so uninstall removes
/// exactly our entries and never touches user-authored hooks.
pub const SENTINEL: &str = "atelier-status-hook";

/// One event this integration manages: `source_event` is the harness's own
/// hook-event name (e.g. Claude's "Stop"), `mapped` is the SessionEvent
/// string written to the status file ("started"/"done"/"blocked"/
/// "subagent_start"/"subagent_done"), `matcher` narrows the hook to a
/// specific notification subtype when the
/// harness supports it (e.g. Claude's "permission_prompt"). `captures_tool_data`
/// marks an event (Claude's "PreToolUse") whose hook command must parse the
/// tool-call JSON piped on stdin rather than just echo a static event blob —
/// see `hook_command_tool_relay`.
#[derive(Debug, PartialEq, Eq)]
pub struct ManagedEvent {
    pub source_event: &'static str,
    pub mapped: &'static str,
    pub matcher: Option<&'static str>,
    pub captures_tool_data: bool,
}

/// Describes one JSON-hook-array harness: where its hook config file lives
/// (relative to $HOME) and which events it manages. Claude and Codex both
/// use this exact config shape — only the path and event names differ.
#[derive(Debug, PartialEq, Eq)]
pub struct JsonHookConfig {
    pub path_components: &'static [&'static str],
    pub managed_events: &'static [ManagedEvent],
}

/// Env-gated `sh` fragment that appends one mapped SessionEvent to the local
/// status file. Used by `hook_command`'s unix branch (both local and remote
/// installs use it — remote installs no longer dual-write to a backend).
fn local_file_append_fragment(mapped: &str) -> String {
    format!(
        "[ -n \"$ATELIER_STATUS_FILE\" ] && printf '{{\"ts\":%s,\"event\":\"{mapped}\"}}\\n' \"$(date +%s%3N)\" >> \"$ATELIER_STATUS_FILE\""
    )
}

/// Hook command for one mapped SessionEvent. `os` is "windows" (PowerShell)
/// or "unix" (sh). The command is env-gated on ATELIER_STATUS_FILE so it
/// no-ops outside Atelier.
pub fn hook_command(mapped: &str, os: &str) -> String {
    if os == "windows" {
        format!(
            "if ($env:ATELIER_STATUS_FILE) {{ Add-Content -LiteralPath $env:ATELIER_STATUS_FILE -Value ('{{\"ts\":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + ',\"event\":\"{mapped}\"}}') }} # {SENTINEL}"
        )
    } else {
        format!("{} # {SENTINEL}", local_file_append_fragment(mapped))
    }
}

/// Hook command for an event that needs the tool-call JSON stdin parses with
/// serde_json (not hand-rolled string/regex parsing) — so the command
/// re-invokes this same binary (`<exe> <cli_flag>`) rather than doing the
/// parsing inline in shell. Stdin passes through untouched to the child
/// process in both PowerShell's `&` and a plain POSIX command invocation, so
/// Claude Code's piped JSON reaches the relay unchanged. `cli_flag` selects
/// which relay mode runs (see status_hook_relay.rs's `handle_cli_args`) —
/// `--status-hook-tool` for PreToolUse, `--status-hook-post-tool` for
/// PostToolUse; every other `captures_tool_data` event so far needs the
/// PreToolUse one.
pub fn hook_command_tool_relay(os: &str, cli_flag: &str) -> String {
    let exe = std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| "atelier-ai".to_string());
    // `exe` is interpolated unquoted-escaped into a shell command string. It is the
    // app's own install path (not external input), so we assume it contains no literal
    // `"` that would break out of the surrounding quotes — safe under the trust model.
    if os == "windows" {
        format!("if ($env:ATELIER_STATUS_FILE) {{ & \"{exe}\" {cli_flag} }} # {SENTINEL}")
    } else {
        format!("[ -n \"$ATELIER_STATUS_FILE\" ] && \"{exe}\" {cli_flag} # {SENTINEL}")
    }
}

/// Which relay CLI flag a `captures_tool_data` event's hook command should
/// invoke — see `hook_command_tool_relay`'s doc comment. Only PostToolUse
/// needs the completion-only relay; every other captures_tool_data event
/// uses the PreToolUse one.
fn relay_cli_flag(source_event: &str) -> &'static str {
    if source_event == "PostToolUse" {
        "--status-hook-post-tool"
    } else {
        "--status-hook-tool"
    }
}

fn is_ours(group: &Value) -> bool {
    group["hooks"].as_array().map_or(false, |hs| {
        hs.iter().any(|h| h["command"].as_str().map_or(false, |c| c.contains(SENTINEL)))
    })
}

/// Non-destructively add our env-gated hooks. Idempotent: existing Atelier
/// entries for an event are replaced, not duplicated. User hooks are preserved.
///
/// `skip_tool_relay` drops any `captures_tool_data` event (removing a
/// previously-installed one, if present, rather than leaving it behind). The
/// relay command re-invokes *this* executable — a Windows/local absolute path
/// baked in at merge time — which doesn't exist on a remote host, so remote
/// installs fall back to the boolean-only status hooks instead of installing
/// a hook that would fail every time with "exe not found".
pub fn merge_status_hooks(settings: &mut Value, os: &str, cfg: &JsonHookConfig, skip_tool_relay: bool) {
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
    for event in cfg.managed_events {
        if skip_tool_relay && event.captures_tool_data {
            if let Some(slot) = hooks.get_mut(event.source_event).and_then(|s| s.as_array_mut()) {
                slot.retain(|g| !is_ours(g));
            }
            continue;
        }
        let slot = hooks
            .entry(event.source_event)
            .or_insert_with(|| Value::Array(vec![]));
        if !slot.is_array() {
            *slot = Value::Array(vec![]);
        }
        let arr = slot.as_array_mut().unwrap();
        arr.retain(|g| !is_ours(g));
        let mut group = Map::new();
        if let Some(m) = event.matcher {
            group.insert("matcher".into(), json!(m));
        }
        let command = if event.captures_tool_data {
            hook_command_tool_relay(os, relay_cli_flag(event.source_event))
        } else {
            hook_command(event.mapped, os)
        };
        let mut cmd_obj = Map::new();
        cmd_obj.insert("type".into(), json!("command"));
        cmd_obj.insert("command".into(), json!(command));
        if os == "windows" {
            cmd_obj.insert("shell".into(), json!("powershell"));
        }
        group.insert("hooks".into(), Value::Array(vec![Value::Object(cmd_obj)]));
        arr.push(Value::Object(group));
    }
}

/// Remove only the entries we added; leaves user hooks intact.
pub fn unmerge_status_hooks(settings: &mut Value, cfg: &JsonHookConfig) {
    let Some(hooks) = settings
        .get_mut("hooks")
        .and_then(|h| h.as_object_mut())
    else {
        return;
    };
    for event in cfg.managed_events {
        if let Some(arr) = hooks.get_mut(event.source_event).and_then(|e| e.as_array_mut()) {
            arr.retain(|g| !is_ours(g));
        }
    }
}

fn settings_file_name(cfg: &JsonHookConfig) -> &'static str {
    cfg.path_components.last().copied().unwrap_or_default()
}

/// A profile's `CLAUDE_CONFIG_DIR` holds the settings file directly, in place
/// of the `$HOME`-relative config dir.
fn local_settings_path(cfg: &JsonHookConfig, config_dir: Option<&str>) -> PathBuf {
    match profile_dir(config_dir) {
        Some(dir) => PathBuf::from(dir).join(settings_file_name(cfg)),
        None => resolve_local(cfg.path_components, None),
    }
}

fn remote_settings_path(cfg: &JsonHookConfig, config_dir: Option<&str>) -> String {
    match profile_dir(config_dir) {
        Some(dir) => shell_quote(&format!("{dir}/{}", settings_file_name(cfg))),
        None => resolve_remote(cfg.path_components, None),
    }
}

fn host_os() -> &'static str {
    if cfg!(target_os = "windows") { "windows" } else { "unix" }
}

fn edited_settings(name: &str, text: &str, edit: impl FnOnce(&mut Value)) -> Result<String, AppError> {
    let mut settings = parse_settings(name, text)?;
    edit(&mut settings);
    serde_json::to_string_pretty(&settings).map_err(AppError::parse)
}

fn install_remote(
    cfg: &JsonHookConfig,
    host: &str,
    path: &str,
    read: impl FnOnce(&str, &str) -> Result<Vec<u8>, AppError>,
    write: impl FnOnce(&str, &str, &str) -> Result<(), AppError>,
) -> Result<(), AppError> {
    let edit = |text: &str| {
        edited_settings(&format!("{path} on {host}"), text, |settings| {
            merge_status_hooks(settings, "unix", cfg, true)
        })
        .map(Some)
    };
    edit_remote_settings(host, path, read, edit, write).map(|_| ())
}

fn uninstall_remote(
    cfg: &JsonHookConfig,
    host: &str,
    path: &str,
    read: impl FnOnce(&str, &str) -> Result<Vec<u8>, AppError>,
    write: impl FnOnce(&str, &str, &str) -> Result<(), AppError>,
) -> Result<(), AppError> {
    let edit = |text: &str| {
        if text.trim().is_empty() { return Ok(None); }
        edited_settings(&format!("{path} on {host}"), text, |settings| {
            unmerge_status_hooks(settings, cfg)
        })
        .map(Some)
    };
    edit_remote_settings(host, path, read, edit, write).map(|_| ())
}

pub async fn install(cfg: &'static JsonHookConfig, host: Option<String>, config_dir: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || match host {
        None => {
            let path = local_settings_path(cfg, config_dir.as_deref());
            let text = read_settings(&path)?;
            let body = edited_settings(&path.display().to_string(), &text, |settings| {
                merge_status_hooks(settings, host_os(), cfg, false)
            })?;
            write_local_file(&path, &body)
        }
        Some(host) => {
            let remote_path = remote_settings_path(cfg, config_dir.as_deref());
            install_remote(cfg, &host, &remote_path, read_remote_file, write_remote_file)
        }
    })
    .await
    .map_err(AppError::io)?
}

pub async fn uninstall(cfg: &'static JsonHookConfig, host: Option<String>, config_dir: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || match host {
        None => {
            let path = local_settings_path(cfg, config_dir.as_deref());
            let text = read_settings(&path)?;
            if text.trim().is_empty() { return Ok(()); }
            let body = edited_settings(&path.display().to_string(), &text, |settings| {
                unmerge_status_hooks(settings, cfg)
            })?;
            write_local_file(&path, &body)
        }
        Some(host) => {
            let remote_path = remote_settings_path(cfg, config_dir.as_deref());
            uninstall_remote(cfg, &host, &remote_path, read_remote_file, write_remote_file)
        }
    })
    .await
    .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const CLAUDE: JsonHookConfig = JsonHookConfig {
        path_components: &[".claude", "settings.json"],
        managed_events: &[
            ManagedEvent { source_event: "UserPromptSubmit", mapped: "started", matcher: None, captures_tool_data: false },
            ManagedEvent { source_event: "Stop", mapped: "done", matcher: None, captures_tool_data: false },
            ManagedEvent { source_event: "Notification", mapped: "blocked", matcher: Some("permission_prompt"), captures_tool_data: false },
            ManagedEvent { source_event: "PreToolUse", mapped: "subagent_start", matcher: None, captures_tool_data: true },
        ],
    };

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
    fn merge_adds_configured_events_preserving_user_hooks() {
        let mut settings = json!({
            "hooks": {
                "Stop": [
                    {
                        "hooks": [{"type": "command", "command": "user-thing"}]
                    }
                ]
            }
        });
        merge_status_hooks(&mut settings, "unix", &CLAUDE, false);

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
        let mut settings = json!({ "hooks": [] });
        merge_status_hooks(&mut settings, "unix", &CLAUDE, false);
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
        merge_status_hooks(&mut settings, "unix", &CLAUDE, false);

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
        merge_status_hooks(&mut win, "windows", &CLAUDE, false);
        let win_cmd = &win["hooks"]["Stop"].as_array().unwrap()[0]["hooks"].as_array().unwrap()[0];
        assert_eq!(win_cmd["shell"].as_str().unwrap(), "powershell");

        let mut nix = json!({});
        merge_status_hooks(&mut nix, "unix", &CLAUDE, false);
        let nix_cmd = &nix["hooks"]["Stop"].as_array().unwrap()[0]["hooks"].as_array().unwrap()[0];
        assert!(nix_cmd.get("shell").is_none());
    }

    #[test]
    fn merge_is_idempotent() {
        let mut settings = json!({});
        merge_status_hooks(&mut settings, "unix", &CLAUDE, false);
        let after_first = settings.clone();
        merge_status_hooks(&mut settings, "unix", &CLAUDE, false);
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
        merge_status_hooks(&mut settings, "unix", &CLAUDE, false);
        unmerge_status_hooks(&mut settings, &CLAUDE);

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

    #[test]
    fn remote_settings_path_is_home_relative() {
        assert_eq!(remote_settings_path(&CLAUDE, None), "~/.claude/settings.json");
        assert_eq!(remote_settings_path(&CLAUDE, Some(" ")), "~/.claude/settings.json");
    }

    #[test]
    fn remote_settings_path_lives_quoted_in_a_profile_dir() {
        assert_eq!(remote_settings_path(&CLAUDE, Some("/home/u/work")), "'/home/u/work/settings.json'");
    }

    #[test]
    fn local_settings_path_lives_in_a_profile_dir() {
        assert_eq!(
            local_settings_path(&CLAUDE, Some("C:\\profiles\\work")),
            PathBuf::from("C:\\profiles\\work").join("settings.json")
        );
        assert_eq!(local_settings_path(&CLAUDE, None), resolve_local(&[".claude", "settings.json"], None));
    }

    #[test]
    fn tool_relay_command_is_env_gated_and_marked() {
        let win = hook_command_tool_relay("windows", "--status-hook-tool");
        assert!(win.contains("$env:ATELIER_STATUS_FILE"));
        assert!(win.contains("--status-hook-tool"));
        assert!(win.contains(SENTINEL));

        let unix = hook_command_tool_relay("unix", "--status-hook-tool");
        assert!(unix.contains("$ATELIER_STATUS_FILE"));
        assert!(unix.contains("--status-hook-tool"));
        assert!(unix.contains(SENTINEL));
    }

    #[test]
    fn tool_relay_command_embeds_whichever_cli_flag_it_is_given() {
        let cmd = hook_command_tool_relay("unix", "--status-hook-post-tool");
        assert!(cmd.contains("--status-hook-post-tool"));
        // Not the PreToolUse flag: split on whitespace rather than a bare
        // substring check, since "--status-hook-post-tool" itself contains
        // "-tool" and would make a naive `!contains("--status-hook-tool")`
        // check pass vacuously either way — this asserts the actual token.
        assert!(!cmd.split_whitespace().any(|tok| tok == "--status-hook-tool"));
    }

    #[test]
    fn relay_cli_flag_selects_post_tool_for_post_tool_use_and_tool_for_everything_else() {
        assert_eq!(relay_cli_flag("PostToolUse"), "--status-hook-post-tool");
        assert_eq!(relay_cli_flag("PreToolUse"), "--status-hook-tool");
        assert_eq!(relay_cli_flag("SomeFutureEvent"), "--status-hook-tool");
    }

    #[test]
    fn pre_tool_use_hook_uses_the_relay_command_not_the_static_echo() {
        let mut settings = json!({});
        merge_status_hooks(&mut settings, "unix", &CLAUDE, false);

        let pre_tool_use = settings["hooks"]["PreToolUse"].as_array().unwrap();
        let command = pre_tool_use[0]["hooks"].as_array().unwrap()[0]["command"].as_str().unwrap();
        assert!(command.contains("--status-hook-tool"));
        assert!(!command.contains("\"event\":\"tool\""));
    }

    #[test]
    fn post_tool_use_hook_uses_the_post_tool_relay_command() {
        const WITH_POST_TOOL_USE: JsonHookConfig = JsonHookConfig {
            path_components: &[".claude", "settings.json"],
            managed_events: &[ManagedEvent {
                source_event: "PostToolUse",
                mapped: "workflow_done",
                matcher: None,
                captures_tool_data: true,
            }],
        };
        let mut settings = json!({});
        merge_status_hooks(&mut settings, "unix", &WITH_POST_TOOL_USE, false);

        let post_tool_use = settings["hooks"]["PostToolUse"].as_array().unwrap();
        let command = post_tool_use[0]["hooks"].as_array().unwrap()[0]["command"].as_str().unwrap();
        assert!(command.contains("--status-hook-post-tool"));
        assert!(!command.split_whitespace().any(|tok| tok == "--status-hook-tool"));
    }

    #[test]
    fn skip_tool_relay_omits_the_pre_tool_use_hook_but_keeps_the_rest() {
        let mut settings = json!({});
        merge_status_hooks(&mut settings, "unix", &CLAUDE, true);

        // Never installed at all on a fresh settings file — no "PreToolUse" entry.
        let pre_tool_use = settings["hooks"]["PreToolUse"].as_array();
        assert!(pre_tool_use.map_or(true, |arr| !arr.iter().any(is_ours)));

        let stop = settings["hooks"]["Stop"].as_array().unwrap();
        assert!(stop.iter().any(is_ours));
    }

    #[test]
    fn remote_install_appends_locally_only_no_backend_post() {
        let mut settings = json!({});
        // skip_tool_relay=true is exactly what install() passes for a remote host.
        merge_status_hooks(&mut settings, "unix", &CLAUDE, true);

        let stop = settings["hooks"]["Stop"].as_array().unwrap();
        let command = stop.iter().find(|g| is_ours(g)).unwrap()["hooks"].as_array().unwrap()[0]["command"]
            .as_str()
            .unwrap();
        assert!(!command.contains("curl"));
        assert!(!command.contains("ATELIER_BACKEND_URL"));
        assert!(command.contains(">> \"$ATELIER_STATUS_FILE\""));
    }

    #[test]
    fn local_install_keeps_the_unconditional_file_write_unchanged() {
        let mut settings = json!({});
        merge_status_hooks(&mut settings, "unix", &CLAUDE, false);

        let stop = settings["hooks"]["Stop"].as_array().unwrap();
        let command = stop.iter().find(|g| is_ours(g)).unwrap()["hooks"].as_array().unwrap()[0]["command"]
            .as_str()
            .unwrap();
        assert!(!command.contains("curl"));
        assert!(!command.contains("ATELIER_BACKEND_URL"));
        assert!(command.contains(">> \"$ATELIER_STATUS_FILE\""));
    }

    #[test]
    fn skip_tool_relay_removes_a_previously_installed_relay_hook() {
        let mut settings = json!({});
        merge_status_hooks(&mut settings, "unix", &CLAUDE, false);
        assert!(settings["hooks"]["PreToolUse"].as_array().unwrap().iter().any(is_ours));

        merge_status_hooks(&mut settings, "unix", &CLAUDE, true);
        assert!(!settings["hooks"]["PreToolUse"].as_array().unwrap().iter().any(is_ours));
    }

    fn account_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("atelier-status-hooks-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn install_in(dir: &std::path::Path) -> Result<(), AppError> {
        tauri::async_runtime::block_on(install(&CLAUDE, None, Some(dir.display().to_string())))
    }

    fn uninstall_in(dir: &std::path::Path) -> Result<(), AppError> {
        tauri::async_runtime::block_on(uninstall(&CLAUDE, None, Some(dir.display().to_string())))
    }

    #[test]
    fn a_settings_file_that_is_not_a_json_object_is_refused_and_left_untouched() {
        let dir = account_dir("invalid");
        let file = dir.join("settings.json");
        for body in ["{\"permissions\": {\"deny\": [\"Bash\"]},}", "[\"keep\"]"] {
            std::fs::write(&file, body).unwrap();
            for result in [install_in(&dir), uninstall_in(&dir)] {
                let error = result.unwrap_err();
                assert_eq!(error.code, "parse_error");
                assert!(error.message.contains(&file.display().to_string()), "{}", error.message);
            }
            assert_eq!(std::fs::read_to_string(&file).unwrap(), body);
        }
    }

    #[test]
    fn an_unreadable_settings_file_is_refused() {
        let dir = account_dir("unreadable");
        std::fs::write(dir.join("settings.json"), [0xff, 0xfe, b'{', b'}']).unwrap();
        assert!(install_in(&dir).is_err());
        assert_eq!(std::fs::read(dir.join("settings.json")).unwrap(), [0xff, 0xfe, b'{', b'}']);
    }

    #[test]
    fn install_then_uninstall_keeps_the_users_settings() {
        let dir = account_dir("roundtrip");
        let file = dir.join("settings.json");
        std::fs::write(&file, "{\"permissions\":{\"deny\":[\"Bash\"]}}").unwrap();
        install_in(&dir).unwrap();
        let installed = std::fs::read_to_string(&file).unwrap();
        assert!(installed.contains(SENTINEL) && installed.contains("deny"));
        uninstall_in(&dir).unwrap();
        let removed = std::fs::read_to_string(&file).unwrap();
        assert!(!removed.contains(SENTINEL) && removed.contains("deny"));
    }

    #[test]
    fn install_creates_a_missing_file_and_uninstall_does_not() {
        let dir = account_dir("missing");
        let file = dir.join("settings.json");
        uninstall_in(&dir).unwrap();
        assert!(!file.exists());
        install_in(&dir).unwrap();
        assert!(std::fs::read_to_string(&file).unwrap().contains(SENTINEL));
    }

    const REMOTE_PATH: &str = "~/.claude/settings.json";

    fn install_over(read: Result<&[u8], AppError>) -> (Result<(), AppError>, Option<String>) {
        let mut written = None;
        let result = install_remote(&CLAUDE, "box", REMOTE_PATH, |_, _| read.map(<[u8]>::to_vec), |host, path, body| {
            assert_eq!((host, path), ("box", REMOTE_PATH));
            written = Some(body.to_string());
            Ok(())
        });
        (result, written)
    }

    fn uninstall_over(read: Result<&[u8], AppError>) -> (Result<(), AppError>, Option<String>) {
        let mut written = None;
        let result = uninstall_remote(&CLAUDE, "box", REMOTE_PATH, |_, _| read.map(<[u8]>::to_vec), |host, path, body| {
            assert_eq!((host, path), ("box", REMOTE_PATH));
            written = Some(body.to_string());
            Ok(())
        });
        (result, written)
    }

    #[test]
    fn a_remote_settings_file_that_cannot_be_read_back_is_never_written() {
        for run in [install_over, uninstall_over] {
            for (read, code) in [
                (Ok(&b"{\"model\":\"\xff\"}"[..]), "parse_error"),
                (Ok(&b"{\"model\":"[..]), "parse_error"),
                (Err(AppError::ssh("connection lost")), "ssh_error"),
            ] {
                let (result, written) = run(read);
                assert_eq!(result.unwrap_err().code, code);
                assert_eq!(written, None);
            }
        }
    }

    #[test]
    fn a_remote_install_then_uninstall_keeps_the_users_settings() {
        let (result, installed) = install_over(Ok(b"{\"permissions\":{\"deny\":[\"Bash\"]}}"));
        result.unwrap();
        let installed = installed.unwrap();
        assert!(installed.contains(SENTINEL) && installed.contains("deny"));

        let (result, removed) = uninstall_over(Ok(installed.as_bytes()));
        result.unwrap();
        let removed = removed.unwrap();
        assert!(!removed.contains(SENTINEL) && removed.contains("deny"));
    }

    #[test]
    fn a_remote_install_creates_a_missing_file_and_uninstall_does_not() {
        let (result, written) = install_over(Ok(b""));
        result.unwrap();
        assert!(written.unwrap().contains(SENTINEL));

        let (result, written) = uninstall_over(Ok(b""));
        result.unwrap();
        assert_eq!(written, None);
    }
}
