use serde::Deserialize;
use std::io::{Read, Write};

/// Shape of Claude Code's PreToolUse hook payload (piped on stdin). Only the
/// fields we act on are declared — serde ignores the rest.
#[derive(Deserialize)]
struct ToolHookPayload {
    tool_name: Option<String>,
    tool_input: Option<serde_json::Value>,
}

const MAX_TARGET_LEN: usize = 80;

fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(max).collect::<String>())
    }
}

/// A short, human-readable rendering of a tool call's input for the status
/// file — the target file path for file-touching tools (Edit/Write/Read/...),
/// a truncated command/query for shell/web tools, and a truncated JSON glimpse
/// as a last resort so an unrecognized tool still shows *something*.
///
/// `Task` gets its own arm rather than falling into the JSON-glimpse
/// catch-all: a subagent's `tool_input` carries a free-form `prompt` field
/// that routinely contains pasted context, and the catch-all would serialize
/// the whole object (description *and* prompt) into the on-disk status log —
/// twice, since a Task dispatch writes both a "tool" and a "subagent_start"
/// line. `description` alone is both the safer and the more useful target.
pub fn render_tool_target(tool_name: &str, tool_input: &serde_json::Value) -> Option<String> {
    let path = tool_input
        .get("file_path")
        .or_else(|| tool_input.get("path"))
        .or_else(|| tool_input.get("notebook_path"))
        .and_then(|v| v.as_str());
    if let Some(p) = path {
        return Some(truncate(p, MAX_TARGET_LEN));
    }
    match tool_name {
        "Bash" => tool_input.get("command").and_then(|v| v.as_str()).map(|c| truncate(c, MAX_TARGET_LEN)),
        "WebFetch" | "WebSearch" | "Artifact" => tool_input
            .get("url")
            .or_else(|| tool_input.get("query"))
            .and_then(|v| v.as_str())
            .map(|s| truncate(s, MAX_TARGET_LEN)),
        "Task" | "Monitor" => {
            tool_input.get("description").and_then(|v| v.as_str()).map(|d| truncate(d, MAX_TARGET_LEN))
        }
        // ScheduleWakeup's `reason` is a required "one short sentence" field
        // per the tool's own description — short and curated like Task's
        // `description`, not a free-form field to avoid leaking. Absent on a
        // `stop: true` call (the tool's own docs say to omit every other
        // field then), which is fine: that call's target isn't used anyway
        // (see build_post_tool_status_lines).
        "ScheduleWakeup" => tool_input.get("reason").and_then(|v| v.as_str()).map(|r| truncate(r, MAX_TARGET_LEN)),
        // Workflow's tool_input schema isn't documented/verified against a
        // live payload — unlike Task, there's no known free-form field (like
        // Task's `prompt`) it needs to specifically avoid leaking, so the
        // generic JSON-glimpse fallback below is used rather than guessing a
        // field name that might not exist.
        _ => {
            let s = tool_input.to_string();
            (!s.is_empty() && s != "{}" && s != "null").then(|| truncate(&s, MAX_TARGET_LEN))
        }
    }
}

fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// One status-file line: `{"ts":...,"event":...,"tool_name":...[,"tool_target":...]}`.
fn status_line(ts: u128, event: &str, tool_name: &str, target: &Option<String>) -> String {
    let mut line = serde_json::json!({ "ts": ts, "event": event, "tool_name": tool_name });
    if let Some(t) = target {
        line["tool_target"] = serde_json::json!(t);
    }
    line.to_string()
}

