use crate::commands::status_hooks::{self, JsonHookConfig, ManagedEvent};
use crate::commands::status_plugin_js::{self, JsPluginConfig};
use crate::AppError;

const CLAUDE_HOOKS: JsonHookConfig = JsonHookConfig {
    path_components: &[".claude", "settings.json"],
    managed_events: &[
        ManagedEvent { source_event: "UserPromptSubmit", mapped: "started", matcher: None, captures_tool_data: false },
        ManagedEvent { source_event: "Stop", mapped: "done", matcher: None, captures_tool_data: false },
        ManagedEvent { source_event: "Notification", mapped: "blocked", matcher: Some("permission_prompt"), captures_tool_data: false },
        // Fires for every tool call (not just ones needing permission), so it's
        // mapped to its own "tool" event rather than "blocked" — the frontend
        // correlates it with a later "blocked" Notification to know which tool
        // triggered the prompt (see usePtySession.ts).
        ManagedEvent { source_event: "PreToolUse", mapped: "tool", matcher: None, captures_tool_data: true },
        // Fires when a dispatched Task-tool subagent finishes, giving the
        // status log a count of outstanding subagent activity that
        // "tool"/"done" alone can't express — the root session's own Stop
        // can fire while a subagent it dispatched is still running. Paired
        // with the "subagent_start" line the PreToolUse relay writes for a
        // Task dispatch (see status_hook_relay.rs), but it's a count, not a
        // correlated start/stop pair — neither line carries a subagent id.
        //
        // Unlike "subagent_start", this hook has no captures_tool_data
        // relay dependency, so it installs on remote hosts too (see
        // status_hooks.rs's skip_tool_relay) — "subagent_start" does not,
        // since the relay it needs is skipped there. A remote session can
        // therefore emit a "subagent_done" with no matching "subagent_start";
        // any consumer counting outstanding subagents must clamp at zero
        // rather than assume a "done" is always preceded by a "start".
        ManagedEvent { source_event: "SubagentStop", mapped: "subagent_done", matcher: None, captures_tool_data: false },
    ],
};

const OPENCODE_PLUGIN: JsPluginConfig = JsPluginConfig {
    plugin_dir_components: &[".config", "opencode", "plugins"],
    done_event: "session.idle",
    blocked_event: "permission.asked",
};

// Codex's hook config is the same JSON hook-array shape Claude uses, just a
// different file and event names — see docs/superpowers/specs/2026-07-08
// -provider-abstraction-opencode-design.md §2. Proves the family is pure data:
// adding this agent required no new Rust logic, only a new JsonHookConfig.
const CODEX_HOOKS: JsonHookConfig = JsonHookConfig {
    path_components: &[".codex", "hooks.json"],
    managed_events: &[
        ManagedEvent { source_event: "Stop", mapped: "done", matcher: None, captures_tool_data: false },
        ManagedEvent { source_event: "PermissionRequest", mapped: "blocked", matcher: None, captures_tool_data: false },
    ],
};

/// Which status-integration family an agent id dispatches to, carrying the
/// per-agent config as data. Keeps the routing decision pure and testable,
/// separate from the filesystem side effects in `install`/`uninstall`.
#[derive(Debug, PartialEq, Eq)]
enum Family {
    JsonHooks(&'static JsonHookConfig),
    JsPlugin(&'static JsPluginConfig),
    Unknown,
}

fn family_for(agent_id: &str) -> Family {
    match agent_id {
        "claude" => Family::JsonHooks(&CLAUDE_HOOKS),
        "codex" => Family::JsonHooks(&CODEX_HOOKS),
        "opencode" => Family::JsPlugin(&OPENCODE_PLUGIN),
        _ => Family::Unknown,
    }
}

#[tauri::command]
pub async fn ensure_status_integration(agent_id: String, host: Option<String>) -> Result<(), AppError> {
    match family_for(&agent_id) {
        Family::JsonHooks(cfg) => status_hooks::install(cfg, host).await,
        Family::JsPlugin(cfg) => status_plugin_js::install(cfg, host).await,
        Family::Unknown => Ok(()),
    }
}

#[tauri::command]
pub async fn remove_status_integration(agent_id: String, host: Option<String>) -> Result<(), AppError> {
    match family_for(&agent_id) {
        Family::JsonHooks(cfg) => status_hooks::uninstall(cfg, host).await,
        Family::JsPlugin(cfg) => status_plugin_js::uninstall(cfg, host).await,
        Family::Unknown => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_routes_to_claude_hooks() {
        assert_eq!(family_for("claude"), Family::JsonHooks(&CLAUDE_HOOKS));
    }

    #[test]
    fn opencode_routes_to_opencode_plugin() {
        assert_eq!(family_for("opencode"), Family::JsPlugin(&OPENCODE_PLUGIN));
    }

    #[test]
    fn codex_routes_to_its_own_json_hooks_config() {
        let family = family_for("codex");
        assert_eq!(family, Family::JsonHooks(&CODEX_HOOKS));
        assert_ne!(family, Family::JsonHooks(&CLAUDE_HOOKS));
    }

    #[test]
    fn unknown_agent_is_a_no_op() {
        assert_eq!(family_for("some-future-agent"), Family::Unknown);
        assert_eq!(family_for(""), Family::Unknown);
        assert_eq!(family_for("Claude"), Family::Unknown);
    }

    #[test]
    fn claude_hooks_manage_subagent_stop() {
        let event = CLAUDE_HOOKS
            .managed_events
            .iter()
            .find(|e| e.source_event == "SubagentStop")
            .expect("SubagentStop must be a managed event");
        assert_eq!(event.mapped, "subagent_done");
        assert!(!event.captures_tool_data);
    }

    #[test]
    fn codex_hooks_do_not_manage_subagent_stop() {
        assert!(CODEX_HOOKS.managed_events.iter().all(|e| e.source_event != "SubagentStop"));
    }
}
