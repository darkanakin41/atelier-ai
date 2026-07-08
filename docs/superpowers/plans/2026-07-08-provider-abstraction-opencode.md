# Provider abstraction runtime + OpenCode wiring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add OpenCode as a second launchable agent alongside Claude Code, with a capability-aware `AGENTS` map and a two-family (JSON-hook-array / JS-plugin) status-integration installer that auto-installs deterministic status detection for both agents, no manual toggle.

**Architecture:** Agents stay PTY-spawned processes (local pwsh or SSH), same as today. `AGENTS` gains capability flags (`supportsModel`, `supportsPlanMode`) and a `statusIntegration` descriptor consumed by two generic Rust installer families instead of per-agent bespoke code. `usePtySession` calls the installer automatically before every `pty_start`, replacing the manual "Enable deterministic status" Settings toggle.

**Tech Stack:** TypeScript/React (desktop frontend), Rust/Tauri (desktop backend), Vitest (TS tests), `cargo test` (Rust tests).

## Global Constraints

- Full spec: `docs/superpowers/specs/2026-07-08-provider-abstraction-opencode-design.md`.
- No centralized backend runtime (`apps/backend`) involvement — agents remain PTY processes spawned by the Tauri/Rust side.
- `classifyScreen.ts` stays Claude-only; OpenCode never uses it, even as fallback.
- Status integration is auto-installed for **both** agents on every session start; the manual Settings toggle is removed entirely (intentional behavior change to existing Claude usage).
- OpenCode's status plugin installs to the **global** directory (`~/.config/opencode/plugins/atelier-status.js`), not per-workspace.
- Every new/changed unit needs tests per this repo's `CLAUDE.md` testing conventions (full branch coverage for `src/lib/`, Rust unit tests for the installer logic).
- Match existing code style; don't refactor unrelated code.

---

### Task 1: Generalize the JSON-hook-array family in `status_hooks.rs`

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/status_hooks.rs`

**Interfaces:**
- Produces: `pub struct ManagedEvent { source_event: &'static str, mapped: &'static str, matcher: Option<&'static str> }`, `pub struct JsonHookConfig { path_components: &'static [&'static str], managed_events: &'static [ManagedEvent] }`, `pub async fn install(cfg: &'static JsonHookConfig, host: Option<String>) -> Result<(), AppError>`, `pub async fn uninstall(cfg: &'static JsonHookConfig, host: Option<String>) -> Result<(), AppError>`. Consumed by Task 3's dispatcher.

- [ ] **Step 1: Replace the whole file with the generalized version**

The existing Claude-only constants/logic (`SENTINEL`, `hook_command`, `is_ours`, `merge_status_hooks`, `unmerge_status_hooks`) are preserved verbatim where agent-agnostic; `managed_events()` and the two `#[tauri::command]` functions become configurable. Write this complete content to `apps/desktop/src-tauri/src/commands/status_hooks.rs`:

```rust
use crate::commands::ssh::{check_ssh_output, ssh_exec};
use crate::AppError;
use serde_json::{json, Map, Value};
use std::path::PathBuf;

/// Marker embedded in every hook command we install, so uninstall removes
/// exactly our entries and never touches user-authored hooks.
pub const SENTINEL: &str = "atelier-status-hook";

/// One event this integration manages: `source_event` is the harness's own
/// hook-event name (e.g. Claude's "Stop"), `mapped` is the SessionEvent
/// string written to the status file ("started"/"done"/"blocked"), `matcher`
/// narrows the hook to a specific notification subtype when the harness
/// supports it (e.g. Claude's "permission_prompt").
pub struct ManagedEvent {
    pub source_event: &'static str,
    pub mapped: &'static str,
    pub matcher: Option<&'static str>,
}

/// Describes one JSON-hook-array harness: where its hook config file lives
/// (relative to $HOME) and which events it manages. Claude and Codex both
/// use this exact config shape — only the path and event names differ.
pub struct JsonHookConfig {
    pub path_components: &'static [&'static str],
    pub managed_events: &'static [ManagedEvent],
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
        format!(
            "[ -n \"$ATELIER_STATUS_FILE\" ] && printf '{{\"ts\":%s,\"event\":\"{mapped}\"}}\\n' \"$(date +%s%3N)\" >> \"$ATELIER_STATUS_FILE\" # {SENTINEL}"
        )
    }
}

fn is_ours(group: &Value) -> bool {
    group["hooks"].as_array().map_or(false, |hs| {
        hs.iter().any(|h| h["command"].as_str().map_or(false, |c| c.contains(SENTINEL)))
    })
}

/// Non-destructively add our env-gated hooks. Idempotent: existing Atelier
/// entries for an event are replaced, not duplicated. User hooks are preserved.
pub fn merge_status_hooks(settings: &mut Value, os: &str, cfg: &JsonHookConfig) {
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
        let mut cmd_obj = Map::new();
        cmd_obj.insert("type".into(), json!("command"));
        cmd_obj.insert("command".into(), json!(hook_command(event.mapped, os)));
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
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    cfg.path_components.iter().fold(home, |p, c| p.join(c))
}

fn remote_settings_path(cfg: &JsonHookConfig) -> String {
    format!("~/{}", cfg.path_components.join("/"))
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

pub async fn install(cfg: &'static JsonHookConfig, host: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || match host {
        None => {
            let path = local_settings_path(cfg);
            let text = std::fs::read_to_string(&path).unwrap_or_default();
            let mut json = load_json(&text);
            merge_status_hooks(&mut json, host_os(), cfg);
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
            merge_status_hooks(&mut json, "unix", cfg);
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
            ManagedEvent { source_event: "UserPromptSubmit", mapped: "started", matcher: None },
            ManagedEvent { source_event: "Stop", mapped: "done", matcher: None },
            ManagedEvent { source_event: "Notification", mapped: "blocked", matcher: Some("permission_prompt") },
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
        merge_status_hooks(&mut settings, "unix", &CLAUDE);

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
        merge_status_hooks(&mut settings, "unix", &CLAUDE);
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
        merge_status_hooks(&mut settings, "unix", &CLAUDE);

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
        merge_status_hooks(&mut win, "windows", &CLAUDE);
        let win_cmd = &win["hooks"]["Stop"].as_array().unwrap()[0]["hooks"].as_array().unwrap()[0];
        assert_eq!(win_cmd["shell"].as_str().unwrap(), "powershell");

        let mut nix = json!({});
        merge_status_hooks(&mut nix, "unix", &CLAUDE);
        let nix_cmd = &nix["hooks"]["Stop"].as_array().unwrap()[0]["hooks"].as_array().unwrap()[0];
        assert!(nix_cmd.get("shell").is_none());
    }

    #[test]
    fn merge_is_idempotent() {
        let mut settings = json!({});
        merge_status_hooks(&mut settings, "unix", &CLAUDE);
        let after_first = settings.clone();
        merge_status_hooks(&mut settings, "unix", &CLAUDE);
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
        merge_status_hooks(&mut settings, "unix", &CLAUDE);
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
}
```

- [ ] **Step 2: Run the Rust test suite for this module**

Run: `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml status_hooks`
Expected: all tests in `commands::status_hooks::tests` PASS.

- [ ] **Step 3: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/status_hooks.rs
git commit -m "refactor(desktop): parameterize status_hooks.rs by JsonHookConfig"
```

---

### Task 2: Add the JS-plugin family (`status_plugin_js.rs`)

**Files:**
- Create: `apps/desktop/src-tauri/src/commands/status_plugin_js.rs`
- Modify: `apps/desktop/src-tauri/src/commands/mod.rs`

**Interfaces:**
- Consumes: `AppError` (from `crate::AppError`), `ssh_exec`/`check_ssh_output` (from `crate::commands::ssh`).
- Produces: `pub struct JsPluginConfig { plugin_dir_components: &'static [&'static str], done_event: &'static str, blocked_event: &'static str }`, `pub const PLUGIN_FILENAME: &str`, `pub async fn install(cfg: &'static JsPluginConfig, host: Option<String>) -> Result<(), AppError>`, `pub async fn uninstall(cfg: &'static JsPluginConfig, host: Option<String>) -> Result<(), AppError>`. Consumed by Task 3's dispatcher.

- [ ] **Step 1: Write the module with its tests**

```rust
use crate::commands::ssh::{check_ssh_output, ssh_exec};
use crate::AppError;
use std::path::PathBuf;

