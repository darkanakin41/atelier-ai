use std::path::{Path, PathBuf};

// Mirrors Pi's own `resolvedCwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")`
// (session-manager.js, @earendil-works/pi-coding-agent) exactly: strip one
// leading slash/backslash, then replace every remaining `/`, `\`, `:` with
// `-`, wrapped in a `--...--` marker.
fn encode_cwd(cwd: &str) -> String {
    let stripped = cwd
        .strip_prefix('/')
        .or_else(|| cwd.strip_prefix('\\'))
        .unwrap_or(cwd);
    let replaced: String = stripped
        .chars()
        .map(|c| if c == '/' || c == '\\' || c == ':' { '-' } else { c })
        .collect();
    format!("--{replaced}--")
}

fn pi_agent_dir() -> PathBuf {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    home.join(".pi").join("agent")
}

// Pi's session filenames are `<iso-timestamp-with-:.-as-->_<uuid>.jsonl` —
// the id is everything after the last `_` and before the `.jsonl` extension.
fn parse_session_id(filename: &str) -> Option<String> {
    let stem = filename.strip_suffix(".jsonl")?;
    let (_, id) = stem.rsplit_once('_')?;
    Some(id.to_string())
}

// The session file whose id is "current" for a cwd — the newest by modified
// time — mirroring Pi's own `sessions.sort((a, b) => b.modified - a.modified)`
// resolution rule (session-manager.js).
fn latest_session_id(dir: &Path) -> Option<String> {
    let entries = std::fs::read_dir(dir).ok()?;
    let mut newest: Option<(std::time::SystemTime, String)> = None;
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else { continue };
        let Some(id) = parse_session_id(name) else { continue };
        let Ok(metadata) = entry.metadata() else { continue };
        let Ok(modified) = metadata.modified() else { continue };
        if newest.as_ref().map_or(true, |(t, _)| modified > *t) {
            newest = Some((modified, id));
        }
    }
    newest.map(|(_, id)| id)
}

// Composes the full resolution (base agent dir → `sessions/<encoded-cwd>` →
// newest session id) against a caller-supplied base dir so it can be tested
// end-to-end without `dirs::home_dir()`.
fn discover_session_in(base_agent_dir: &Path, cwd: &str) -> Option<String> {
    latest_session_id(&base_agent_dir.join("sessions").join(encode_cwd(cwd)))
}

/// Discovers the id of the most recently active Pi session for `cwd`, or
/// `None` if Pi has never run there (or its session was never flushed to
/// disk). Local-only — Pi's own session storage isn't queried over SSH.
#[tauri::command]
pub fn discover_pi_session(cwd: String) -> Option<String> {
    discover_session_in(&pi_agent_dir(), &cwd)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_cwd_replaces_windows_path_separators_and_colon() {
        assert_eq!(
            encode_cwd(r"C:\Users\darka\projects\foo"),
            "--C--Users-darka-projects-foo--"
        );
    }

    #[test]
    fn encode_cwd_replaces_unix_path_separators() {
        assert_eq!(encode_cwd("/home/user/my-project"), "--home-user-my-project--");
    }

    #[test]
    fn encode_cwd_strips_only_one_leading_separator() {
        // Matches Pi's own `replace(/^[/\\]/, "")` — a non-global regex, so
        // only the very first character is ever stripped.
        assert_eq!(encode_cwd("//already-double"), "---already-double--");
    }

    #[test]
    fn parse_session_id_extracts_uuid_from_filename() {
        assert_eq!(
            parse_session_id("2026-07-18T10-23-45-123Z_0190abcd-1234-7abc-8def-1234567890ab.jsonl"),
            Some("0190abcd-1234-7abc-8def-1234567890ab".to_string())
        );
    }

    #[test]
    fn parse_session_id_rejects_missing_extension() {
        assert_eq!(parse_session_id("2026-07-18T10-23-45-123Z_someid"), None);
    }

    #[test]
    fn parse_session_id_rejects_missing_underscore() {
        assert_eq!(parse_session_id("noUnderscoreHere.jsonl"), None);
    }

    #[test]
    fn latest_session_id_picks_the_newest_file_by_mtime() {
        let dir = std::env::temp_dir().join(format!("atelier-pi-session-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        std::fs::write(dir.join("2026-01-01T00-00-00-000Z_older-id.jsonl"), "").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(dir.join("2026-01-02T00-00-00-000Z_newer-id.jsonl"), "").unwrap();

        assert_eq!(latest_session_id(&dir), Some("newer-id".to_string()));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn latest_session_id_ignores_files_that_do_not_parse_as_sessions() {
        let dir = std::env::temp_dir().join(format!("atelier-pi-session-test-junk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        std::fs::write(dir.join(".DS_Store"), "").unwrap();
        std::fs::write(dir.join("2026-01-01T00-00-00-000Z_only-real-id.jsonl"), "").unwrap();

        assert_eq!(latest_session_id(&dir), Some("only-real-id".to_string()));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn latest_session_id_returns_none_for_a_missing_directory() {
        let dir = std::env::temp_dir().join("atelier-pi-session-test-does-not-exist");
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(latest_session_id(&dir), None);
    }

    #[test]
    fn discover_session_in_composes_encoding_and_newest_lookup() {
        let cwd = r"C:\Users\darka\projects\foo";
        let base = std::env::temp_dir().join(format!(
            "atelier-pi-session-test-discover-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&base);
        // Build the directory exactly where discover_session_in must look:
        // <base>/sessions/<encoded-cwd>/, mirroring the composition rather
        // than reusing the helpers to construct it.
        let session_dir = base
            .join("sessions")
            .join("--C--Users-darka-projects-foo--");
        std::fs::create_dir_all(&session_dir).unwrap();

        std::fs::write(session_dir.join("2026-01-01T00-00-00-000Z_older-id.jsonl"), "").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(session_dir.join("2026-01-02T00-00-00-000Z_newer-id.jsonl"), "").unwrap();

        assert_eq!(discover_session_in(&base, cwd), Some("newer-id".to_string()));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn latest_session_id_returns_none_for_an_empty_directory() {
        let dir = std::env::temp_dir().join(format!("atelier-pi-session-test-empty-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(latest_session_id(&dir), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