/// Parse a PreToolUse hook's stdin JSON and build the status-file line(s) to
/// append. Returns an empty Vec when there's nothing worth recording (bad
/// JSON, or no tool_name).
///
/// A `Task` dispatch (a subagent) gets a second "subagent_start" line
/// alongside the usual "tool" line — a count of outstanding subagents for
/// the "subagent_done" line SubagentStop writes (see status_integration.rs),
/// not a correlated start/stop pair (neither line carries an id) — without
/// disturbing the existing "tool" event's shape, which the frontend
/// correlates with permission prompts. A `Workflow` dispatch similarly gets a
/// second "workflow_start" line — its completion is picked up by
/// `build_post_tool_status_lines` below (PostToolUse), since unlike Task
/// there's no dedicated Stop-shaped hook event for it. Unlike Task, the
/// "workflow_start" line carries no target: Workflow's `tool_input` schema
/// isn't verified against a live payload (see `render_tool_target`), so
/// there's no known-safe field to extract the way Task's `description` is —
/// writing the unverified JSON-glimpse fallback twice (once here, once
/// already on the "tool" line above) would double the exposure of whatever
/// that schema turns out to contain for no benefit, since the "tool" line
/// already carries it once.
///
/// A `Monitor` dispatch gets a second "monitor_start" line the same way —
/// but with NO completion counterpart anywhere in this file, deliberately.
/// Monitor arms a background watch and its own tool call returns
/// immediately ("you keep working," per its own description) rather than
/// blocking until the watch ends, so PostToolUse for a Monitor call fires
/// at arm time, not at the watch's actual end — using it the way
/// `build_post_tool_status_lines` uses Workflow's PostToolUse would clear
/// the badge the instant it lit up. A watch ending (the script exits, or is
/// stopped via TaskStop) is delivered to the agent as a `<task-notification>`
/// — not a Claude Code hook event of any kind — so there is no synchronous
/// signal this relay can observe for it at all. The `monitor`
/// backgroundActivity badge is instead cleared the same way a wedged
/// `pendingWorkflows`/`pendingSubagents` count is: by the pane's next turn
/// boundary or by the session exiting (see statusEventCorrelation.ts).
///
/// An `Artifact` call with `tool_input.action == "watch"` gets a second
/// "watch_start" line the same way — but its completion is picked up by
/// `build_post_tool_status_lines` below (PostToolUse), same as Workflow, NOT
/// resolved here at PreToolUse. That's deliberate, not the obvious choice:
/// `unwatch` is a distinct, explicit tool call on the very same tool (not a
/// fire-and-forget background process the way Monitor's watch is), so it
/// looks reliably PreToolUse-observable — but PreToolUse fires before the
/// permission decision, and unlike a merely-late `workflow_start`/
/// `monitor_start`, an early `watch_done` fires in the UNSAFE direction: a
/// denied or interrupted `unwatch` would still remove the URL from
/// `pendingWatchUrls` and could clear the badge while the subscription is genuinely still
/// live. Routing it through PostToolUse instead means a denied `unwatch`
/// never runs long enough to reach it at all — mirroring exactly why
/// Workflow's own completion is PostToolUse-sourced. `target` is carried on
/// "watch_start" (unlike Workflow's `&None`) since Artifact's `url` field is
/// verified-safe (see `render_tool_target`'s reused WebFetch arm), and
/// statusEventCorrelation.ts keys `pendingWatchUrls` on that URL (a Set, not
/// a plain count) so a repeat "watch" on an already-watched artifact, or an
/// "unwatch" of one that was never watched, can't desync a *different*
/// watch's presence — see that file for the fuller reasoning, including the
/// accepted gap that `publish`'s own auto-watch (see the Artifact tool's own
/// description) emits no "watch_start" at all.
///
/// A `ScheduleWakeup` call with `tool_input.stop != true` gets a second
/// "scheduled_on" line the same way — an armed loop, independent of
/// `backgroundActivity` (see statusEventCorrelation.ts's `scheduled` field).
/// It carries `target` (the `reason`), same as `monitor_start` and unlike
/// `workflow_start`'s `&None`: correlateStatusEvent doesn't consume it
/// either, but Monitor's precedent already established that a curated,
/// verified-safe target is worth keeping on-disk for a human reading the
/// raw status file even when nothing in the frontend reads it back.
/// `stop: true` (disarming) is handled at PostToolUse instead, exactly like
/// Artifact's "unwatch": a denied/interrupted disarm firing here, before the
/// permission decision, would clear a still-armed schedule — the unsafe
/// direction — while arming firing early here is only ever merely-late-if-
/// denied, the same safe direction workflow_start/monitor_start/watch_start
/// already accept.
fn build_status_lines(stdin: &str) -> Vec<String> {
    let Ok(payload) = serde_json::from_str::<ToolHookPayload>(stdin) else { return vec![] };
    let Some(tool_name) = payload.tool_name else { return vec![] };
    let target = payload.tool_input.as_ref().and_then(|v| render_tool_target(&tool_name, v));
    let ts = now_ms();

    let mut lines = vec![status_line(ts, "tool", &tool_name, &target)];
    if tool_name == "Task" {
        lines.push(status_line(ts, "subagent_start", &tool_name, &target));
    } else if tool_name == "Workflow" {
        lines.push(status_line(ts, "workflow_start", &tool_name, &None));
    } else if tool_name == "Monitor" {
        lines.push(status_line(ts, "monitor_start", &tool_name, &target));
    } else if tool_name == "Artifact" && artifact_action(&payload.tool_input) == Some("watch") {
        lines.push(status_line(ts, "watch_start", &tool_name, &target));
    } else if tool_name == "ScheduleWakeup" && !schedule_wakeup_is_stop(&payload.tool_input) {
        lines.push(status_line(ts, "scheduled_on", &tool_name, &target));
    }
    lines
}