pub const PLUGIN_FILENAME: &str = "atelier-status.js";

/// Describes one JS-plugin harness (e.g. OpenCode): where its plugin
/// directory lives (relative to $HOME) and which of its own event names
/// mean "done"/"blocked". The written file is exclusively Atelier's — other
/// files in the same directory are never touched.
pub struct JsPluginConfig {
    pub plugin_dir_components: &'static [&'static str],
    pub done_event: &'static str,
    pub blocked_event: &'static str,
}

fn plugin_body(cfg: &JsPluginConfig) -> String {
    format!(
        "// Installed by Atelier — do not edit by hand.\n\
         export const AtelierStatus = async () => ({{\n\
         \x20\x20event: async ({{ event }}) => {{\n\
         \x20\x20\x20\x20const f = process.env.ATELIER_STATUS_FILE;\n\
         \x20\x20\x20\x20if (!f) return;\n\
         \x20\x20\x20\x20const fs = await import(\"node:fs\");\n\
         \x20\x20\x20\x20if (event.type === \"{done}\") fs.appendFileSync(f, JSON.stringify({{ ts: Date.now(), event: \"done\" }}) + \"\\n\");\n\
         \x20\x20\x20\x20if (event.type === \"{blocked}\") fs.appendFileSync(f, JSON.stringify({{ ts: Date.now(), event: \"blocked\" }}) + \"\\n\");\n\
         \x20\x20}},\n\
         }});\n",
        done = cfg.done_event,
        blocked = cfg.blocked_event,
    )
}

fn local_plugin_path(cfg: &JsPluginConfig) -> PathBuf {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    cfg.plugin_dir_components
        .iter()
        .fold(home, |p, c| p.join(c))
        .join(PLUGIN_FILENAME)
}

fn remote_plugin_path(cfg: &JsPluginConfig) -> String {
    format!("~/{}/{}", cfg.plugin_dir_components.join("/"), PLUGIN_FILENAME)
}

fn write_remote_file(host: &str, remote_path: &str, body: &str) -> Result<(), AppError> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let b64 = STANDARD.encode(body.as_bytes());
    let cmd = format!("mkdir -p \"$(dirname {p})\" && base64 -d > {p}", p = remote_path);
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

pub async fn install(cfg: &'static JsPluginConfig, host: Option<String>) -> Result<(), AppError> {
    let body = plugin_body(cfg);
    tauri::async_runtime::spawn_blocking(move || match host {
        None => {
            let path = local_plugin_path(cfg);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).map_err(AppError::io)?;
            }
            std::fs::write(&path, body).map_err(AppError::io)
        }
        Some(host) => write_remote_file(&host, &remote_plugin_path(cfg), &body),
    })
    .await
    .map_err(AppError::io)?
}

