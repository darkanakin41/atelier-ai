use serde::Serialize;
use serde_json::Value;

use super::ssh::ssh_command;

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
fn build_account(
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

/// Extract the three fields from a full `~/.claude.json` (local path).
fn parse_claude_json(content: &str) -> (Option<String>, Option<String>, Option<String>) {
    let Ok(v) = serde_json::from_str::<Value>(content) else {
        return (None, None, None);
    };
    let acct = &v["oauthAccount"];
    let s = |key: &str| acct[key].as_str().map(str::to_string);
    (s("emailAddress"), s("organizationName"), s("displayName"))
}

/// Parse the `grep -oE` output produced by the remote command: lines of the
/// form `"key":"value"`.
fn parse_grep_fields(stdout: &str) -> (Option<String>, Option<String>, Option<String>) {
    let mut email = None;
    let mut org = None;
    let mut display = None;
    for line in stdout.lines() {
        let line = line.trim();
        let Some((key, value)) = line.split_once("\":\"") else {
            continue;
        };
        let key = key.trim_start_matches('"');
        let value = value.trim_end_matches('"');
        match key {
            "emailAddress" => email = Some(value.to_string()),
            "organizationName" => org = Some(value.to_string()),
            "displayName" => display = Some(value.to_string()),
            _ => {}
        }
    }
    (email, org, display)
}

#[tauri::command]
pub fn read_local_claude_account() -> ClaudeAccount {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_default();
    let path = std::path::Path::new(&home).join(".claude.json");
    // The desktop app running implies a working local install, so a missing
    // file is "not logged in" rather than "not installed".
    let (email, org, display) = match std::fs::read_to_string(&path) {
        Ok(content) => parse_claude_json(&content),
        Err(_) => (None, None, None),
    };
    build_account(true, email, org, display)
}

fn read_remote_claude_account_inner(host: &str) -> Result<ClaudeAccount, String> {
    // Single login-shell command: report whether `claude` is on PATH, then
    // grep ONLY the three identity fields out of ~/.claude.json so the oauth
    // token never crosses the wire. `|| true` keeps the remote exit code 0 on
    // a clean connection (grep exits non-zero when the file/keys are absent),
    // so a non-zero ssh exit unambiguously means a connection failure.
    let remote_cmd = r#"bash -lc 'command -v claude >/dev/null 2>&1 && echo INSTALLED || echo MISSING; grep -oE "\"(emailAddress|organizationName|displayName)\":\"[^\"]*\"" ~/.claude.json 2>/dev/null || true'"#;

    let output = ssh_command()
        .args([
            "-o", "ConnectTimeout=5",
            "-o", "BatchMode=no",
            "-o", "StrictHostKeyChecking=accept-new",
            host,
            remote_cmd,
        ])
        .output()
        .map_err(|e| e.to_string())?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("ssh exited with status {}", output.status)
        } else {
            stderr
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut lines = stdout.lines();
    let installed = lines.next().map(str::trim) == Some("INSTALLED");
    let rest: String = lines.collect::<Vec<_>>().join("\n");
    let (email, org, display) = parse_grep_fields(&rest);
    Ok(build_account(installed, email, org, display))
}

#[tauri::command]
pub async fn read_remote_claude_account(host: String) -> Result<ClaudeAccount, String> {
    tauri::async_runtime::spawn_blocking(move || read_remote_claude_account_inner(&host))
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
    fn parse_claude_json_missing_oauth_is_all_none() {
        assert_eq!(parse_claude_json("{}"), (None, None, None));
    }

    #[test]
    fn parse_claude_json_invalid_is_all_none() {
        assert_eq!(parse_claude_json("not json"), (None, None, None));
    }

    #[test]
    fn parse_grep_fields_reads_quoted_pairs() {
        let out = "\"emailAddress\":\"x@y.z\"\n\"organizationName\":\"Acme\"\n\"displayName\":\"Jane\"\n";
        assert_eq!(
            parse_grep_fields(out),
            (
                Some("x@y.z".into()),
                Some("Acme".into()),
                Some("Jane".into())
            )
        );
    }

    #[test]
    fn parse_grep_fields_empty_is_all_none() {
        assert_eq!(parse_grep_fields(""), (None, None, None));
    }
}