fn artifact_action(tool_input: &Option<serde_json::Value>) -> Option<&str> {
    tool_input.as_ref().and_then(|v| v.get("action")).and_then(|v| v.as_str())
}

fn schedule_wakeup_is_stop(tool_input: &Option<serde_json::Value>) -> bool {
    tool_input.as_ref().and_then(|v| v.get("stop")).and_then(|v| v.as_bool()).unwrap_or(false)
}

/// Parse a PostToolUse hook's stdin JSON (same `tool_name`/`tool_input`
/// envelope as PreToolUse — Claude Code's own hook payload shape, see
/// ToolHookPayload) and build the status-file line(s) for a completed
/// `Workflow` run, a completed `Artifact` "unwatch" call, or a completed
/// `ScheduleWakeup` "stop: true" call. Every other tool's completion is
/// silently ignored — PostToolUse fires for every tool call, and only these
/// three completions are something backgroundActivity/`scheduled` needs to
/// know about (a permission-blocking tool's own completion is already
/// implied by the next "tool"/"blocked" pair; PostToolUse isn't otherwise
/// wired to anything). `action == "watch"` is deliberately NOT
/// handled here — arming is recorded at PreToolUse (see build_status_lines),
/// since a denied/interrupted "watch" merely lighting the badge late is the
/// safe direction (matches workflow_start/monitor_start), unlike a denied
/// "unwatch" clearing it early. A `ScheduleWakeup` call with `stop: true`
/// gets the same treatment as "unwatch" — resolved here, not at PreToolUse,
/// for the same denied-call-must-not-disarm reasoning.
fn build_post_tool_status_lines(stdin: &str) -> Vec<String> {
    let Ok(payload) = serde_json::from_str::<ToolHookPayload>(stdin) else { return vec![] };
    let Some(tool_name) = payload.tool_name else { return vec![] };
    if tool_name == "Workflow" {
        return vec![status_line(now_ms(), "workflow_done", &tool_name, &None)];
    }
    if tool_name == "Artifact" && artifact_action(&payload.tool_input) == Some("unwatch") {
        let target = payload.tool_input.as_ref().and_then(|v| render_tool_target(&tool_name, v));
        return vec![status_line(now_ms(), "watch_done", &tool_name, &target)];
    }
    if tool_name == "ScheduleWakeup" && schedule_wakeup_is_stop(&payload.tool_input) {
        return vec![status_line(now_ms(), "scheduled_off", &tool_name, &None)];
    }
    vec![]
}