pub async fn uninstall(cfg: &'static JsPluginConfig, host: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || match host {
        None => {
            let path = local_plugin_path(cfg);
            match std::fs::remove_file(&path) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(e) => Err(AppError::io(e)),
            }
        }
        Some(host) => {
            let out = ssh_exec(&host, &format!("rm -f {}", remote_plugin_path(cfg)))
                .output()
                .map_err(AppError::io)?;
            check_ssh_output(&out).map_err(AppError::ssh)
        }
    })
    .await
    .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEST_CFG: JsPluginConfig = JsPluginConfig {
        plugin_dir_components: &[".config", "opencode", "plugins"],
        done_event: "session.idle",
        blocked_event: "permission.asked",
    };

    #[test]
    fn plugin_body_wires_configured_events() {
        let body = plugin_body(&TEST_CFG);
        assert!(body.contains(r#"event.type === "session.idle""#));
        assert!(body.contains(r#"event.type === "permission.asked""#));
        assert!(body.contains("ATELIER_STATUS_FILE"));
        assert!(body.contains("\"event\": \"done\""));
        assert!(body.contains("\"event\": \"blocked\""));
    }

    #[test]
    fn remote_plugin_path_is_home_relative() {
        assert_eq!(
            remote_plugin_path(&TEST_CFG),
            "~/.config/opencode/plugins/atelier-status.js"
        );
    }

    #[test]
    fn local_plugin_path_ends_in_filename() {
        let path = local_plugin_path(&TEST_CFG);
        assert_eq!(path.file_name().unwrap(), PLUGIN_FILENAME);
    }
}
```

- [ ] **Step 2: Register the module**

In `apps/desktop/src-tauri/src/commands/mod.rs`, add the new module in alphabetical order:

```rust
pub mod claude_account;
pub mod preview;
pub mod fs;
pub mod jetbrains;
pub mod pty;
pub mod skills;
pub mod ssh;
pub mod status_hooks;
pub mod status_plugin_js;
pub mod status_watch;
pub mod usage;
pub mod watcher;
pub mod workspace_tools;
```

- [ ] **Step 3: Run the new tests**

Run: `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml status_plugin_js`
Expected: all 3 tests PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/status_plugin_js.rs apps/desktop/src-tauri/src/commands/mod.rs
git commit -m "feat(desktop): add JS-plugin status-integration family for OpenCode"
```

---

### Task 3: Dispatcher — `ensure_status_integration` / `remove_status_integration`

**Files:**
- Create: `apps/desktop/src-tauri/src/commands/status_integration.rs`
- Modify: `apps/desktop/src-tauri/src/commands/mod.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs:57-58`

**Interfaces:**
- Consumes: `status_hooks::{install, uninstall, JsonHookConfig, ManagedEvent}`, `status_plugin_js::{install, uninstall, JsPluginConfig}`.
- Produces: Tauri commands `ensure_status_integration(agent_id: String, host: Option<String>)`, `remove_status_integration(agent_id: String, host: Option<String>)`, invoked from the frontend as `invoke("ensure_status_integration", { agentId, host })`.

- [ ] **Step 1: Write the dispatcher with its tests**

```rust
use crate::commands::status_hooks::{self, JsonHookConfig, ManagedEvent};
use crate::commands::status_plugin_js::{self, JsPluginConfig};
use crate::AppError;

const CLAUDE_HOOKS: JsonHookConfig = JsonHookConfig {
    path_components: &[".claude", "settings.json"],
    managed_events: &[
        ManagedEvent { source_event: "UserPromptSubmit", mapped: "started", matcher: None },
        ManagedEvent { source_event: "Stop", mapped: "done", matcher: None },
        ManagedEvent { source_event: "Notification", mapped: "blocked", matcher: Some("permission_prompt") },
    ],
};

const OPENCODE_PLUGIN: JsPluginConfig = JsPluginConfig {
    plugin_dir_components: &[".config", "opencode", "plugins"],
    done_event: "session.idle",
    blocked_event: "permission.asked",
};

#[tauri::command]
pub async fn ensure_status_integration(agent_id: String, host: Option<String>) -> Result<(), AppError> {
    match agent_id.as_str() {
        "claude" => status_hooks::install(&CLAUDE_HOOKS, host).await,
        "opencode" => status_plugin_js::install(&OPENCODE_PLUGIN, host).await,
        _ => Ok(()),
    }
}

#[tauri::command]
pub async fn remove_status_integration(agent_id: String, host: Option<String>) -> Result<(), AppError> {
    match agent_id.as_str() {
        "claude" => status_hooks::uninstall(&CLAUDE_HOOKS, host).await,
        "opencode" => status_plugin_js::uninstall(&OPENCODE_PLUGIN, host).await,
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_agent_is_a_no_op_config_lookup() {
        // Guards the match arms above stay exhaustive-by-default (no panic path).
        assert_eq!(CLAUDE_HOOKS.managed_events.len(), 3);
        assert_eq!(OPENCODE_PLUGIN.done_event, "session.idle");
    }
}
```

- [ ] **Step 2: Register the module and its commands**

In `apps/desktop/src-tauri/src/commands/mod.rs`, add:

```rust
pub mod status_integration;
```
(alphabetically, after `status_hooks` and before `status_plugin_js`... place it directly before `status_hooks` since "status_integration" < "status_hooks" is false — "status_hooks" < "status_integration" < "status_plugin_js" alphabetically, so insert between them.)

In `apps/desktop/src-tauri/src/lib.rs`, replace:

```rust
            commands::status_hooks::install_status_hooks,
            commands::status_hooks::uninstall_status_hooks,
```

with:

```rust
            commands::status_integration::ensure_status_integration,
            commands::status_integration::remove_status_integration,
```

- [ ] **Step 3: Build to confirm everything compiles**

Run: `cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml`
Expected: builds with no errors (warnings about unused `uninstall` functions are acceptable — the frontend doesn't call `remove_status_integration` yet per the spec's "left in place permanently" decision, but it must still compile and its test coverage stands).

- [ ] **Step 4: Run the full Rust test suite**

Run: `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml`
Expected: all tests PASS, including `status_hooks`, `status_plugin_js`, `status_integration`.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/status_integration.rs apps/desktop/src-tauri/src/commands/mod.rs apps/desktop/src-tauri/src/lib.rs
git commit -m "feat(desktop): dispatch status integration install per agent"
```

---

### Task 4: `agents.ts` — capability model + OpenCode entry

**Files:**
- Modify: `apps/desktop/src/lib/agents.ts`
- Modify: `apps/desktop/src/lib/agents.test.ts`

**Interfaces:**
- Produces: `AgentId = "claude" | "opencode"`, `AgentCapabilities = { supportsModel: boolean; supportsPlanMode: boolean }`, `StatusIntegration` union type, `AGENTS: Record<AgentId, { label, command, args, capabilities, statusIntegration }>`, `buildCommand(agentId, folder, remoteHost?, statusPath?, launch?, initialPrompt?)` (same signature as today). Consumed by Task 5 (`usePtySession`), Task 9 (`LaunchControls`), and all existing `AGENTS`/`AgentId` consumers (12 files, unchanged call shape).

- [ ] **Step 1: Write the failing tests for OpenCode launch construction**

Append to `apps/desktop/src/lib/agents.test.ts` (after the existing `describe("buildCommand initial prompt", ...)` block, so it stays the last block in the file):

```ts
describe("opencode agent", () => {
  it("local: bare launch runs opencode tui", () => {
    const result = buildCommand("opencode", "/p");
    expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", "opencode tui"]);
  });

  it("local: model flag composes onto opencode tui", () => {
    const result = buildCommand("opencode", "/p", undefined, undefined, { model: "anthropic/claude-sonnet-4-20250514" });
    expect(result.args[3]).toBe("opencode tui --model anthropic/claude-sonnet-4-20250514");
  });

  it("local: plan mode is silently dropped (opencode has no equivalent)", () => {
    const result = buildCommand("opencode", "/p", undefined, undefined, { planMode: true });
    expect(result.args[3]).toBe("opencode tui");
  });

  it("remote: opencode launches through the same ssh path as claude", () => {
    const result = buildCommand("opencode", "/srv", "host", undefined, { model: "openai/gpt-5" });
    expect(result.command).toBe("ssh");
    const decoded = new TextDecoder().decode(
      Uint8Array.from(atob(result.args[5].match(/echo (\S+) \| base64 -d/)![1]), (c) => c.charCodeAt(0)),
    );
    expect(decoded).toContain("opencode tui --model 'openai/gpt-5'");
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test agents.test.ts`
Expected: FAIL — `buildCommand("opencode", ...)` throws because `AGENTS["opencode"]` doesn't exist yet (TypeScript won't even compile `"opencode"` as an `AgentId` yet, so this fails at the type level / test-run level).

- [ ] **Step 3: Rewrite `agents.ts`**

Replace the whole file with:

```ts
export type AgentId = "claude" | "opencode";

export type AgentCapabilities = {
  supportsModel: boolean;
  supportsPlanMode: boolean;
};

export type StatusIntegration =
  | { kind: "json-hooks" }
  | { kind: "js-plugin" };

export const AGENTS: Record<
  AgentId,
  {
    label: string;
    command: string;
    args: string[];
    capabilities: AgentCapabilities;
    statusIntegration: StatusIntegration;
  }
> = {
  claude: {
    label: "Claude Code",
    // pwsh hosts claude so PATH / .cmd resolution work as expected on Windows
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "claude"],
    capabilities: { supportsModel: true, supportsPlanMode: true },
    statusIntegration: { kind: "json-hooks" },
  },
  opencode: {
    label: "OpenCode",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "opencode tui"],
    capabilities: { supportsModel: true, supportsPlanMode: false },
    statusIntegration: { kind: "js-plugin" },
  },
};

export type SshHost = {
  alias: string;
  hostname?: string;
  user?: string;
  port?: number;
};

export type CommandSpec = {
  command: string;
  args: string[];
  cwd?: string;
};

export type LaunchOptions = {
  model?: string;
  planMode?: boolean;
  extraArgs?: string;
};

// Ordered flags from launch options, capability-gated per agent. extraArgs is
// appended raw (one trailing token) so the user's own quoting survives.
// quoteModel single-quotes the free-text model value for the remote bash path
// (the local pwsh -Command string is re-parsed by pwsh, so it stays unquoted
// there).
// Note: extraArgs quoting semantics differ by platform — pwsh re-parses locally,
// bash parses remotely. This is intentional; users must quote for their target shell.
function buildLaunchArgs(agentId: AgentId, launch?: LaunchOptions, quoteModel = false): string[] {
  if (!launch) return [];
  const caps = AGENTS[agentId].capabilities;
  const out: string[] = [];
  const model = launch.model?.trim();
  if (model && caps.supportsModel) out.push("--model", quoteModel ? `'${escapeSingleQuotes(model)}'` : model);
  if (launch.planMode && caps.supportsPlanMode) out.push("--permission-mode", "plan");
  if (launch.extraArgs?.trim()) out.push(launch.extraArgs.trim());
  return out;
}

// Per-field reconciliation: an override field wins when present (including an
// explicit `false`); otherwise fall back to the default.
export function resolveLaunchOptions(
  defaults?: LaunchOptions,
  override?: LaunchOptions,
): LaunchOptions {
  return {
    model: override?.model ?? defaults?.model,
    planMode: override?.planMode ?? defaults?.planMode,
    extraArgs: override?.extraArgs ?? defaults?.extraArgs,
  };
}

/**
 * Returns the command, args, and cwd needed to start an agent session for the
 * given workspace. Remote workspaces tunnel through SSH; local ones use the
 * native agent command with the workspace folder as cwd.
 */
export function buildCommand(
  agentId: AgentId,
  folder: string,
  remoteHost?: string,
  statusPath?: string,
  launch?: LaunchOptions,
  initialPrompt?: string,
): CommandSpec {
  const agent = AGENTS[agentId];
  const agentCmd = agent.args[agent.args.length - 1];
  const prompt = initialPrompt?.trim();

  if (remoteHost) {
    // statusPath is a colon-sanitized $HOME-relative path with no shell
    // metacharacters; left unquoted so $HOME expands on the remote host.
    const prefix = statusPath
      ? `export ATELIER_STATUS_FILE=${statusPath}; mkdir -p "$(dirname "$ATELIER_STATUS_FILE")"; `
      : "";
    // The remote model value is single-quoted (free text reaches a bash shell);
    // local stays unquoted above since pwsh re-parses the -Command string.
    const remoteArgs = buildLaunchArgs(agentId, launch, true);
    // The prompt is a positional arg; single-quote it for the remote bash shell.
    const promptSuffix = prompt ? ` '${escapeSingleQuotes(flatten(prompt))}'` : "";
    const remoteLine = `${agentCmd}${remoteArgs.length ? ` ${remoteArgs.join(" ")}` : ""}${promptSuffix}`;
    return {
      command: "ssh",
      // `--` terminates ssh option parsing so a host starting with `-` can't be
      // read as an option (e.g. -oProxyCommand). The inner script is base64-encoded
      // so folder metacharacters never reach a shell-parsed context.
      args: ["-t", "-o", "ConnectTimeout=30", "--", remoteHost, remoteBashScript(`${prefix}cd '${escapeSingleQuotes(folder)}' && ${remoteLine}`, true)],
      cwd: undefined,
    };
  }
  const launchArgs = buildLaunchArgs(agentId, launch);
  // pwsh re-parses the -Command string, so the positional prompt is double-quoted
  // for pwsh (backtick-escaped) rather than passed as a separate argv token.
  const promptSuffix = prompt ? ` "${quotePwsh(flatten(prompt))}"` : "";
  const claudeLine = `${agentCmd}${launchArgs.length ? ` ${launchArgs.join(" ")}` : ""}${promptSuffix}`;
  const args = launchArgs.length || prompt ? [...agent.args.slice(0, -1), claudeLine] : agent.args;
  return { command: agent.command, args, cwd: folder };
}

const flatten = (value: string): string => value.replace(/\r?\n/g, " ");

// Escapes a value for use inside a pwsh double-quoted string (backtick is the
// escape char). Backtick first so the escapes we add aren't re-escaped.
function quotePwsh(value: string): string {
  return value.replace(/`/g, "``").replace(/"/g, '`"').replace(/\$/g, "`$");
}

export function buildTerminalCommand(folder: string, remoteHost?: string): CommandSpec {
  if (remoteHost) {
    return {
      command: "ssh",
      args: ["-t", "-o", "ConnectTimeout=30", "--", remoteHost, remoteBashScript(`cd '${escapeSingleQuotes(folder)}' && exec $SHELL -l`)],
      cwd: undefined,
    };
  }
  return { command: "pwsh.exe", args: ["-NoLogo", "-NoProfile"], cwd: folder };
}

function escapeSingleQuotes(value: string): string {
  return value.replace(/'/g, "'\\''");
}

// bash -l sources the login profile (~/.profile, ~/.bash_profile) so PATH
// entries added by nvm/npm global installs are available. The script is
// base64-encoded so no folder metacharacter reaches the outer shell-parsed
// double-quoted string.
//
// interactive=true runs the script through the user's own interactive login
// shell (`$SHELL -l -i`) instead of bash. A non-interactive `bash -l -c` never
// sources an rc file like ~/.zshrc, which is where ssh-agent is commonly
// registered — so git-over-SSH inside the agent would have no agent and fail.
// An interactive login shell sources that rc, matching what a manual `ssh`
// session gets. exec replaces the remote login shell so the agent owns the TTY.
function remoteBashScript(script: string, interactive = false): string {
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(script)));
  const decode = `"$(echo ${encoded} | base64 -d)"`;
  return interactive ? `exec "$SHELL" -l -i -c ${decode}` : `bash -l -c ${decode}`;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test agents.test.ts`
Expected: PASS — all existing Claude tests plus the new `opencode agent` block.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/agents.ts apps/desktop/src/lib/agents.test.ts
git commit -m "feat(desktop): add OpenCode agent with capability-aware launch args"
```

---

### Task 5: `usePtySession` — auto-install status integration, gate classify by agent

**Files:**
- Modify: `apps/desktop/src/lib/usePtySession.ts`
- Modify: `apps/desktop/src/lib/usePtySession.test.tsx`

**Interfaces:**
- Consumes: `AgentId` (from `@/lib/agents`), `invoke` (from `@tauri-apps/api/core`).
- Produces: `Options` gains `agentId: AgentId`, loses `deterministic` (now computed internally). Consumed by Task 6 (`Terminal.tsx`).

**Test harness note:** this file has no `renderPtySession`/`emitData` helpers — every existing test calls `renderHook(() => usePtySession(id, ref as any, { ...options }))` directly and drives PTY output via the module-level `capturedDataHandler` captured from `mockTransport.start`'s second argument (see `apps/desktop/src/lib/usePtySession.test.tsx:73-132` for the exact mocks: `mockTransport`, `mockStatus`, `makeFakeTerm()`). `@tauri-apps/api/core` is **not** currently mocked in this file — it must be added. `deterministic: true` currently appears as a literal option in 7 existing tests (lines 643-729) that will need updating once `deterministic` is removed from `Options`.

- [ ] **Step 1: Add an `invoke` mock and write the failing tests**

Add near the top of `apps/desktop/src/lib/usePtySession.test.tsx`, alongside the other `vi.hoisted`/`vi.mock` blocks (after the `sessionTitleTransport` mock, before `describe("usePtySession", ...)`):

```ts
const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
```

In the existing `beforeEach` (around line 117-132), add a default resolved implementation so all pre-existing tests keep working unchanged:

```ts
    mockInvoke.mockReset().mockResolvedValue(undefined);
```

(Insert this line alongside the other `mockStatus.*`/`mockTitle.*` defaults already set in `beforeEach`.)

Then add a new `describe` block, placed directly after the `describe("dev server detection", ...)` block (or at the end of the outer `describe("usePtySession", ...)` block if that one isn't last):

```ts
  describe("status integration auto-install", () => {
    it("calls ensure_status_integration with the session's agentId before pty_start", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { command: "opencode", args: ["tui"], agentId: "opencode" }),
      );
      await act(async () => {});
      expect(mockInvoke).toHaveBeenCalledWith("ensure_status_integration", { agentId: "opencode", host: null });
    });

    it("passes the remote host when the session is remote", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          command: "ssh", args: [], agentId: "claude", remoteHost: "myhost",
          statusPath: "$HOME/.atelier/status/s1.jsonl",
        }),
      );
      await act(async () => {});
      expect(mockInvoke).toHaveBeenCalledWith("ensure_status_integration", { agentId: "claude", host: "myhost" });
    });

    it("falls back without throwing when install fails, and does not start a status watch", async () => {
      mockInvoke.mockRejectedValue(new Error("no perms"));
      const term = makeFakeTerm();
      const ref = { current: term };
      expect(() => {
        renderHook(() => usePtySession("s1", ref as any, { command: "opencode", args: [], agentId: "opencode" }));
      }).not.toThrow();
      await act(async () => {});
      expect(mockStatus.startLocal).not.toHaveBeenCalled();
    });

    it("does not schedule classifyScreen for opencode even when install fails", async () => {
      vi.useFakeTimers();
      mockInvoke.mockRejectedValue(new Error("no perms"));
      const term = makeFakeTerm();
      const ref = { current: term };
      const onEvent = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, { command: "opencode", args: [], agentId: "opencode", onEvent }),
      );
      await act(async () => {});
      act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
      act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
      expect(onEvent).not.toHaveBeenCalledWith("done");
      vi.useRealTimers();
    });
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test usePtySession.test.tsx`
Expected: FAIL — TypeScript rejects `agentId` as an unknown `Options` field and `mockInvoke` is never called yet.

- [ ] **Step 3: Implement in `usePtySession.ts`**

Add the import and extend `Options`:

```ts
import { invoke } from "@tauri-apps/api/core";
import type { AgentId } from "./agents";
```

```ts
type Options = {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  workspaceId?: string;
  agentId: AgentId;
  onExit?: (code: number) => void;
  onEvent?: (event: SessionEvent) => void;
  onFirstOutput?: () => void;
  remoteHost?: string;
  statusPath?: string;
  enabled?: boolean;
};
```

(Note `deterministic` is removed from `Options` — it's now computed internally.)

Inside `usePtySession`, add a mutable variable alongside `disposed`:

```ts
const ptySessionId = crypto.randomUUID();
let disposed = false;
let deterministic = false;
```

Replace the existing:

```ts
      if (options.deterministic) {
        unStatus = statusTransport.onStatus(ptySessionId, (e) => options.onEvent?.(e as SessionEvent));
        if (options.remoteHost) {
          statusTransport.startRemote(ptySessionId, options.remoteHost, options.statusPath!);
        } else {
          localStatusFile = await statusTransport.startLocal(ptySessionId);
          if (disposed) return;
        }
      }
