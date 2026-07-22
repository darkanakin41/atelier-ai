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
        "WebFetch" | "WebSearch" => tool_input
            .get("url")
            .or_else(|| tool_input.get("query"))
            .and_then(|v| v.as_str())
            .map(|s| truncate(s, MAX_TARGET_LEN)),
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

/// Parse a PreToolUse hook's stdin JSON and build the status-file line to
/// append. Returns None when there's nothing worth recording (bad JSON, or
/// no tool_name).
fn build_status_line(stdin: &str) -> Option<String> {
    let payload: ToolHookPayload = serde_json::from_str(stdin).ok()?;
    let tool_name = payload.tool_name?;
    let target = payload.tool_input.as_ref().and_then(|v| render_tool_target(&tool_name, v));
    let mut line = serde_json::json!({ "ts": now_ms(), "event": "tool", "tool_name": tool_name });
    if let Some(t) = target {
        line["tool_target"] = serde_json::json!(t);
    }
    Some(line.to_string())
}

fn run_status_hook_tool() -> i32 {
    // ATELIER_STATUS_FILE is trusted: Atelier itself sets it when launching the agent
    // process, so it is not attacker-controlled external input.
    let Ok(status_file) = std::env::var("ATELIER_STATUS_FILE") else {
        return 0;
    };
    let mut input = String::new();
    if std::io::stdin().read_to_string(&mut input).is_err() {
        return 0;
    }
    let Some(line) = build_status_line(&input) else {
        return 0;
    };
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&status_file) {
        let _ = f.write_all(format!("{line}\n").as_bytes());
    }
    0
}

/// Entry point for a re-invocation of this same binary as a hook subprocess.
/// Claude Code's PreToolUse hook is installed (see status_hooks.rs) as
/// `<this exe> --status-hook-tool`, which reads the tool-call JSON piped on
/// stdin and appends a "tool" line to $ATELIER_STATUS_FILE. Returns
/// Some(exit code) when argv matched this mode — the caller must exit
/// immediately rather than start the GUI — or None for a normal launch.
pub fn handle_cli_args() -> Option<i32> {
    if std::env::args().nth(1).as_deref() != Some("--status-hook-tool") {
        return None;
    }
    Some(run_status_hook_tool())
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
    fn build_status_line_includes_tool_name_and_target() {
        let stdin = json!({ "tool_name": "Edit", "tool_input": { "file_path": "foo.rs" } }).to_string();
        let line = build_status_line(&stdin).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&line).unwrap();
        assert_eq!(parsed["event"], "tool");
        assert_eq!(parsed["tool_name"], "Edit");
        assert_eq!(parsed["tool_target"], "foo.rs");
    }

    #[test]
    fn build_status_line_omits_target_when_unavailable() {
        let stdin = json!({ "tool_name": "Glob", "tool_input": {} }).to_string();
        let line = build_status_line(&stdin).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&line).unwrap();
        assert_eq!(parsed["tool_name"], "Glob");
        assert!(parsed.get("tool_target").is_none());
    }

    #[test]
    fn build_status_line_none_for_malformed_json() {
        assert!(build_status_line("not json").is_none());
    }

    #[test]
    fn build_status_line_none_without_tool_name() {
        let stdin = json!({ "tool_input": {} }).to_string();
        assert!(build_status_line(&stdin).is_none());
    }

    #[test]
    fn handle_cli_args_is_none_for_a_normal_launch() {
        // std::env::args() in the test harness never contains our sentinel flag.
        assert!(handle_cli_args().is_none());
    }
}
