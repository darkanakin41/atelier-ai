use std::path::PathBuf;

use super::ssh::shell_quote;

/// A Claude account profile's config directory, as Claude Code reads it from
/// `CLAUDE_CONFIG_DIR`. A blank one is no profile: the default `~/.claude`.
pub(crate) fn profile_dir(config_dir: Option<&str>) -> Option<&str> {
    config_dir.filter(|d| !d.trim().is_empty())
}

fn local_home() -> PathBuf {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_default();
    PathBuf::from(home)
}

pub(crate) fn local_config_home(config_dir: Option<&str>) -> PathBuf {
    match profile_dir(config_dir) {
        Some(dir) => PathBuf::from(dir),
        None => local_home().join(".claude"),
    }
}

/// Without a profile Claude Code keeps `.claude.json` beside `~/.claude`, not in it.
pub(crate) fn local_claude_json(config_dir: Option<&str>) -> PathBuf {
    match profile_dir(config_dir) {
        Some(dir) => PathBuf::from(dir).join(".claude.json"),
        None => local_home().join(".claude.json"),
    }
}

pub(crate) fn local_credentials_path(config_dir: Option<&str>) -> PathBuf {
    local_config_home(config_dir).join(".credentials.json")
}

pub(crate) fn local_projects_dir(config_dir: Option<&str>) -> PathBuf {
    local_config_home(config_dir).join("projects")
}

/// Shell expression for the remote config home: the default stays unquoted
/// so the remote shell expands its `~`.
pub(crate) fn remote_config_home(config_dir: Option<&str>) -> String {
    match profile_dir(config_dir) {
        Some(dir) => shell_quote(dir),
        None => "~/.claude".to_string(),
    }
}

pub(crate) fn remote_claude_json(config_dir: Option<&str>) -> String {
    match profile_dir(config_dir) {
        Some(dir) => shell_quote(&format!("{dir}/.claude.json")),
        None => "~/.claude.json".to_string(),
    }
}

pub(crate) fn remote_credentials_path(config_dir: Option<&str>) -> String {
    format!("{}/.credentials.json", remote_config_home(config_dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blank_config_dir_is_no_profile() {
        assert_eq!(profile_dir(None), None);
        assert_eq!(profile_dir(Some("")), None);
        assert_eq!(profile_dir(Some("  \t")), None);
        assert_eq!(profile_dir(Some("/p")), Some("/p"));
    }

    #[test]
    fn local_paths_default_to_the_home_claude_layout() {
        let home = local_home();
        assert_eq!(local_config_home(None), home.join(".claude"));
        assert_eq!(local_claude_json(Some(" ")), home.join(".claude.json"));
        assert_eq!(local_credentials_path(None), home.join(".claude").join(".credentials.json"));
        assert_eq!(local_projects_dir(None), home.join(".claude").join("projects"));
    }

    #[test]
    fn local_paths_live_inside_a_profile_dir() {
        let dir = PathBuf::from("C:\\profiles\\work");
        assert_eq!(local_config_home(Some("C:\\profiles\\work")), dir);
        assert_eq!(local_claude_json(Some("C:\\profiles\\work")), dir.join(".claude.json"));
        assert_eq!(local_credentials_path(Some("C:\\profiles\\work")), dir.join(".credentials.json"));
        assert_eq!(local_projects_dir(Some("C:\\profiles\\work")), dir.join("projects"));
    }

    #[test]
    fn remote_defaults_stay_unquoted_for_tilde_expansion() {
        assert_eq!(remote_config_home(None), "~/.claude");
        assert_eq!(remote_claude_json(Some("")), "~/.claude.json");
        assert_eq!(remote_credentials_path(None), "~/.claude/.credentials.json");
    }

    #[test]
    fn remote_profile_paths_are_shell_quoted() {
        assert_eq!(remote_config_home(Some("/home/u/work's")), "'/home/u/work'\\''s'");
        assert_eq!(remote_claude_json(Some("/home/u/w")), "'/home/u/w/.claude.json'");
        assert_eq!(remote_credentials_path(Some("/home/u/w")), "'/home/u/w'/.credentials.json");
    }
}