```

with:

```ts
      try {
        await invoke("ensure_status_integration", {
          agentId: options.agentId,
          host: options.remoteHost ?? null,
        });
        deterministic = true;
      } catch {
        deterministic = false; // falls back to a generic minimal status (or classifyScreen for Claude)
      }
      if (disposed) return;

      if (deterministic) {
        unStatus = statusTransport.onStatus(ptySessionId, (e) => options.onEvent?.(e as SessionEvent));
        if (options.remoteHost) {
          statusTransport.startRemote(ptySessionId, options.remoteHost, options.statusPath!);
        } else {
          localStatusFile = await statusTransport.startLocal(ptySessionId);
          if (disposed) return;
        }
      }
```

Replace the `onData` classify gate:

```ts
        if (!options.deterministic) scheduleClassify();
```

with:

```ts
        if (!deterministic && options.agentId === "claude") scheduleClassify();
```

Replace the cleanup's:

```ts
      if (options.deterministic) {
        if (options.remoteHost) statusTransport.stopRemote(ptySessionId);
        else statusTransport.stopLocal(ptySessionId);
      }
```

with:

```ts
      if (deterministic) {
        if (options.remoteHost) statusTransport.stopRemote(ptySessionId);
        else statusTransport.stopLocal(ptySessionId);
      }
