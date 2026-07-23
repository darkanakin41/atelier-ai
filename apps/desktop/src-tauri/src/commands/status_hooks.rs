use crate::commands::remote_file::{resolve_local, resolve_remote, write_remote_file};
use crate::AppError;
use serde_json::{json, Map, Value};
use std::path::PathBuf;

/// Marker embedded in every hook command we install, so uninstall removes
/// exactly our entries and never touches user-authored hooks.
pub const SENTINEL: &str = "atelier-status-hook";

/// One event this integration manages: `source_event` is the harness's own
/// hook-event name (e.g. Claude's "Stop"), `mapped` is the SessionEvent
/// string written to the status file ("started"/"done"/"blocked"/"tool"),
/// `matcher` narrows the hook to a specific notification subtype when the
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
/// status file. Shared by `hook_command`'s unix branch and
/// `hook_command_remote` so the on-disk line format lives in exactly one place.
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
/// re-invokes this same binary (`<exe> --status-hook-tool`) rather than doing
/// the parsing inline in shell. Stdin passes through untouched to the child
/// process in both PowerShell's `&` and a plain POSIX command invocation, so
/// Claude Code's piped JSON reaches the relay unchanged.
pub fn hook_command_tool_relay(os: &str) -> String {
    let exe = std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| "atelier-ai".to_string());
    // `exe` is interpolated unquoted-escaped into a shell command string. It is the
    // app's own install path (not external input), so we assume it contains no literal
    // `"` that would break out of the surrounding quotes — safe under the trust model.
    if os == "windows" {
        format!("if ($env:ATELIER_STATUS_FILE) {{ & \"{exe}\" --status-hook-tool }} # {SENTINEL}")
    } else {
        format!("[ -n \"$ATELIER_STATUS_FILE\" ] && \"{exe}\" --status-hook-tool # {SENTINEL}")
    }
}

/// Hook command for a REMOTE install's mapped SessionEvent. This is a
/// **dual-write**: it ALWAYS appends to the local status file AND additionally
/// attempts a best-effort POST to the backend using
/// $ATELIER_BACKEND_URL/$ATELIER_BACKEND_SESSION_ID (exported into the remote
/// launch script by agents.ts's buildCommand — see
/// resolveSessionCommand.ts/WorkspacePaneLayer.tsx for where those values come
/// from). The curl POST's success or failure does NOT gate the file write.
///
/// Why remote dual-writes but local (`hook_command`) doesn't: the machine that
/// LAUNCHED a remote session has an `agent`-kind pane whose status comes
/// exclusively from the local status file via SSH-tail-poll (status_watch.rs's
/// remote poll path, consumed by usePtySession.ts) — it is never wired to the
/// backend's WS broadcast (only a *different* machine's `watch`-kind pane
/// consumes that, via usePtyWatch.ts). If the file write were gated on the POST
/// failing, then once the backend became reachable the file would stop being
/// written and the launcher's own status indicator would freeze. So the file
/// append is unconditional (preserving the launcher's own status exactly as
/// before), and the POST is layered on top so other paired machines still get
/// the backend-broadcast status. The local case needs no such POST here because
/// the frontend's globalStatusListener.ts already forwards local events to the
/// backend as a *separate*, additive best-effort push — local file delivery
/// there was never conditional to begin with.
///
/// `-f` makes curl exit non-zero on an HTTP error status (not just a connection
/// failure) — harmless now that the exit status no longer gates anything, kept
/// so the attempt cleanly no-ops on a 404 (backend up but session row missing).
/// This runs synchronously inline with the agent's own hook invocation (unlike
/// hook_command_tool_relay's binary re-invocation, not available on a remote
/// host), so its timeouts are added latency the user feels directly on every
/// mapped hook fire — not just once per session. PreToolUse is excluded for
/// remote installs (skip_tool_relay), so the worst case is bounded by turns,
/// not tool calls: at most 3 fires per turn (started, an optional blocked,
/// done). --connect-timeout 0.3 covers a LAN/VPN connect (sub-50ms RTT even
/// under load) with 6x headroom while capping a dropped-SYN/firewalled backend
/// at 300ms instead of 1s; --max-time 0.8 gives a tiny JSON POST room to
/// complete against a briefly slow backend (GC pause, DB contention) without
/// treating "slow" as "down", while still capping a hung backend at 800ms
/// instead of 2s. Together that keeps the worst-case added delay per turn at
/// ~2.4s (3 fires x 0.8s) versus 6s at the original 1/2s values, with no
/// realistic false-negative risk added since reachable backends resolve in low
/// tens of ms.
pub fn hook_command_remote(mapped: &str) -> String {
    format!(
        "{}; if [ -n \"$ATELIER_BACKEND_URL\" ] && [ -n \"$ATELIER_BACKEND_SESSION_ID\" ]; then curl -sS -f -X POST \"$ATELIER_BACKEND_URL/sessions/$ATELIER_BACKEND_SESSION_ID/status-event\" -H 'Content-Type: application/json' --connect-timeout 0.3 --max-time 0.8 -d \"{{\\\"event\\\":\\\"{mapped}\\\",\\\"ts\\\":$(date +%s%3N)}}\" -o /dev/null || :; fi # {SENTINEL}",
        local_file_append_fragment(mapped)
    )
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
            hook_command_tool_relay(os)
        } else if skip_tool_relay {
            // skip_tool_relay is only ever true for a remote install (see
            // install()'s Some(host) branch) — reused here as the "this is
            // remote" signal rather than adding a second flag, since the two
            // conditions always coincide.
            hook_command_remote(event.mapped)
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

fn local_settings_path(cfg: &JsonHookConfig) -> PathBuf {
    resolve_local(cfg.path_components, None)
}

fn remote_settings_path(cfg: &JsonHookConfig) -> String {
    resolve_remote(cfg.path_components, None)
}

fn host_os() -> &'static str {
    if cfg!(target_os = "windows") { "windows" } else { "unix" }
}

