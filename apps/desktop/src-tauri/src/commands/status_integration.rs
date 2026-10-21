use crate::commands::status_hooks::{self, JsonHookConfig, ManagedEvent};
use crate::commands::status_plugin_js::{self, JsPluginConfig};
use crate::AppError;

const CLAUDE_HOOKS: JsonHookConfig = JsonHookConfig {
    path_components: &[".claude", "settings.json"],
    managed_events: &[
        ManagedEvent { source_event: "UserPromptSubmit", mapped: "started", matcher: None, captures_tool_data: false },
        ManagedEvent { source_event: "Stop", mapped: "done", matcher: None, captures_tool_data: false },
        ManagedEvent { source_event: "Notification", mapped: "blocked", matcher: Some("permission_prompt"), captures_tool_data: false },
        // Fires for every tool call; the relay it runs writes a line only for
        // the background-activity/schedule dispatches (subagent_start,
        // workflow_start, monitor_start, watch_start, scheduled_on — see
        // status_hook_relay.rs's build_status_lines). `mapped` is
        // informational for a captures_tool_data event: the relay, not a
        // static blob, decides what gets written.
        ManagedEvent { source_event: "PreToolUse", mapped: "subagent_start", matcher: None, captures_tool_data: true },
        // Fires when a dispatched Task-tool subagent finishes, giving the
        // status log a count of outstanding subagent activity that
        // "done" alone can't express — the root session's own Stop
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
        // Completion counterpart to "workflow_start" (the PreToolUse relay's
        // extra line for a Workflow dispatch), to Artifact's "watch_start",
        // AND to ScheduleWakeup's "scheduled_on" — a Workflow run finishing,
        // an artifact "unwatch" call, and a ScheduleWakeup "stop: true" call
        // are all handled by this one hook (see status_hook_relay.rs's
        // build_post_tool_status_lines). Unlike Task/subagent, Claude Code
        // has no dedicated Stop-shaped hook for a Workflow tool call
        // finishing; and unlike Monitor's fire-and-forget watch, an artifact
        // "unwatch" (or a ScheduleWakeup disarm) really is a normal tool
        // call that returns — but resolving it here (not at PreToolUse,
        // where "watch_start"/"scheduled_on" live) matters: PreToolUse
        // fires before the permission decision, so a denied/interrupted
        // "unwatch"/disarm must not reach this signal and clear a
        // still-live watch's or still-armed schedule's badge early — see
        // build_status_lines's doc comment for the fuller reasoning.
        // PostToolUse (which fires for every tool's completion) is the only
        // hook-observable point for any of these — `captures_tool_data:
        // true` routes it through the relay so build_post_tool_status_lines
        // can filter to these three specifically and ignore every other
        // tool's completion. `mapped` here is unused (same as PreToolUse's)
        // — the relay decides the emitted event string, not this static
        // config.
        //
        // Same remote-host gap as "subagent_start": skip_tool_relay drops
        // any captures_tool_data event on a remote install (the relay
        // re-invokes this binary's local path, which doesn't exist there),
        // so none of "workflow_done"/"watch_done"/"scheduled_off" ever fires
        // for a remote session — but unlike subagent_done, there is no
        // non-relay fallback event to reach for, so remote sessions get no
        // completion signal for any of these sources at all today. Tracked
        // as a known gap, not fixed here.
        // matcher: only these three tools' completions need this hook at
        // all — without it, Claude Code would fire (and this binary would
        // re-exec, parse, and discard) a relay subprocess after every
        // single tool call. Claude Code's own hook matcher is a regex
        // applied to the tool name, so "Workflow|Artifact|ScheduleWakeup" is
        // an alternation, not a literal string — matches any of the three
        // exactly.
        ManagedEvent {
            source_event: "PostToolUse",
            mapped: "workflow_done",
            matcher: Some("Workflow|Artifact|ScheduleWakeup"),
            captures_tool_data: true,
        },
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
pub async fn ensure_status_integration(
    agent_id: String,
    host: Option<String>,
    config_dir: Option<String>,
) -> Result<(), AppError> {
    match family_for(&agent_id) {
        Family::JsonHooks(cfg) => status_hooks::install(cfg, host, config_dir).await,
        Family::JsPlugin(cfg) => status_plugin_js::install(cfg, host).await,
        Family::Unknown => Ok(()),
    }
}

#[tauri::command]
pub async fn remove_status_integration(
    agent_id: String,
    host: Option<String>,
    config_dir: Option<String>,
) -> Result<(), AppError> {
    match family_for(&agent_id) {
        Family::JsonHooks(cfg) => status_hooks::uninstall(cfg, host, config_dir).await,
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

    #[test]
    fn claude_hooks_manage_post_tool_use_via_the_relay() {
        let event = CLAUDE_HOOKS
            .managed_events
            .iter()
            .find(|e| e.source_event == "PostToolUse")
            .expect("PostToolUse must be a managed event");
        assert!(event.captures_tool_data);
        // The matcher is the actual fix that keeps this hook from firing (and
        // spawning a relay subprocess) after every single tool call — not
        // just Workflow's/Artifact's completion. Losing it regresses silently.
        assert_eq!(event.matcher, Some("Workflow|Artifact|ScheduleWakeup"));
    }

    #[test]
    fn codex_hooks_do_not_manage_post_tool_use() {
        assert!(CODEX_HOOKS.managed_events.iter().all(|e| e.source_event != "PostToolUse"));
    }
}