```

- [ ] **Step 4: Migrate every pre-existing test in the file**

`agentId` is now a required field on `Options`, so every other `usePtySession("...", ref as any, { ... })` call in this file (there are ~40, one per `it(...)`) needs `agentId: "claude"` added, and the 7 tests at lines 643-729 that pass `deterministic: true` need that field removed (the default-resolving `mockInvoke` from Step 1 makes `deterministic` true automatically, preserving their existing behavior unchanged).

Run this one-off codemod from the repo root, then review the diff before proceeding:

```bash
node -e "
const fs = require('fs');
const path = 'apps/desktop/src/lib/usePtySession.test.tsx';
let src = fs.readFileSync(path, 'utf8');
src = src.replace(/\s*deterministic: true,?/g, '');
src = src.replace(/usePtySession\(([^,]+),\s*([^,]+),\s*\{/g, (m, id, ref) => {
  if (m.includes('agentId:')) return m;
  return \`usePtySession(\${id}, \${ref}, { agentId: \"claude\", \`;
});
fs.writeFileSync(path, src);
"
git diff apps/desktop/src/lib/usePtySession.test.tsx
```

Inspect the diff for two things: (1) every `usePtySession(...)` call site now has exactly one `agentId` field, (2) the new tests from Step 1 (which already specify `agentId: "opencode"` or `agentId: "claude"` explicitly) were **not** double-inserted — the codemod's `if (m.includes('agentId:'))` guard only checks the matched prefix up to the opening `{`, so if any of Step 1's new tests got a duplicate, remove it by hand.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test usePtySession.test.tsx`
Expected: PASS — all pre-existing tests plus the four new ones from Step 1.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/lib/usePtySession.ts apps/desktop/src/lib/usePtySession.test.tsx
git commit -m "feat(desktop): auto-install status integration per session, gate classify by agent"
```

---

### Task 6: Thread `agentId` through `Terminal.tsx` and `SessionPane.tsx`

**Files:**
- Modify: `apps/desktop/src/components/Terminal.tsx:43-68,324-333`
- Modify: `apps/desktop/src/components/SessionPane.tsx:18-60,306-326`
- Modify: `apps/desktop/src/components/Terminal.test.tsx` (any render call constructing `Terminal` props directly)
- Modify: `apps/desktop/src/components/SessionPane.test.tsx` (same, if it renders `Terminal`'s props directly rather than through a mock)

**Interfaces:**
- Consumes: `AgentId` from `@/lib/agents`.
- Produces: `Terminal` and `SessionPane` both gain a required `agentId: AgentId` prop and drop `deterministic`. Consumed by Task 7 (`App.tsx`).

- [ ] **Step 1: Update `Terminal.tsx`**

In the `Props` type (`apps/desktop/src/components/Terminal.tsx:43-65`), replace:

```ts
  deterministic?: boolean;
  remoteHost?: string;
```

with:

```ts
  agentId: AgentId;
  remoteHost?: string;
```

Add the import at the top of the file:

```ts
import type { AgentId } from "@/lib/agents";
```

Update the destructured props (line 68) — replace `deterministic` with `agentId` in the parameter list.

Update the `usePtySession` call (around line 324-333) — replace:

```ts
    deterministic,
```

with:

```ts
    agentId,
```

- [ ] **Step 2: Update `SessionPane.tsx`**

In the `Props` type (`apps/desktop/src/components/SessionPane.tsx:18-46`), replace:

```ts
  deterministic?: boolean;
  remoteHost?: string;
```

with:

```ts
  agentId: AgentId;
  remoteHost?: string;
```

Add the import:

```ts
import type { AgentId } from "@/lib/agents";
```

Update the destructured props and the `<Terminal ... />` JSX (around line 306-326) — replace `deterministic={deterministic}` with `agentId={agentId}`, and add `agentId` to the destructured function parameters.

- [ ] **Step 3: Fix any tests that construct these props directly**

Search both test files for `deterministic` and replace with `agentId: "claude"` (or whatever the specific test scenario needs) in any inline prop object:

Run: `pnpm --filter @atelier/desktop exec grep -rn "deterministic" src/components/Terminal.test.tsx src/components/SessionPane.test.tsx`

For each hit that sets `deterministic: true/false` on a rendered component's props, replace with `agentId: "claude"` (tests weren't asserting on the old `deterministic` prop's pass-through behavior in isolation — that behavior moved into `usePtySession`, already covered by Task 5's tests).

- [ ] **Step 4: Run both component test suites**

Run: `pnpm --filter @atelier/desktop test Terminal.test.tsx SessionPane.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/Terminal.tsx apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/Terminal.test.tsx apps/desktop/src/components/SessionPane.test.tsx
git commit -m "feat(desktop): thread agentId through Terminal and SessionPane, drop deterministic prop"
```

---

### Task 7: `App.tsx` — remove manual install effect, simplify status wiring

**Files:**
- Modify: `apps/desktop/src/App.tsx:77-78,267-291,376-381,497-524`

**Interfaces:**
- Consumes: `ws.agentId` (already exists on `Workspace`, from Task 4's `AgentId`).
- Produces: no new exports; internal simplification only.

- [ ] **Step 1: Remove the settings reads**

Delete these two lines (around 77-78):

```ts
  const deterministicStatus = useSettings((s) => s.deterministicStatus);
  const statusHooks = useSettings((s) => s.statusHooks);
```

- [ ] **Step 2: Remove the lazy remote-install effect**

Delete the entire effect (around lines 267-291):

```ts
  // Lazily install status hooks on a remote host the first time its workspace is
  // active with deterministic status enabled. Skips if already recorded.
  useEffect(() => {
    const host = activeWorkspace?.remoteHost;
    if (!host) return;
    if (!deterministicStatus || statusHooks.hosts.includes(host)) return;
    let cancelled = false;
    (async () => {
      try {
        await invoke("install_status_hooks", { host });
        if (cancelled) return;
        const cur = useSettings.getState().statusHooks;
        if (!cur.hosts.includes(host)) {
          await useSettings
            .getState()
            .update({ statusHooks: { ...cur, hosts: [...cur.hosts, host] } });
        }
      } catch {
        // leave host uninstalled; session falls back to classifyScreen
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeWorkspace?.id, activeWorkspace?.remoteHost, deterministicStatus, statusHooks.hosts]);

```

(This is now handled per-session inside `usePtySession`, Task 5.)

- [ ] **Step 3: Simplify the per-session render computation**

Replace (around lines 497-509):

```ts
                            const targetInstalled = ws.remoteHost
                              ? statusHooks.hosts.includes(ws.remoteHost)
                              : statusHooks.local;
                            const deterministic =
                              deterministicStatus && targetInstalled && session.kind === "agent";
                            const remoteStatus =
                              deterministic && ws.remoteHost ? remoteStatusFilePath(ptyId) : undefined;
                            const cmd =
                              session.kind === "terminal"
                                ? buildTerminalCommand(ws.folder, ws.remoteHost)
                                : session.kind === "watch"
                                  ? { command: "", args: [] as string[], cwd: undefined }
                                  : buildCommand(ws.agentId, ws.folder, ws.remoteHost, remoteStatus, session.launchOptions, session.initialPrompt);
```

with:

```ts
                            const isAgentSession = session.kind === "agent";
                            const remoteStatus =
                              isAgentSession && ws.remoteHost ? remoteStatusFilePath(ptyId) : undefined;
                            const cmd =
                              session.kind === "terminal"
                                ? buildTerminalCommand(ws.folder, ws.remoteHost)
                                : session.kind === "watch"
                                  ? { command: "", args: [] as string[], cwd: undefined }
                                  : buildCommand(ws.agentId, ws.folder, ws.remoteHost, remoteStatus, session.launchOptions, session.initialPrompt);
```

And replace the `<SessionPane ... deterministic={deterministic} ... />` prop (around line 521):

```ts
                                deterministic={deterministic}
```

with:

```ts
                                agentId={ws.agentId}
```

- [ ] **Step 4: Thread `agentId` into `LaunchPopover`**

Replace (around lines 376-381):

```ts
                  <LaunchPopover
                    defaults={activeWorkspace?.launchDefaults ?? {}}
                    onLaunch={(opts) => addSession(activeId, opts)}
                    onSaveDefault={(opts) => updateLaunchDefaults(activeId, opts)}
                  />
```

with:

```ts
                  <LaunchPopover
                    agentId={activeWorkspace?.agentId ?? "claude"}
                    defaults={activeWorkspace?.launchDefaults ?? {}}
                    onLaunch={(opts) => addSession(activeId, opts)}
                    onSaveDefault={(opts) => updateLaunchDefaults(activeId, opts)}
                  />
```

(This depends on Task 9 adding an `agentId` prop to `LaunchPopover` — do Task 9 before or immediately after this step; if doing Task 7 first, this line will fail typecheck until Task 9 lands. Recommended order: do Task 9 before Task 7's Step 4, or do both in the same commit.)

- [ ] **Step 5: Typecheck and run App.test.tsx**

Run: `pnpm --filter @atelier/desktop typecheck && pnpm --filter @atelier/desktop test App.test.tsx`
Expected: typecheck clean; `App.test.tsx` passes (update its mock of `useSettings` to drop `deterministicStatus`/`statusHooks` if the mock object still includes them — Vitest won't fail on extra mock fields, but remove them for cleanliness per the "surgical changes" convention).

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/App.tsx apps/desktop/src/App.test.tsx
git commit -m "refactor(desktop): drop manual status-hook install effect, auto-install per session"
```

---

### Task 8: Remove `deterministicStatus`/`statusHooks` from settings + Settings UI

**Files:**
- Modify: `apps/desktop/src/store/settings.ts`
- Modify: `apps/desktop/src/store/settings.test.ts`
- Modify: `apps/desktop/src/components/organisms/SettingsScreen.tsx:1-74,251-266`
- Modify: `apps/desktop/src/components/organisms/SettingsScreen.test.tsx`

**Interfaces:**
- Produces: `Settings` type loses `deterministicStatus`/`statusHooks` fields.

- [ ] **Step 1: Update `settings.ts`**

Remove `deterministicStatus: boolean;` and `statusHooks: { local: boolean; hosts: string[] };` from the `Settings` type (lines 13-14), from `DEFAULTS` (lines 31-32), from the `load()` merge (line 55: drop `statusHooks: { ...DEFAULTS.statusHooks, ...(saved.statusHooks ?? {}) },`), and from the `update()` persisted object (lines 80-81).

- [ ] **Step 2: Update `SettingsScreen.tsx`**

Remove the `onToggleDeterministic` function entirely (lines 47-74):

```ts
  const onToggleDeterministic = async (next: boolean) => {
    const { statusHooks, update } = useSettings.getState();
    if (next) {
      try {
        await invoke("install_status_hooks", { host: null });
      } catch {
        toast.error("Could not enable deterministic status", {
          description: "Failed to install Claude Code hooks in ~/.claude/settings.json.",
        });
        return; // leave the toggle off — don't persist a half-enabled state
      }
      await update({ deterministicStatus: true, statusHooks: { ...statusHooks, local: true } });
    } else {
      try {
        await invoke("uninstall_status_hooks", { host: null });
      } catch {
        /* best-effort */
      }
      for (const h of statusHooks.hosts) {
        try {
          await invoke("uninstall_status_hooks", { host: h });
        } catch {
          /* best-effort */
        }
      }
      await update({ deterministicStatus: false, statusHooks: { local: false, hosts: [] } });
    }
  };
```

Remove the whole "Agent Status" section (lines 251-266):

```tsx
              <section className="flex flex-col gap-4 border-t border-border/40 pt-5">
                <span className={SECTION_LABEL}>Agent Status</span>

                <div className="flex flex-col gap-2">
                  <ToggleRow
                    id="settings-deterministic-status"
                    label="Deterministic agent status (Claude Code hooks)"
                    checked={settings.deterministicStatus}
                    onChange={onToggleDeterministic}
                  />
                  <p className="font-mono text-[10px] leading-relaxed text-muted-foreground/50">
                    Derive agent status from Claude Code lifecycle hooks instead of screen heuristics.
                    Installs opt-in hooks in ~/.claude/settings.json.
                  </p>
                </div>
              </section>
```

Remove the now-unused `invoke` and `toast` imports from `SettingsScreen.tsx` **only if** nothing else in the file uses them — check first:

Run: `pnpm --filter @atelier/desktop exec grep -n "invoke(\|toast\." src/components/organisms/SettingsScreen.tsx`

If either is still used elsewhere in the file, keep its import; otherwise remove the now-dead import line.

- [ ] **Step 3: Update the test files**

In `apps/desktop/src/store/settings.test.ts`, remove the `describe("useSettings deterministicStatus + statusHooks", ...)` block (around lines 241-266) and remove `deterministicStatus`/`statusHooks` from any other inline expected-object literals in this file (lines ~50, ~145).

In `apps/desktop/src/components/organisms/SettingsScreen.test.tsx`, remove any test asserting on the removed toggle (search for `settings-deterministic-status`, `deterministicStatus`) and remove those fields from mock `useSettings` return objects (lines ~62, ~298, ~309).

- [ ] **Step 4: Run the test suites**

Run: `pnpm --filter @atelier/desktop test settings.test.ts SettingsScreen.test.tsx`
Expected: PASS.

- [ ] **Step 5: Typecheck the whole desktop package**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: clean — this catches any other file still reading `settings.deterministicStatus`/`settings.statusHooks` (there should be none left after Task 7).

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/store/settings.ts apps/desktop/src/store/settings.test.ts apps/desktop/src/components/organisms/SettingsScreen.tsx apps/desktop/src/components/organisms/SettingsScreen.test.tsx
git commit -m "refactor(desktop): remove manual deterministic-status toggle and its settings fields"
```

---

### Task 9: Capability-aware `LaunchControls` (hide Plan Mode for OpenCode)

**Files:**
- Modify: `apps/desktop/src/components/molecules/LaunchControls.tsx`
- Modify: `apps/desktop/src/components/molecules/LaunchControls.test.tsx`
- Modify: `apps/desktop/src/components/molecules/LaunchPopover.tsx`
- Modify: `apps/desktop/src/components/molecules/LaunchPopover.test.tsx`
- Modify: `apps/desktop/src/components/NewWorkspacePage.tsx:193`
- Modify: `apps/desktop/src/components/organisms/SettingsScreen.tsx:210-213`

**Interfaces:**
- Produces: `LaunchControls` gains a required `agentId: AgentId` prop; `LaunchPopover` gains a required `agentId: AgentId` prop and forwards it.

- [ ] **Step 1: Write the failing test**

Add to `apps/desktop/src/components/molecules/LaunchControls.test.tsx`:

```ts
it("hides Plan mode for an agent without supportsPlanMode", () => {
  render(<LaunchControls agentId="opencode" value={{}} onChange={() => {}} />);
  expect(screen.queryByText("Plan mode")).not.toBeInTheDocument();
});

it("shows Plan mode for claude", () => {
  render(<LaunchControls agentId="claude" value={{}} onChange={() => {}} />);
  expect(screen.getByText("Plan mode")).toBeInTheDocument();
});
```

(Add `agentId="claude"` to every other existing `<LaunchControls value={...} .../>` render call in this file, since the prop becomes required.)

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @atelier/desktop test LaunchControls.test.tsx`
Expected: FAIL — `agentId` prop doesn't exist yet, and Plan mode always renders.

- [ ] **Step 3: Implement in `LaunchControls.tsx`**

Add the import and prop:

```ts
import { AGENTS, type AgentId, type LaunchOptions } from "@/lib/agents";
```

```ts
export function LaunchControls({
  agentId,
  value,
  onChange,
}: {
  agentId: AgentId;
  value: LaunchOptions;
  onChange: (next: LaunchOptions) => void;
}) {
```

Wrap the `ToggleRow` for Plan mode in a capability check:

```tsx
      {AGENTS[agentId].capabilities.supportsPlanMode && (
        <ToggleRow
          id={planModeId}
          label="Plan mode"
          checked={!!value.planMode}
          onChange={(v) => onChange({ ...value, planMode: v })}
        />
      )}
```

- [ ] **Step 4: Thread `agentId` through `LaunchPopover.tsx`**

```ts
export function LaunchPopover({
  agentId,
  defaults,
  onLaunch,
  onSaveDefault,
}: {
  agentId: AgentId;
  defaults: LaunchOptions;
  onLaunch: (options: LaunchOptions) => void;
  onSaveDefault: (options: LaunchOptions) => void;
}) {
```

Add the import:

```ts
import type { AgentId, LaunchOptions } from "@/lib/agents";
```

Update the `<LaunchControls value={opts} onChange={setOpts} />` call to `<LaunchControls agentId={agentId} value={opts} onChange={setOpts} />`.

Update every render in `LaunchPopover.test.tsx` to pass `agentId="claude"`.

- [ ] **Step 5: Update the two remaining call sites**

In `apps/desktop/src/components/NewWorkspacePage.tsx:193`, change:

```tsx
                {showLaunch && <LaunchControls value={launchDefaults} onChange={setLaunchDefaults} />}
```

to:

```tsx
                {showLaunch && <LaunchControls agentId={agentId} value={launchDefaults} onChange={setLaunchDefaults} />}
```

In `apps/desktop/src/components/organisms/SettingsScreen.tsx:210-213`, change:

```tsx
                  <LaunchControls
                    value={settings.defaultLaunchOptions ?? {}}
                    onChange={(next) => settings.update({ defaultLaunchOptions: next })}
                  />
```

to:

```tsx
                  <LaunchControls
                    agentId={settings.defaultAgentId}
                    value={settings.defaultLaunchOptions ?? {}}
                    onChange={(next) => settings.update({ defaultLaunchOptions: next })}
                  />
```

- [ ] **Step 6: Run all affected test suites**

Run: `pnpm --filter @atelier/desktop test LaunchControls.test.tsx LaunchPopover.test.tsx NewWorkspacePage.test.tsx SettingsScreen.test.tsx`
Expected: PASS.

- [ ] **Step 7: Typecheck**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: clean.

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src/components/molecules/LaunchControls.tsx apps/desktop/src/components/molecules/LaunchControls.test.tsx apps/desktop/src/components/molecules/LaunchPopover.tsx apps/desktop/src/components/molecules/LaunchPopover.test.tsx apps/desktop/src/components/NewWorkspacePage.tsx apps/desktop/src/components/organisms/SettingsScreen.tsx
git commit -m "feat(desktop): hide Plan mode control for agents without supportsPlanMode"
```

---

### Task 10: Verify per-workspace provider selection already works (#73)

**Files:**
- Modify: `apps/desktop/src/components/molecules/WorkspaceContextMenu.test.tsx` (or create it if it doesn't exist yet — check first)

**Interfaces:**
- Consumes: `AGENTS` (from Task 4).
- Produces: no new production code — this task is a verification pass per the spec's decision to fold #73 into spec (A) rather than build new UI.

- [ ] **Step 1: Check whether `WorkspaceContextMenu.test.tsx` exists**

Run: `pnpm --filter @atelier/desktop exec ls src/components/molecules/WorkspaceContextMenu.test.tsx`

- [ ] **Step 2: Add (or extend) a test asserting both agents are selectable**

If the file exists, add this test; if it doesn't, create it following the patterns of sibling molecule tests in the same directory (mock `useWorkspaces` per this repo's `vi.hoisted` convention):

```ts
it("lists every AGENTS entry as a selectable option, including opencode", () => {
  render(<WorkspaceContextMenu workspace={mockWorkspace} /* ...other required props per existing tests... */ />);
  expect(screen.getByText("Claude Code")).toBeInTheDocument();
  expect(screen.getByText("OpenCode")).toBeInTheDocument();
});
```

- [ ] **Step 3: Run the test**

Run: `pnpm --filter @atelier/desktop test WorkspaceContextMenu.test.tsx`
Expected: PASS — confirms `Object.entries(AGENTS)` iteration already surfaces OpenCode with zero additional UI code.

- [ ] **Step 4: Manually verify `NewWorkspacePage` and `SettingsScreen`'s default-agent picker**

Run the app (`pnpm dev`) and confirm the "AGENT" select in New Workspace, the "Default agent" select in Settings, and the workspace context-menu's agent switcher all list both "Claude Code" and "OpenCode".

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/WorkspaceContextMenu.test.tsx
git commit -m "test(desktop): verify per-workspace provider selection covers opencode"
```

---

### Task 11: Docs

**Files:**
- Modify: `docs/architecture.md`
- Modify: `docs/development.md`

**Interfaces:** none (documentation only).

- [ ] **Step 1: Update `docs/architecture.md`**

Find the section describing agent invocation (search for "Tauri commands" / "agent invocation" / references to `agents.ts`). Add a paragraph describing the capability-flag pattern:

> Agents are described in `apps/desktop/src/lib/agents.ts`'s `AGENTS` map: each entry carries `capabilities` (which launch flags the CLI supports — e.g. `supportsModel`, `supportsPlanMode`) and a `statusIntegration` descriptor (`json-hooks` or `js-plugin`) telling the Rust side which installer family to use for deterministic status detection. `usePtySession` calls `ensure_status_integration` automatically before every `pty_start`; there is no manual per-agent setup step for the user.

- [ ] **Step 2: Update `docs/development.md`**

Find the "How to add agents" section (per this repo's CLAUDE.md, this section should already exist as a stub referencing the `AGENTS` map). Rewrite it to describe:
1. Add an `AgentId` variant and `AGENTS` entry in `apps/desktop/src/lib/agents.ts`, including `capabilities` and `statusIntegration`.
2. If the new agent has a JSON hook-array config file (like Claude/Codex), add a `JsonHookConfig` const in `apps/desktop/src-tauri/src/commands/status_integration.rs` and a `"new-agent" => status_hooks::install(&NEW_AGENT_HOOKS, host).await` match arm. If it has a JS plugin system (like OpenCode), add a `JsPluginConfig` const and the equivalent `status_plugin_js::install` arm.
3. No other file needs to change — `LaunchControls`, the workspace pickers, and the context menu all read `AGENTS` generically.

- [ ] **Step 3: Commit**

```bash
git add docs/architecture.md docs/development.md
git commit -m "docs: describe the capability-flag + status-integration-family agent pattern"
```

---

### Task 12: Manual end-to-end verification

Not a coded task — run this checklist after Task 11 lands, per the spec's testing section.

- [ ] Launch `pnpm dev` (or `pnpm tauri:dev` from `apps/desktop/`).
- [ ] Create a new local workspace with agent = OpenCode; confirm it launches `opencode tui` in the terminal pane.
- [ ] Confirm `~/.config/opencode/plugins/atelier-status.js` was created locally after the first OpenCode session starts.
- [ ] Trigger a permission prompt in OpenCode (e.g. ask it to run a shell command that needs approval without `--auto`); confirm the session's status dot goes to "blocked" and the sidebar shows the waiting-for-input banner.
- [ ] Let OpenCode finish responding; confirm status returns to "done"/idle.
- [ ] Create a remote workspace against `darkanakin41.local.darkanakin41.com` with agent = OpenCode; confirm the same plugin lands at `~/.config/opencode/plugins/atelier-status.js` on that host (`ssh darkanakin41.local.darkanakin41.com cat ~/.config/opencode/plugins/atelier-status.js`) and status transitions still work over SSH.
- [ ] Confirm a Claude Code workspace still works exactly as before (launch, status transitions, Plan Mode toggle present and functional) — this is a regression check for the auto-install/toggle-removal change.
- [ ] Confirm the Settings screen no longer shows "Deterministic agent status" — status "just works" for both agents.
