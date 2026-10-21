use serde::Serialize;
use serde_json::Value;

use super::claude_config_dir::{local_claude_json, remote_claude_json};
use super::ssh::{check_ssh_output, shell_quote, ssh_exec};

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum AccountStatus {
    Ok,
    NotLoggedIn,
    NotInstalled,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeAccount {
    pub status: AccountStatus,
    pub email: Option<String>,
    pub organization_name: Option<String>,
    pub display_name: Option<String>,
}

/// Core state machine, shared by local and remote detection.
pub(crate) fn build_account(
    installed: bool,
    email: Option<String>,
    organization_name: Option<String>,
    display_name: Option<String>,
) -> ClaudeAccount {
    if !installed {
        return ClaudeAccount {
            status: AccountStatus::NotInstalled,
            email: None,
            organization_name: None,
            display_name: None,
        };
    }
    match email {
        None => ClaudeAccount {
            status: AccountStatus::NotLoggedIn,
            email: None,
            organization_name: None,
            display_name: None,
        },
        Some(email) => ClaudeAccount {
            status: AccountStatus::Ok,
            email: Some(email),
            organization_name,
            display_name,
        },
    }
}

fn oauth_fields(acct: &Value) -> (Option<String>, Option<String>, Option<String>) {
    let s = |key: &str| acct[key].as_str().map(str::to_string);
    (s("emailAddress"), s("organizationName"), s("displayName"))
}

/// Extract the three fields from a full `~/.claude.json` (local path).
pub(crate) fn parse_claude_json(content: &str) -> (Option<String>, Option<String>, Option<String>) {
    let Ok(v) = serde_json::from_str::<Value>(content) else {
        return (None, None, None);
    };
    oauth_fields(&v["oauthAccount"])
}

#[tauri::command]
pub fn read_local_claude_account(config_dir: Option<String>) -> ClaudeAccount {
    // The desktop app running implies a working local install, so a missing
    // file is "not logged in" rather than "not installed".
    let (email, org, display) = match std::fs::read_to_string(local_claude_json(config_dir.as_deref())) {
        Ok(content) => parse_claude_json(&content),
        Err(_) => (None, None, None),
    };
    build_account(true, email, org, display)
}

/// Login shell (so nvm/npm PATH resolves) reports whether `claude` is on
/// PATH, then streams the `.claude.json` over the encrypted SSH channel so it
/// can be parsed with serde — the same parser as the local path, robust to
/// whitespace/pretty-printing (a hand-rolled grep was not). `|| true` keeps
/// the remote exit code 0 on a clean connection (cat fails when the file is
/// absent), so a non-zero ssh exit unambiguously means a connection failure.
fn remote_account_command(config_dir: Option<&str>) -> String {
    let script = format!(
        "command -v claude >/dev/null 2>&1 && echo INSTALLED || echo MISSING; cat {} 2>/dev/null || true",
        remote_claude_json(config_dir)
    );
    format!("bash -lc {}", shell_quote(&script))
}

fn read_remote_claude_account_inner(host: &str, config_dir: Option<&str>) -> Result<ClaudeAccount, String> {
    let output = ssh_exec(host, &remote_account_command(config_dir))
        .output()
        .map_err(|e| e.to_string())?;
    check_ssh_output(&output)?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let (first, rest) = stdout.split_once('\n').unwrap_or((stdout.as_ref(), ""));
    let installed = first.trim() == "INSTALLED";
    let (email, org, display) = parse_claude_json(rest);
    Ok(build_account(installed, email, org, display))
}

#[tauri::command]
pub async fn read_remote_claude_account(host: String, config_dir: Option<String>) -> Result<ClaudeAccount, String> {
    tauri::async_runtime::spawn_blocking(move || read_remote_claude_account_inner(&host, config_dir.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn not_installed_when_binary_missing() {
        let a = build_account(false, Some("x@y.z".into()), None, None);
        assert_eq!(a.status, AccountStatus::NotInstalled);
        assert_eq!(a.email, None);
    }

    #[test]
    fn not_logged_in_when_installed_but_no_email() {
        let a = build_account(true, None, Some("Acme".into()), None);
        assert_eq!(a.status, AccountStatus::NotLoggedIn);
        assert_eq!(a.organization_name, None);
    }

    #[test]
    fn ok_when_installed_with_email() {
        let a = build_account(
            true,
            Some("x@y.z".into()),
            Some("Acme".into()),
            Some("Jane".into()),
        );
        assert_eq!(a.status, AccountStatus::Ok);
        assert_eq!(a.email.as_deref(), Some("x@y.z"));
        assert_eq!(a.organization_name.as_deref(), Some("Acme"));
        assert_eq!(a.display_name.as_deref(), Some("Jane"));
    }

    #[test]
    fn parse_claude_json_extracts_oauth_fields() {
        let json = r#"{"userID":"u","oauthAccount":{"emailAddress":"x@y.z","organizationName":"Acme","displayName":"Jane"}}"#;
        assert_eq!(
            parse_claude_json(json),
            (
                Some("x@y.z".into()),
                Some("Acme".into()),
                Some("Jane".into())
            )
        );
    }

    #[test]
    fn remote_command_reads_the_default_claude_json() {
        assert_eq!(
            remote_account_command(None),
            "bash -lc 'command -v claude >/dev/null 2>&1 && echo INSTALLED || echo MISSING; cat ~/.claude.json 2>/dev/null || true'"
        );
    }

    #[test]
    fn remote_command_reads_a_profile_claude_json_quoted_inside_the_login_shell() {
        assert_eq!(
            remote_account_command(Some("/home/u/work")),
            "bash -lc 'command -v claude >/dev/null 2>&1 && echo INSTALLED || echo MISSING; cat '\\''/home/u/work/.claude.json'\\'' 2>/dev/null || true'"
        );
    }

    #[test]
    fn parse_claude_json_missing_oauth_is_all_none() {
        assert_eq!(parse_claude_json("{}"), (None, None, None));
    }

    #[test]
    fn parse_claude_json_invalid_is_all_none() {
        assert_eq!(parse_claude_json("not json"), (None, None, None));
    }

    #[test]
    fn parse_claude_json_tolerates_pretty_printing() {
        // Pretty-printed ~/.claude.json (spaces around colons, newlines) is what
        // broke the old grep-based remote detection.
        let json = "{\n  \"oauthAccount\": {\n    \"emailAddress\": \"pierre@chiliz.com\",\n    \"organizationName\": \"Chiliz\",\n    \"displayName\": \"Pierre\"\n  }\n}";
        assert_eq!(
            parse_claude_json(json),
            (
                Some("pierre@chiliz.com".into()),
                Some("Chiliz".into()),
                Some("Pierre".into())
            )
        );
    }
}