/// Appends `lines` to $ATELIER_STATUS_FILE in one `write_all` call — shared
/// by both relay modes below. One call matters even for a single line: two
/// separate appends on an O_APPEND handle can interleave with another hook
/// process's append landing between them, splitting a "tool"/"subagent_start"
/// (or "tool"/"workflow_start") pair across a third process's line.
fn write_status_lines(lines: Vec<String>) {
    if lines.is_empty() {
        return;
    }
    // ATELIER_STATUS_FILE is trusted: Atelier itself sets it when launching the agent
    // process, so it is not attacker-controlled external input.
    let Ok(status_file) = std::env::var("ATELIER_STATUS_FILE") else {
        return;
    };
    let body: String = lines.into_iter().map(|l| format!("{l}\n")).collect();
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&status_file) {
        let _ = f.write_all(body.as_bytes());
    }
}

fn read_stdin() -> Option<String> {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).ok()?;
    Some(input)
}

fn run_status_hook_tool() -> i32 {
    if let Some(input) = read_stdin() {
        write_status_lines(build_status_lines(&input));
    }
    0
}

fn run_post_tool_status_hook() -> i32 {
    if let Some(input) = read_stdin() {
        write_status_lines(build_post_tool_status_lines(&input));
    }
    0
}

/// Entry point for a re-invocation of this same binary as a hook subprocess.
/// Claude Code's PreToolUse hook is installed (see status_hooks.rs) as
/// `<this exe> --status-hook-tool`, which reads the tool-call JSON piped on
/// stdin and appends a "tool" line to $ATELIER_STATUS_FILE; PostToolUse is
/// installed as `<this exe> --status-hook-post-tool`, which only ever writes
/// a "workflow_done" line (see build_post_tool_status_lines). Returns
/// Some(exit code) when argv matched one of these modes — the caller must
/// exit immediately rather than start the GUI — or None for a normal launch.
pub fn handle_cli_args() -> Option<i32> {
    match std::env::args().nth(1).as_deref() {
        Some("--status-hook-tool") => Some(run_status_hook_tool()),
        Some("--status-hook-post-tool") => Some(run_post_tool_status_hook()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn render_tool_target_prefers_file_path() {
        let input = json!({ "file_path": "/a/b/SessionPane.tsx", "content": "..." });
        assert_eq!(render_tool_target("Write", &input).unwrap(), "/a/b/SessionPane.tsx");
    }

    #[test]
    fn render_tool_target_falls_back_to_path_or_notebook_path() {
        assert_eq!(render_tool_target("Read", &json!({ "path": "/x/y.rs" })).unwrap(), "/x/y.rs");
        assert_eq!(
            render_tool_target("NotebookEdit", &json!({ "notebook_path": "/n.ipynb" })).unwrap(),
            "/n.ipynb"
        );
    }

    #[test]
    fn render_tool_target_bash_uses_command() {
        assert_eq!(render_tool_target("Bash", &json!({ "command": "ls -la" })).unwrap(), "ls -la");
    }

    #[test]
    fn render_tool_target_web_tools_use_url_or_query() {
        assert_eq!(
            render_tool_target("WebFetch", &json!({ "url": "https://example.com" })).unwrap(),
            "https://example.com"
        );
        assert_eq!(render_tool_target("WebSearch", &json!({ "query": "rust serde" })).unwrap(), "rust serde");
    }

    #[test]
    fn render_tool_target_truncates_long_values() {
        let long = "x".repeat(200);
        let out = render_tool_target("Bash", &json!({ "command": long })).unwrap();
        assert!(out.chars().count() <= MAX_TARGET_LEN + 1); // +1 for the trailing ellipsis char
        assert!(out.ends_with('…'));
    }

    #[test]
    fn render_tool_target_unknown_tool_falls_back_to_json_glimpse() {
        let out = render_tool_target("SomeFutureTool", &json!({ "foo": "bar" })).unwrap();
        assert!(out.contains("foo"));
    }

    #[test]
    fn render_tool_target_none_for_empty_input() {
        assert!(render_tool_target("SomeFutureTool", &json!({})).is_none());
    }

    #[test]
    fn render_tool_target_task_uses_description_not_the_full_prompt() {
        let input = json!({ "description": "refactor X", "prompt": "You are an agent... lots of context" });
        assert_eq!(render_tool_target("Task", &input).unwrap(), "refactor X");
    }

    #[test]
    fn render_tool_target_task_none_without_description() {
        assert!(render_tool_target("Task", &json!({ "prompt": "..." })).is_none());
    }

    #[test]
    fn render_tool_target_monitor_uses_description() {
        let input = json!({ "description": "watching CI run", "command": "gh pr checks --watch" });
        assert_eq!(render_tool_target("Monitor", &input).unwrap(), "watching CI run");
    }

    #[test]
    fn render_tool_target_artifact_uses_url() {
        let input = json!({ "action": "watch", "url": "https://claude.ai/artifact/abc" });
        assert_eq!(render_tool_target("Artifact", &input).unwrap(), "https://claude.ai/artifact/abc");
    }

    #[test]
    fn render_tool_target_schedule_wakeup_uses_reason() {
        let input = json!({ "delaySeconds": 300, "reason": "watching CI run", "noop": false });
        assert_eq!(render_tool_target("ScheduleWakeup", &input).unwrap(), "watching CI run");
    }

    #[test]
    fn render_tool_target_schedule_wakeup_none_without_reason() {
        assert!(render_tool_target("ScheduleWakeup", &json!({ "stop": true })).is_none());
    }

    #[test]
    fn build_status_lines_includes_tool_name_and_target() {
        let stdin = json!({ "tool_name": "Edit", "tool_input": { "file_path": "foo.rs" } }).to_string();
        let lines = build_status_lines(&stdin);
        assert_eq!(lines.len(), 1);
        let parsed: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(parsed["event"], "tool");
        assert_eq!(parsed["tool_name"], "Edit");
        assert_eq!(parsed["tool_target"], "foo.rs");
    }

    #[test]
    fn build_status_lines_omits_target_when_unavailable() {
        let stdin = json!({ "tool_name": "Glob", "tool_input": {} }).to_string();
        let lines = build_status_lines(&stdin);
        let parsed: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(parsed["tool_name"], "Glob");
        assert!(parsed.get("tool_target").is_none());
    }

    #[test]
    fn build_status_lines_empty_for_malformed_json() {
        assert!(build_status_lines("not json").is_empty());
    }

    #[test]
    fn build_status_lines_empty_without_tool_name() {
        let stdin = json!({ "tool_input": {} }).to_string();
        assert!(build_status_lines(&stdin).is_empty());
    }

    #[test]
    fn build_status_lines_task_dispatch_adds_subagent_start() {
        let stdin = json!({ "tool_name": "Task", "tool_input": { "description": "refactor X" } }).to_string();
        let lines = build_status_lines(&stdin);
        assert_eq!(lines.len(), 2);

        let tool: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(tool["event"], "tool");
        assert_eq!(tool["tool_name"], "Task");
        assert_eq!(tool["tool_target"], "refactor X");

        let subagent: serde_json::Value = serde_json::from_str(&lines[1]).unwrap();
        assert_eq!(subagent["event"], "subagent_start");
        assert_eq!(subagent["tool_name"], "Task");
        assert_eq!(subagent["tool_target"], "refactor X");
    }

    #[test]
    fn build_status_lines_task_dispatch_without_target_omits_tool_target() {
        let stdin = json!({ "tool_name": "Task", "tool_input": {} }).to_string();
        let lines = build_status_lines(&stdin);
        assert_eq!(lines.len(), 2);

        let tool: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert!(tool.get("tool_target").is_none());

        let subagent: serde_json::Value = serde_json::from_str(&lines[1]).unwrap();
        assert!(subagent.get("tool_target").is_none());
    }

    #[test]
    fn build_status_lines_non_task_dispatch_has_no_subagent_start() {
        let stdin = json!({ "tool_name": "Bash", "tool_input": { "command": "ls" } }).to_string();
        let lines = build_status_lines(&stdin);
        assert_eq!(lines.len(), 1);
    }

    #[test]
    fn build_status_lines_workflow_dispatch_adds_workflow_start() {
        let stdin = json!({ "tool_name": "Workflow", "tool_input": { "goal": "ship the feature" } }).to_string();
        let lines = build_status_lines(&stdin);
        assert_eq!(lines.len(), 2);

        let tool: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(tool["event"], "tool");
        assert_eq!(tool["tool_name"], "Workflow");

        let workflow: serde_json::Value = serde_json::from_str(&lines[1]).unwrap();
        assert_eq!(workflow["event"], "workflow_start");
        assert_eq!(workflow["tool_name"], "Workflow");
        // Unlike the "tool" line above, "workflow_start" carries no target —
        // Workflow's tool_input schema isn't verified, so nothing from it
        // should be written to disk a second time.
        assert!(workflow.get("tool_target").is_none());
    }

    #[test]
    fn build_status_lines_monitor_dispatch_adds_monitor_start() {
        let stdin = json!({ "tool_name": "Monitor", "tool_input": { "description": "watching CI run" } }).to_string();
        let lines = build_status_lines(&stdin);
        assert_eq!(lines.len(), 2);

        let tool: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(tool["event"], "tool");
        assert_eq!(tool["tool_name"], "Monitor");
        assert_eq!(tool["tool_target"], "watching CI run");

        let monitor: serde_json::Value = serde_json::from_str(&lines[1]).unwrap();
        assert_eq!(monitor["event"], "monitor_start");
        assert_eq!(monitor["tool_name"], "Monitor");
        assert_eq!(monitor["tool_target"], "watching CI run");
    }

    #[test]
    fn build_status_lines_artifact_watch_adds_watch_start() {
        let stdin = json!({
            "tool_name": "Artifact",
            "tool_input": { "action": "watch", "url": "https://claude.ai/artifact/abc" }
        })
        .to_string();
        let lines = build_status_lines(&stdin);
        assert_eq!(lines.len(), 2);

        let tool: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(tool["event"], "tool");
        assert_eq!(tool["tool_name"], "Artifact");
        assert_eq!(tool["tool_target"], "https://claude.ai/artifact/abc");

        let watch: serde_json::Value = serde_json::from_str(&lines[1]).unwrap();
        assert_eq!(watch["event"], "watch_start");
        assert_eq!(watch["tool_target"], "https://claude.ai/artifact/abc");
    }

    #[test]
    fn build_status_lines_artifact_unwatch_has_no_second_line_at_pre_tool_use() {
        // watch_done is sourced from PostToolUse instead — see
        // build_post_tool_status_lines and build_status_lines's doc comment
        // on why (a denied "unwatch" must not clear the badge early).
        let stdin = json!({
            "tool_name": "Artifact",
            "tool_input": { "action": "unwatch", "url": "https://claude.ai/artifact/abc" }
        })
        .to_string();
        assert_eq!(build_status_lines(&stdin).len(), 1);
    }

    #[test]
    fn build_status_lines_artifact_other_actions_have_no_second_line() {
        for action in ["publish", "list", "read", "status", "unwatch"] {
            let stdin = json!({ "tool_name": "Artifact", "tool_input": { "action": action } }).to_string();
            assert_eq!(build_status_lines(&stdin).len(), 1, "action {action} should not emit a watch_start line");
        }
    }

    #[test]
    fn build_status_lines_artifact_without_action_has_no_second_line() {
        // The tool's own `action` param is optional (defaults to publish) —
        // an absent field must not be misread as "watch"/"unwatch".
        let stdin = json!({ "tool_name": "Artifact", "tool_input": {} }).to_string();
        assert_eq!(build_status_lines(&stdin).len(), 1);
    }

    #[test]
    fn build_status_lines_schedule_wakeup_arms_adds_scheduled_on() {
        let stdin = json!({
            "tool_name": "ScheduleWakeup",
            "tool_input": { "delaySeconds": 300, "reason": "watching CI run" }
        })
        .to_string();
        let lines = build_status_lines(&stdin);
        assert_eq!(lines.len(), 2);

        let tool: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(tool["event"], "tool");
        assert_eq!(tool["tool_target"], "watching CI run");

        let scheduled: serde_json::Value = serde_json::from_str(&lines[1]).unwrap();
        assert_eq!(scheduled["event"], "scheduled_on");
        assert_eq!(scheduled["tool_target"], "watching CI run");
    }

    #[test]
    fn build_status_lines_schedule_wakeup_stop_has_no_second_line_at_pre_tool_use() {
        // scheduled_off is sourced from PostToolUse instead — same
        // denied-call-must-not-disarm reasoning as Artifact's "unwatch".
        let stdin = json!({ "tool_name": "ScheduleWakeup", "tool_input": { "stop": true } }).to_string();
        assert_eq!(build_status_lines(&stdin).len(), 1);
    }

    #[test]
    fn build_post_tool_status_lines_ignores_monitor_completion_too() {
        // Deliberate: see build_status_lines's doc comment on why Monitor has
        // no PostToolUse-driven completion signal at all.
        let stdin = json!({ "tool_name": "Monitor", "tool_input": {} }).to_string();
        assert!(build_post_tool_status_lines(&stdin).is_empty());
    }

    #[test]
    fn build_post_tool_status_lines_workflow_completion_adds_workflow_done() {
        let stdin = json!({ "tool_name": "Workflow", "tool_input": {} }).to_string();
        let lines = build_post_tool_status_lines(&stdin);
        assert_eq!(lines.len(), 1);

        let parsed: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(parsed["event"], "workflow_done");
        assert_eq!(parsed["tool_name"], "Workflow");
        assert!(parsed.get("tool_target").is_none());
    }

    #[test]
    fn build_post_tool_status_lines_artifact_unwatch_completion_adds_watch_done() {
        let stdin = json!({
            "tool_name": "Artifact",
            "tool_input": { "action": "unwatch", "url": "https://claude.ai/artifact/abc" }
        })
        .to_string();
        let lines = build_post_tool_status_lines(&stdin);
        assert_eq!(lines.len(), 1);

        let parsed: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(parsed["event"], "watch_done");
        assert_eq!(parsed["tool_name"], "Artifact");
        assert_eq!(parsed["tool_target"], "https://claude.ai/artifact/abc");
    }

    #[test]
    fn build_post_tool_status_lines_ignores_artifact_watch_and_other_actions_completion() {
        for action in ["watch", "publish", "list", "read"] {
            let stdin = json!({ "tool_name": "Artifact", "tool_input": { "action": action } }).to_string();
            assert!(build_post_tool_status_lines(&stdin).is_empty(), "action {action} should not emit watch_done");
        }
    }

    #[test]
    fn build_post_tool_status_lines_schedule_wakeup_stop_completion_adds_scheduled_off() {
        let stdin = json!({ "tool_name": "ScheduleWakeup", "tool_input": { "stop": true } }).to_string();
        let lines = build_post_tool_status_lines(&stdin);
        assert_eq!(lines.len(), 1);

        let parsed: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(parsed["event"], "scheduled_off");
        assert_eq!(parsed["tool_name"], "ScheduleWakeup");
        assert!(parsed.get("tool_target").is_none());
    }

    #[test]
    fn build_post_tool_status_lines_ignores_schedule_wakeup_arm_completion() {
        let stdin = json!({
            "tool_name": "ScheduleWakeup",
            "tool_input": { "delaySeconds": 300, "reason": "watching CI run" }
        })
        .to_string();
        assert!(build_post_tool_status_lines(&stdin).is_empty());
    }

    #[test]
    fn build_post_tool_status_lines_ignores_every_other_tools_completion() {
        let stdin = json!({ "tool_name": "Bash", "tool_input": { "command": "ls" } }).to_string();
        assert!(build_post_tool_status_lines(&stdin).is_empty());
    }

    #[test]
    fn build_post_tool_status_lines_empty_for_malformed_json() {
        assert!(build_post_tool_status_lines("not json").is_empty());
    }

    #[test]
    fn build_post_tool_status_lines_empty_without_tool_name() {
        let stdin = json!({ "tool_input": {} }).to_string();
        assert!(build_post_tool_status_lines(&stdin).is_empty());
    }

    #[test]
    fn handle_cli_args_is_none_for_a_normal_launch() {
        // std::env::args() in the test harness never contains our sentinel flag.
        assert!(handle_cli_args().is_none());
    }
}
