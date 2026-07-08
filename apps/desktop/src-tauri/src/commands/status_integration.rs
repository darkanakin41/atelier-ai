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

/// Which status-integration family an agent id dispatches to. Keeps the
/// routing decision pure and testable, separate from the filesystem side
/// effects in `install`/`uninstall`.
#[derive(Debug, PartialEq, Eq)]
enum Family {
    ClaudeHooks,
    OpencodePlugin,
    Unknown,
}

fn family_for(agent_id: &str) -> Family {
    match agent_id {
        "claude" => Family::ClaudeHooks,
        "opencode" => Family::OpencodePlugin,
        _ => Family::Unknown,
    }
}

#[tauri::command]
pub async fn ensure_status_integration(agent_id: String, host: Option<String>) -> Result<(), AppError> {
    match family_for(&agent_id) {
        Family::ClaudeHooks => status_hooks::install(&CLAUDE_HOOKS, host).await,
        Family::OpencodePlugin => status_plugin_js::install(&OPENCODE_PLUGIN, host).await,
        Family::Unknown => Ok(()),
    }
}

#[tauri::command]
pub async fn remove_status_integration(agent_id: String, host: Option<String>) -> Result<(), AppError> {
    match family_for(&agent_id) {
        Family::ClaudeHooks => status_hooks::uninstall(&CLAUDE_HOOKS, host).await,
        Family::OpencodePlugin => status_plugin_js::uninstall(&OPENCODE_PLUGIN, host).await,
        Family::Unknown => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_routes_to_claude_hooks() {
        assert_eq!(family_for("claude"), Family::ClaudeHooks);
    }

    #[test]
    fn opencode_routes_to_opencode_plugin() {
        assert_eq!(family_for("opencode"), Family::OpencodePlugin);
    }

    #[test]
    fn unknown_agent_is_a_no_op() {
        assert_eq!(family_for("codex"), Family::Unknown);
        assert_eq!(family_for(""), Family::Unknown);
        assert_eq!(family_for("Claude"), Family::Unknown);
    }
}