fn load_json(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or_else(|_| Value::Object(Map::new()))
}

pub async fn install(cfg: &'static JsonHookConfig, host: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || match host {
        None => {
            let path = local_settings_path(cfg);
            let text = std::fs::read_to_string(&path).unwrap_or_default();
            let mut json = load_json(&text);
            merge_status_hooks(&mut json, host_os(), cfg, false);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).map_err(AppError::io)?;
            }
            let body = serde_json::to_vec_pretty(&json)
                .map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            std::fs::write(&path, body).map_err(AppError::io)
        }
        Some(host) => {
            let remote_path = remote_settings_path(cfg);
            let text = String::from_utf8_lossy(
                &crate::commands::skills::ssh_run(&host, &format!("cat {remote_path} 2>/dev/null"))?,
            )
            .to_string();
            let mut json = load_json(&text);
            merge_status_hooks(&mut json, "unix", cfg, true);
            let body = serde_json::to_string_pretty(&json)
                .map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            write_remote_file(&host, &remote_path, &body)
        }
    })
    .await
    .map_err(AppError::io)?
}

pub async fn uninstall(cfg: &'static JsonHookConfig, host: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || match host {
        None => {
            let path = local_settings_path(cfg);
            let Ok(text) = std::fs::read_to_string(&path) else { return Ok(()) };
            let mut json = load_json(&text);
            unmerge_status_hooks(&mut json, cfg);
            let body = serde_json::to_vec_pretty(&json)
                .map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            std::fs::write(&path, body).map_err(AppError::io)
        }
        Some(host) => {
            let remote_path = remote_settings_path(cfg);
            let text = String::from_utf8_lossy(
                &crate::commands::skills::ssh_run(&host, &format!("cat {remote_path} 2>/dev/null"))?,
            )
            .to_string();
            if text.trim().is_empty() { return Ok(()); }
            let mut json = load_json(&text);
            unmerge_status_hooks(&mut json, cfg);
            let body = serde_json::to_string_pretty(&json)
                .map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            write_remote_file(&host, &remote_path, &body)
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
            ManagedEvent { source_event: "PreToolUse", mapped: "tool", matcher: None, captures_tool_data: true },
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
        assert_eq!(remote_settings_path(&CLAUDE), "~/.claude/settings.json");
    }

    #[test]
    fn tool_relay_command_is_env_gated_and_marked() {
        let win = hook_command_tool_relay("windows");
        assert!(win.contains("$env:ATELIER_STATUS_FILE"));
        assert!(win.contains("--status-hook-tool"));
        assert!(win.contains(SENTINEL));

        let unix = hook_command_tool_relay("unix");
        assert!(unix.contains("$ATELIER_STATUS_FILE"));
        assert!(unix.contains("--status-hook-tool"));
        assert!(unix.contains(SENTINEL));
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
    fn remote_hook_command_guards_on_both_backend_env_vars() {
        let cmd = hook_command_remote("started");
        assert!(cmd.contains("[ -n \"$ATELIER_BACKEND_URL\" ]"));
        assert!(cmd.contains("[ -n \"$ATELIER_BACKEND_SESSION_ID\" ]"));
        assert!(cmd.contains(SENTINEL));
    }

    #[test]
    fn remote_hook_command_posts_the_mapped_event_with_a_short_timeout() {
        let cmd = hook_command_remote("blocked");
        assert!(cmd.contains("curl -sS -f -X POST"));
        assert!(cmd.contains("$ATELIER_BACKEND_URL/sessions/$ATELIER_BACKEND_SESSION_ID/status-event"));
        assert!(cmd.contains("\\\"event\\\":\\\"blocked\\\""));
        assert!(cmd.contains("--connect-timeout 0.3"));
        assert!(cmd.contains("--max-time 0.8"));
    }

    #[test]
    fn remote_hook_command_always_appends_locally_regardless_of_curl_outcome() {
        let cmd = hook_command_remote("done");
        // The file append is unconditional — it precedes the curl attempt and is
        // never nested inside an `else`/failure branch of the POST.
        assert!(cmd.starts_with("[ -n \"$ATELIER_STATUS_FILE\" ]"));
        assert!(!cmd.contains("else [ -n \"$ATELIER_STATUS_FILE\" ]"));
        assert!(cmd.contains("\"event\":\"done\""));
        assert!(cmd.contains(">> \"$ATELIER_STATUS_FILE\""));
    }

    #[test]
    fn remote_hook_command_still_attempts_the_backend_post_without_gating_the_file_write() {
        let cmd = hook_command_remote("done");
        // Best-effort POST is present but its exit status doesn't gate anything:
        // the curl runs in its own `if <env vars set>` block, ORed with `:`.
        assert!(cmd.contains("curl -sS -f -X POST"));
        assert!(cmd.contains("-o /dev/null || :"));
        assert!(!cmd.contains("; then :; else"));
    }

    #[test]
    fn remote_install_dual_writes_the_backend_push_and_the_local_file() {
        let mut settings = json!({});
        // skip_tool_relay=true is exactly what install() passes for a remote host.
        merge_status_hooks(&mut settings, "unix", &CLAUDE, true);

        let stop = settings["hooks"]["Stop"].as_array().unwrap();
        let command = stop.iter().find(|g| is_ours(g)).unwrap()["hooks"].as_array().unwrap()[0]["command"]
            .as_str()
            .unwrap();
        assert!(command.contains("curl -sS -f -X POST"));
        assert!(command.contains("ATELIER_BACKEND_URL"));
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
}
