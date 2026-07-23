use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use super::claude_account::oauth_fields;
use super::ssh::{check_ssh_output, shell_quote, ssh_exec};
use super::usage::{cat_forcing_newline, fetch_marked, ssh_capture, FILE_MARKER};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AccountMeta {
    pub id: String,
    pub label: String,
    pub email: Option<String>,
    pub organization_name: Option<String>,
    pub display_name: Option<String>,
    pub created_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct AccountMetaFile {
    id: String,
    label: String,
    created_at: String,
}

/// Per-host lock (keyed `"local"` or an SSH host alias) serializing concurrent
/// Atelier-originated credential swaps on that host — two panes launching
/// with different accounts at once must not interleave their file writes.
/// Values are `Arc`-wrapped so a caller can clone one out and drop the outer
/// map lock before blocking on it — otherwise holding the map lock for the
/// duration of a swap would serialize every host's swaps against each other,
/// not just concurrent swaps on the SAME host.
#[derive(Default)]
pub struct AccountSwapLocks(pub Mutex<HashMap<String, Arc<Mutex<()>>>>);

fn host_lock(locks: &AccountSwapLocks, host_key: &str) -> Arc<Mutex<()>> {
    let mut guard = locks.0.lock().unwrap_or_else(|e| e.into_inner());
    guard
        .entry(host_key.to_string())
        .or_insert_with(|| Arc::new(Mutex::new(())))
        .clone()
}

/// Replace only the `oauthAccount` key of a live `.claude.json` payload with
/// the given snapshot value, leaving every other key (project trust cache,
/// feature flags, etc.) untouched. `live` may be empty (treated as `{}`).
pub(crate) fn splice_oauth_account(live: &str, snapshot_oauth: &Value) -> Result<String, String> {
    let mut v: Value = if live.trim().is_empty() {
        Value::Object(serde_json::Map::new())
    } else {
        serde_json::from_str(live).map_err(|e| format!("live .claude.json is invalid JSON: {e}"))?
    };
    let obj = v
        .as_object_mut()
        .ok_or_else(|| "live .claude.json is not a JSON object".to_string())?;
    obj.insert("oauthAccount".to_string(), snapshot_oauth.clone());
    serde_json::to_string_pretty(&v).map_err(|e| e.to_string())
}

fn account_meta_from(dir_id: &str, meta: &AccountMetaFile, oauth_content: Option<&str>) -> AccountMeta {
    let (email, organization_name, display_name) = oauth_content
        .and_then(|c| serde_json::from_str::<Value>(c).ok())
        .map(|v| oauth_fields(&v))
        .unwrap_or((None, None, None));
    AccountMeta {
        id: dir_id.to_string(),
        label: meta.label.clone(),
        email,
        organization_name,
        display_name,
        created_at: meta.created_at.clone(),
    }
}

/// Account ids come from IPC command arguments and are used to build both
/// local filesystem paths and remote shell paths, so reject anything that
/// could escape the intended directory. Managed ids are UUIDs; a safe charset
/// of alphanumerics + hyphen rules out `/`, `\`, `..`, and absolute paths.
fn is_safe_account_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn validated_id(id: &str) -> Result<&str, String> {
    if is_safe_account_id(id) {
        Ok(id)
    } else {
        Err("invalid account id".to_string())
    }
}

/// Write `content` to a file created pre-restricted to owner read/write (0600)
/// on Unix, matching Claude's own `.credentials.json` convention. Opening with
/// the mode set (rather than write-then-chmod) means the file never briefly
/// exists at a more permissive mode. On Windows access is governed by ACLs
/// rather than mode bits, so the mode is omitted there.
fn write_owner_only(path: &Path, content: &str) -> Result<(), String> {
    use std::io::Write;
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(path).map_err(|e| e.to_string())?;
    file.write_all(content.as_bytes()).map_err(|e| e.to_string())
}

/// Restrict a directory to owner-only access (0700) on Unix so account
/// contents (identity metadata and credential snapshots) aren't listable by
/// other users. No-op on Windows, where access is governed by ACLs.
#[cfg(unix)]
fn set_dir_owner_only(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())
}

#[cfg(not(unix))]
fn set_dir_owner_only(_path: &Path) -> Result<(), String> {
    Ok(())
}

// ---------------------------------------------------------------------------
// Local
// ---------------------------------------------------------------------------

fn local_home() -> PathBuf {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_default();
    PathBuf::from(home)
}

fn local_claude_json_path() -> PathBuf {
    local_home().join(".claude.json")
}

/// Home-relative `~`-prefixed path to Claude Code's OAuth credentials file, as
/// passed to remote `cat` commands. The local filesystem path is built from
/// split components in `local_credentials_path()` instead.
pub(crate) const CREDENTIALS_RELATIVE_PATH: &str = "~/.claude/.credentials.json";

pub(crate) fn local_credentials_path() -> PathBuf {
    local_home().join(".claude").join(".credentials.json")
}

fn accounts_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("claude-accounts");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn local_account_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    Ok(accounts_root(app)?.join(id))
}

fn read_meta_file(dir: &Path) -> Option<AccountMetaFile> {
    let content = fs::read_to_string(dir.join("meta.json")).ok()?;
    serde_json::from_str(&content).ok()
}

fn list_accounts_in(root: &Path) -> Result<Vec<AccountMeta>, String> {
    let mut out = Vec::new();
    for entry in fs::read_dir(root).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let Some(meta) = read_meta_file(&dir) else { continue };
        let oauth = fs::read_to_string(dir.join("oauth-account.json")).ok();
        out.push(account_meta_from(&meta.id, &meta, oauth.as_deref()));
    }
    out.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    Ok(out)
}

#[tauri::command]
pub fn list_local_accounts(app: AppHandle) -> Result<Vec<AccountMeta>, String> {
    list_accounts_in(&accounts_root(&app)?)
}

#[tauri::command]
pub fn create_local_account(app: AppHandle, id: String, label: String) -> Result<(), String> {
    validated_id(&id)?;
    let dir = local_account_dir(&app, &id)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    set_dir_owner_only(&dir)?;
    let meta = AccountMetaFile { id: id.clone(), label, created_at: Utc::now().to_rfc3339() };
    fs::write(dir.join("meta.json"), serde_json::to_string(&meta).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

fn snapshot_to_dir(
    dir: &Path,
    meta: &AccountMetaFile,
    live_claude_json: &Path,
    live_credentials: &Path,
) -> Result<AccountMeta, String> {
    let live_json = fs::read_to_string(live_claude_json).unwrap_or_default();
    let live: Value = serde_json::from_str(&live_json).unwrap_or_else(|_| Value::Object(Default::default()));
    let oauth = live.get("oauthAccount").cloned().unwrap_or(Value::Null);
    if oauth.is_null() {
        return Err("no logged-in Claude identity found to snapshot".to_string());
    }
    let oauth_json = serde_json::to_string(&oauth).map_err(|e| e.to_string())?;
    write_owner_only(&dir.join("oauth-account.json"), &oauth_json)?;

    if let Ok(creds) = fs::read_to_string(live_credentials) {
        write_owner_only(&dir.join("credentials.json"), &creds)?;
    }

    Ok(account_meta_from(&meta.id, meta, Some(&oauth_json)))
}

#[tauri::command]
pub fn snapshot_local_account(app: AppHandle, id: String) -> Result<AccountMeta, String> {
    validated_id(&id)?;
    let dir = local_account_dir(&app, &id)?;
    let meta = read_meta_file(&dir).ok_or("account not found")?;
    snapshot_to_dir(&dir, &meta, &local_claude_json_path(), &local_credentials_path())
}

#[tauri::command]
pub fn delete_local_account(app: AppHandle, id: String) -> Result<(), String> {
    validated_id(&id)?;
    let dir = local_account_dir(&app, &id)?;
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn activate_from_dir(dir: &Path, live_claude_json: &Path, live_credentials: &Path) -> Result<(), String> {
    let oauth_content = fs::read_to_string(dir.join("oauth-account.json"))
        .map_err(|_| "account has no captured identity yet — log in and snapshot it first".to_string())?;
    let oauth: Value = serde_json::from_str(&oauth_content).map_err(|e| e.to_string())?;

    let live = fs::read_to_string(live_claude_json).unwrap_or_default();
    let spliced = splice_oauth_account(&live, &oauth)?;
    fs::write(live_claude_json, spliced).map_err(|e| e.to_string())?;

    let creds_path = dir.join("credentials.json");
    if creds_path.exists() {
        let creds = fs::read_to_string(&creds_path).map_err(|e| e.to_string())?;
        if let Some(parent) = live_credentials.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        write_owner_only(live_credentials, &creds)?;
    }
    Ok(())
}

fn activate_local_account_inner(app: &AppHandle, id: &str) -> Result<(), String> {
    let dir = local_account_dir(app, id)?;
    activate_from_dir(&dir, &local_claude_json_path(), &local_credentials_path())
}

#[tauri::command]
pub fn activate_local_account(app: AppHandle, id: String, locks: State<'_, AccountSwapLocks>) -> Result<(), String> {
    validated_id(&id)?;
    let lock = host_lock(&locks, "local");
    let _permit = lock.lock().unwrap_or_else(|e| e.into_inner());
    activate_local_account_inner(&app, &id)
}

// ---------------------------------------------------------------------------
// Remote
// ---------------------------------------------------------------------------

/// Home-relative account directory. Deliberately NOT `~`-prefixed: `ssh host
/// cmd` runs with cwd `$HOME`, so a relative path resolves correctly both when
/// embedded (and shell-quoted) in a command AND when read back via `cat "$f"`
/// in `fetch_marked` — whereas a quoted `~` never expands, and an unquoted `~`
/// does not expand out of a variable either. A leading `~` here would send
/// every write to a literal `$HOME/~/...` directory.
fn remote_account_dir(id: &str) -> String {
    format!(".atelier-claude-accounts/{id}")
}

fn list_remote_accounts_inner(host: &str) -> Result<Vec<AccountMeta>, String> {
    let list_cmd = "find ~/.atelier-claude-accounts -maxdepth 1 -mindepth 1 -type d -printf '%f\\n' 2>/dev/null | sort";
    let out = ssh_exec(host, list_cmd).output().map_err(|e| e.to_string())?;
    check_ssh_output(&out)?;
    let ids: Vec<String> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|l| !l.is_empty())
        .map(String::from)
        .collect();
    if ids.is_empty() {
        return Ok(Vec::new());
    }

    let paths: Vec<String> = ids
        .iter()
        .flat_map(|id| {
            let base = remote_account_dir(id);
            [format!("{base}/meta.json"), format!("{base}/oauth-account.json")]
        })
        .collect();
    let files = fetch_marked(host, &paths)?;

    let mut out = Vec::new();
    for id in &ids {
        let base = remote_account_dir(id);
        let Some(meta_content) = files.get(&format!("{base}/meta.json")) else { continue };
        let Ok(meta) = serde_json::from_str::<AccountMetaFile>(meta_content) else { continue };
        let oauth = files.get(&format!("{base}/oauth-account.json")).map(String::as_str);
        out.push(account_meta_from(id, &meta, oauth));
    }
    out.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    Ok(out)
}

#[tauri::command]
pub async fn list_remote_accounts(host: String) -> Result<Vec<AccountMeta>, String> {
    tauri::async_runtime::spawn_blocking(move || list_remote_accounts_inner(&host))
        .await
        .map_err(|e| e.to_string())?
}

fn create_remote_account_inner(host: &str, id: &str, label: &str) -> Result<(), String> {
    let dir = remote_account_dir(id);
    let meta = AccountMetaFile { id: id.to_string(), label: label.to_string(), created_at: Utc::now().to_rfc3339() };
    let meta_json = serde_json::to_string(&meta).map_err(|e| e.to_string())?;
    let remote_cmd = format!("mkdir -p {} && cat > {}/meta.json", shell_quote(&dir), shell_quote(&dir));
    ssh_capture(host, &remote_cmd, Some(&meta_json))?;
    Ok(())
}

#[tauri::command]
pub async fn create_remote_account(host: String, id: String, label: String) -> Result<(), String> {
    validated_id(&id)?;
    tauri::async_runtime::spawn_blocking(move || create_remote_account_inner(&host, &id, &label))
        .await
        .map_err(|e| e.to_string())?
}

/// One round trip for the live identity + credentials, marker-delimited.
/// See `cat_forcing_newline` for why each segment forces a trailing newline.
fn snapshot_remote_cmd() -> String {
    format!(
        "printf '{m}live-claude-json\\n'; {c1}; printf '{m}live-credentials\\n'; {c2}",
        m = FILE_MARKER,
        c1 = cat_forcing_newline("~/.claude.json"),
        c2 = cat_forcing_newline(CREDENTIALS_RELATIVE_PATH),
    )
}

fn snapshot_remote_account_inner(host: &str, id: &str) -> Result<AccountMeta, String> {
    let dir = remote_account_dir(id);
    let meta_content = ssh_capture(host, &format!("cat {}/meta.json 2>/dev/null", shell_quote(&dir)), None)?;
    let meta: AccountMetaFile = serde_json::from_str(&meta_content).map_err(|_| "account not found".to_string())?;

    let out = ssh_capture(host, &snapshot_remote_cmd(), None)?;
    let files: HashMap<String, String> = super::usage::split_marked(&out).into_iter().collect();

    let live_json = files.get("live-claude-json").cloned().unwrap_or_default();
    let live: Value = serde_json::from_str(&live_json).unwrap_or_else(|_| Value::Object(Default::default()));
    let oauth = live.get("oauthAccount").cloned().unwrap_or(Value::Null);
    if oauth.is_null() {
        return Err("no logged-in Claude identity found on that host to snapshot".to_string());
    }
    let oauth_json = serde_json::to_string(&oauth).map_err(|e| e.to_string())?;

    let write_cmd = format!("cat > {}/oauth-account.json", shell_quote(&dir));
    ssh_capture(host, &write_cmd, Some(&oauth_json))?;

    if let Some(creds) = files.get("live-credentials") {
        if !creds.trim().is_empty() {
            let write_creds_cmd = format!("umask 077 && cat > {}/credentials.json", shell_quote(&dir));
            ssh_capture(host, &write_creds_cmd, Some(creds))?;
        }
    }

    Ok(account_meta_from(id, &meta, Some(&oauth_json)))
}

#[tauri::command]
pub async fn snapshot_remote_account(host: String, id: String) -> Result<AccountMeta, String> {
    validated_id(&id)?;
    tauri::async_runtime::spawn_blocking(move || snapshot_remote_account_inner(&host, &id))
        .await
        .map_err(|e| e.to_string())?
}

fn delete_remote_account_inner(host: &str, id: &str) -> Result<(), String> {
    let dir = remote_account_dir(id);
    ssh_capture(host, &format!("rm -rf {}", shell_quote(&dir)), None)?;
    Ok(())
}

#[tauri::command]
pub async fn delete_remote_account(host: String, id: String) -> Result<(), String> {
    validated_id(&id)?;
    tauri::async_runtime::spawn_blocking(move || delete_remote_account_inner(&host, &id))
        .await
        .map_err(|e| e.to_string())?
}

/// One round trip for the live .claude.json + this account's stored
/// oauth-account.json + credentials.json. See `cat_forcing_newline` for why
/// each segment forces a trailing newline. `dir` must already be shell-quoted.
fn activate_remote_cmd(quoted_dir: &str) -> String {
    format!(
        "printf '{m}live\\n'; {c1}; printf '{m}oauth\\n'; {c2}; printf '{m}creds\\n'; {c3}",
        m = FILE_MARKER,
        c1 = cat_forcing_newline("~/.claude.json"),
        c2 = cat_forcing_newline(&format!("{quoted_dir}/oauth-account.json")),
        c3 = cat_forcing_newline(&format!("{quoted_dir}/credentials.json")),
    )
}

fn activate_remote_account_inner(host: &str, id: &str) -> Result<(), String> {
    let dir = remote_account_dir(id);
    let remote_cmd = activate_remote_cmd(&shell_quote(&dir));
    let out = ssh_capture(host, &remote_cmd, None)?;
    let files: HashMap<String, String> = super::usage::split_marked(&out).into_iter().collect();

    let oauth_content = files
        .get("oauth")
        .filter(|c| !c.trim().is_empty())
        .ok_or("account has no captured identity yet — log in and snapshot it first")?;
    let oauth: Value = serde_json::from_str(oauth_content).map_err(|e| e.to_string())?;

    let live = files.get("live").cloned().unwrap_or_default();
    let spliced = splice_oauth_account(&live, &oauth)?;
    ssh_capture(host, "cat > ~/.claude.json", Some(&spliced))?;

    if let Some(creds) = files.get("creds").filter(|c| !c.trim().is_empty()) {
        ssh_capture(host, "mkdir -p ~/.claude && umask 077 && cat > ~/.claude/.credentials.json", Some(creds))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn activate_remote_account(
    host: String,
    id: String,
    locks: State<'_, AccountSwapLocks>,
) -> Result<(), String> {
    validated_id(&id)?;
    // Fetch/clone the per-host Arc synchronously (fast), then lock it only
    // inside the blocking closure — never across an .await — so the swap is
    // serialized against other activations on this SAME host without
    // blocking activations on other hosts.
    let lock = host_lock(&locks, &host);
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = lock.lock().unwrap_or_else(|e| e.into_inner());
        activate_remote_account_inner(&host, &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splice_preserves_unrelated_keys() {
        let live = r#"{"projectTrust":{"a":true},"oauthAccount":{"emailAddress":"old@x.z"}}"#;
        let snap = serde_json::json!({"emailAddress":"new@x.z","organizationName":"Acme"});
        let out = splice_oauth_account(live, &snap).unwrap();
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["projectTrust"]["a"], true);
        assert_eq!(v["oauthAccount"]["emailAddress"], "new@x.z");
        assert_eq!(v["oauthAccount"]["organizationName"], "Acme");
    }

    #[test]
    fn splice_handles_empty_live() {
        let snap = serde_json::json!({"emailAddress":"new@x.z"});
        let out = splice_oauth_account("", &snap).unwrap();
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["oauthAccount"]["emailAddress"], "new@x.z");
    }

    #[test]
    fn splice_handles_missing_oauth_key() {
        let snap = serde_json::json!({"emailAddress":"new@x.z"});
        let out = splice_oauth_account("{}", &snap).unwrap();
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["oauthAccount"]["emailAddress"], "new@x.z");
    }

    #[test]
    fn splice_errors_on_malformed_live_json() {
        let snap = serde_json::json!({"emailAddress":"new@x.z"});
        assert!(splice_oauth_account("not json", &snap).is_err());
    }

    #[test]
    fn splice_errors_on_non_object_live_json() {
        let snap = serde_json::json!({"emailAddress":"new@x.z"});
        assert!(splice_oauth_account("[1,2,3]", &snap).is_err());
    }

    #[test]
    fn account_meta_from_derives_fields_from_oauth_snapshot() {
        let meta = AccountMetaFile { id: "abc".into(), label: "Work".into(), created_at: "2026-01-01T00:00:00Z".into() };
        let oauth = r#"{"emailAddress":"x@y.z","organizationName":"Acme","displayName":"Jane"}"#;
        let am = account_meta_from("abc", &meta, Some(oauth));
        assert_eq!(am.email.as_deref(), Some("x@y.z"));
        assert_eq!(am.organization_name.as_deref(), Some("Acme"));
        assert_eq!(am.display_name.as_deref(), Some("Jane"));
        assert_eq!(am.label, "Work");
    }

    #[test]
    fn account_meta_from_none_oauth_is_all_none() {
        let meta = AccountMetaFile { id: "abc".into(), label: "Work".into(), created_at: "2026-01-01T00:00:00Z".into() };
        let am = account_meta_from("abc", &meta, None);
        assert_eq!(am.email, None);
    }

    #[test]
    fn account_meta_serde_round_trip_is_camel_case() {
        let am = AccountMeta {
            id: "abc".into(),
            label: "Work".into(),
            email: Some("x@y.z".into()),
            organization_name: Some("Acme".into()),
            display_name: Some("Jane".into()),
            created_at: "2026-01-01T00:00:00Z".into(),
        };
        let json = serde_json::to_string(&am).unwrap();
        assert!(json.contains("\"organizationName\""));
        assert!(json.contains("\"displayName\""));
        assert!(json.contains("\"createdAt\""));
        let back: AccountMeta = serde_json::from_str(&json).unwrap();
        assert_eq!(back, am);
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "atelier-claude-accounts-test-{}-{}-{:?}",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    // --- Remote path construction (regression: a quoted `~` never expands) ---

    #[test]
    fn remote_account_dir_is_home_relative_not_tilde() {
        let dir = remote_account_dir("11111111-2222-3333");
        assert!(!dir.starts_with('~'), "a quoted ~ never expands in POSIX sh");
        assert!(!dir.starts_with('/'), "must be home-relative, not absolute");
        assert_eq!(dir, ".atelier-claude-accounts/11111111-2222-3333");
    }

    #[test]
    fn remote_command_never_quotes_a_tilde() {
        let quoted = shell_quote(&remote_account_dir("abc-123"));
        let cmd = format!("mkdir -p {q} && cat > {q}/meta.json", q = quoted);
        assert!(!cmd.contains('~'), "no tilde may appear: {cmd}");
        assert!(!cmd.contains("'~"), "a tilde must never be single-quoted: {cmd}");
        assert!(cmd.contains(".atelier-claude-accounts/abc-123"));
    }

    // --- Marker-delimited remote command construction ---

    #[test]
    fn snapshot_remote_cmd_forces_a_newline_after_every_cat() {
        let cmd = snapshot_remote_cmd();
        // Every `cat` in this script must be immediately followed by the
        // forced-newline printf, or the next marker can run into its
        // predecessor's last line (see cat_forcing_newline's doc comment).
        assert_eq!(cmd.matches("cat ").count(), 2);
        assert_eq!(cmd.matches("printf '\\n'").count(), 2);
        assert!(cmd.contains("cat ~/.claude.json 2>/dev/null; printf '\\n'"));
        assert!(cmd.contains("cat ~/.claude/.credentials.json 2>/dev/null; printf '\\n'"));
    }

    #[test]
    fn snapshot_remote_cmd_emits_both_markers_in_order() {
        let cmd = snapshot_remote_cmd();
        let live_pos = cmd.find(&format!("{FILE_MARKER}live-claude-json")).unwrap();
        let creds_pos = cmd.find(&format!("{FILE_MARKER}live-credentials")).unwrap();
        assert!(live_pos < creds_pos, "markers must appear in the order their content is read");
    }

    #[test]
    fn activate_remote_cmd_forces_a_newline_after_every_cat() {
        let cmd = activate_remote_cmd(&shell_quote(&remote_account_dir("abc-123")));
        assert_eq!(cmd.matches("cat ").count(), 3);
        assert_eq!(cmd.matches("printf '\\n'").count(), 3);
        assert!(cmd.contains("cat ~/.claude.json 2>/dev/null; printf '\\n'"));
        assert!(cmd.contains("oauth-account.json 2>/dev/null; printf '\\n'"));
        assert!(cmd.contains("credentials.json 2>/dev/null; printf '\\n'"));
    }

    #[test]
    fn activate_remote_cmd_emits_all_three_markers_in_order() {
        let cmd = activate_remote_cmd(&shell_quote(&remote_account_dir("abc-123")));
        let live_pos = cmd.find(&format!("{FILE_MARKER}live")).unwrap();
        let oauth_pos = cmd.find(&format!("{FILE_MARKER}oauth")).unwrap();
        let creds_pos = cmd.find(&format!("{FILE_MARKER}creds")).unwrap();
        assert!(live_pos < oauth_pos && oauth_pos < creds_pos);
    }

    // --- Account id validation ---

    #[test]
    fn is_safe_account_id_accepts_uuid() {
        assert!(is_safe_account_id("550e8400-e29b-41d4-a716-446655440000"));
    }

    #[test]
    fn is_safe_account_id_rejects_traversal_separators_and_empty() {
        assert!(!is_safe_account_id(""));
        assert!(!is_safe_account_id(".."));
        assert!(!is_safe_account_id("a/../b"));
        assert!(!is_safe_account_id("a/b"));
        assert!(!is_safe_account_id("a\\b"));
        assert!(!is_safe_account_id("/etc/passwd"));
        assert!(!is_safe_account_id("C:\\Windows"));
    }

    // --- Per-host lock ---

    #[test]
    fn host_lock_same_key_returns_same_mutex() {
        let locks = AccountSwapLocks::default();
        let a = host_lock(&locks, "h");
        let b = host_lock(&locks, "h");
        assert!(Arc::ptr_eq(&a, &b));
        let _held = a.lock().unwrap();
        assert!(b.try_lock().is_err(), "second handle must observe the lock held");
    }

    #[test]
    fn host_lock_different_keys_are_independent() {
        let locks = AccountSwapLocks::default();
        let a = host_lock(&locks, "h1");
        let b = host_lock(&locks, "h2");
        assert!(!Arc::ptr_eq(&a, &b));
        let _held_a = a.lock().unwrap();
        assert!(b.try_lock().is_ok(), "different hosts must not block each other");
    }

    // --- activate_from_dir ---

    #[test]
    fn activate_from_dir_splices_and_copies_credentials() {
        let root = temp_dir("act-full");
        let acc = root.join("acc");
        fs::create_dir_all(&acc).unwrap();
        fs::write(acc.join("oauth-account.json"), r#"{"emailAddress":"new@x.z"}"#).unwrap();
        fs::write(acc.join("credentials.json"), "SECRET").unwrap();
        let live_json = root.join("live.json");
        fs::write(&live_json, r#"{"projectTrust":{"a":true},"oauthAccount":{"emailAddress":"old@x.z"}}"#).unwrap();
        let live_creds = root.join(".claude").join(".credentials.json");

        activate_from_dir(&acc, &live_json, &live_creds).unwrap();

        let v: Value = serde_json::from_str(&fs::read_to_string(&live_json).unwrap()).unwrap();
        assert_eq!(v["oauthAccount"]["emailAddress"], "new@x.z");
        assert_eq!(v["projectTrust"]["a"], true);
        assert_eq!(fs::read_to_string(&live_creds).unwrap(), "SECRET");
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn activate_from_dir_skips_credentials_when_absent() {
        let root = temp_dir("act-nocreds");
        let acc = root.join("acc");
        fs::create_dir_all(&acc).unwrap();
        fs::write(acc.join("oauth-account.json"), r#"{"emailAddress":"new@x.z"}"#).unwrap();
        let live_json = root.join("live.json");
        let live_creds = root.join(".claude").join(".credentials.json");

        activate_from_dir(&acc, &live_json, &live_creds).unwrap();

        assert!(!live_creds.exists());
        let v: Value = serde_json::from_str(&fs::read_to_string(&live_json).unwrap()).unwrap();
        assert_eq!(v["oauthAccount"]["emailAddress"], "new@x.z");
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn activate_from_dir_errors_when_no_captured_identity() {
        let root = temp_dir("act-noid");
        let acc = root.join("acc");
        fs::create_dir_all(&acc).unwrap();
        let live_json = root.join("live.json");
        let live_creds = root.join(".credentials.json");
        let err = activate_from_dir(&acc, &live_json, &live_creds).unwrap_err();
        assert!(err.contains("no captured identity"), "{err}");
        fs::remove_dir_all(&root).ok();
    }

    #[cfg(unix)]
    #[test]
    fn activate_from_dir_restricts_credential_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let root = temp_dir("act-perms");
        let acc = root.join("acc");
        fs::create_dir_all(&acc).unwrap();
        fs::write(acc.join("oauth-account.json"), r#"{"emailAddress":"new@x.z"}"#).unwrap();
        fs::write(acc.join("credentials.json"), "SECRET").unwrap();
        let live_json = root.join("live.json");
        let live_creds = root.join(".claude").join(".credentials.json");

        activate_from_dir(&acc, &live_json, &live_creds).unwrap();

        let mode = fs::metadata(&live_creds).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        fs::remove_dir_all(&root).ok();
    }

    // --- list_accounts_in ---

    #[test]
    fn list_accounts_in_skips_non_dirs_and_bad_meta_and_sorts() {
        let root = temp_dir("list");
        fs::write(root.join("loose.txt"), "x").unwrap();
        fs::create_dir_all(root.join("nometa")).unwrap();
        let bad = root.join("badmeta");
        fs::create_dir_all(&bad).unwrap();
        fs::write(bad.join("meta.json"), "not json").unwrap();
        for (name, id, created) in [
            ("d2", "id2", "2026-02-01T00:00:00Z"),
            ("d1", "id1", "2026-01-01T00:00:00Z"),
        ] {
            let d = root.join(name);
            fs::create_dir_all(&d).unwrap();
            fs::write(d.join("meta.json"), format!(r#"{{"id":"{id}","label":"L","createdAt":"{created}"}}"#)).unwrap();
        }

        let out = list_accounts_in(&root).unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].id, "id1");
        assert_eq!(out[1].id, "id2");
        fs::remove_dir_all(&root).ok();
    }

    // --- snapshot_to_dir ---

    #[test]
    fn snapshot_to_dir_errors_when_no_oauth_account() {
        let root = temp_dir("snap-null");
        let acc = root.join("acc");
        fs::create_dir_all(&acc).unwrap();
        let live_json = root.join("live.json");
        fs::write(&live_json, r#"{"projectTrust":{}}"#).unwrap();
        let live_creds = root.join("creds");
        let meta = AccountMetaFile { id: "id".into(), label: "L".into(), created_at: "2026-01-01T00:00:00Z".into() };

        let err = snapshot_to_dir(&acc, &meta, &live_json, &live_creds).unwrap_err();
        assert!(err.contains("no logged-in Claude identity"), "{err}");
        assert!(!acc.join("oauth-account.json").exists());
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn snapshot_to_dir_captures_oauth_and_credentials() {
        let root = temp_dir("snap-full");
        let acc = root.join("acc");
        fs::create_dir_all(&acc).unwrap();
        let live_json = root.join("live.json");
        fs::write(&live_json, r#"{"oauthAccount":{"emailAddress":"x@y.z","organizationName":"Acme"}}"#).unwrap();
        let live_creds = root.join("creds");
        fs::write(&live_creds, "TOKEN").unwrap();
        let meta = AccountMetaFile { id: "id".into(), label: "Work".into(), created_at: "2026-01-01T00:00:00Z".into() };

        let am = snapshot_to_dir(&acc, &meta, &live_json, &live_creds).unwrap();
        assert_eq!(am.email.as_deref(), Some("x@y.z"));
        assert_eq!(am.organization_name.as_deref(), Some("Acme"));
        let oauth: Value = serde_json::from_str(&fs::read_to_string(acc.join("oauth-account.json")).unwrap()).unwrap();
        assert_eq!(oauth["emailAddress"], "x@y.z");
        assert_eq!(fs::read_to_string(acc.join("credentials.json")).unwrap(), "TOKEN");
        fs::remove_dir_all(&root).ok();
    }

    #[cfg(unix)]
    #[test]
    fn snapshot_to_dir_writes_owner_only_files() {
        use std::os::unix::fs::PermissionsExt;
        let root = temp_dir("snap-perms");
        let acc = root.join("acc");
        fs::create_dir_all(&acc).unwrap();
        let live_json = root.join("live.json");
        fs::write(&live_json, r#"{"oauthAccount":{"emailAddress":"x@y.z"}}"#).unwrap();
        let live_creds = root.join("creds");
        fs::write(&live_creds, "TOKEN").unwrap();
        let meta = AccountMetaFile { id: "id".into(), label: "L".into(), created_at: "2026-01-01T00:00:00Z".into() };

        snapshot_to_dir(&acc, &meta, &live_json, &live_creds).unwrap();

        for name in ["oauth-account.json", "credentials.json"] {
            let mode = fs::metadata(acc.join(name)).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600, "{name} must be owner-only");
        }
        fs::remove_dir_all(&root).ok();
    }

    #[cfg(unix)]
    #[test]
    fn set_dir_owner_only_restricts_to_0700() {
        use std::os::unix::fs::PermissionsExt;
        let root = temp_dir("dir-perms");
        set_dir_owner_only(&root).unwrap();
        let mode = fs::metadata(&root).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o700);
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn snapshot_to_dir_skips_credentials_when_absent() {
        let root = temp_dir("snap-nocreds");
        let acc = root.join("acc");
        fs::create_dir_all(&acc).unwrap();
        let live_json = root.join("live.json");
        fs::write(&live_json, r#"{"oauthAccount":{"emailAddress":"x@y.z"}}"#).unwrap();
        let live_creds = root.join("does-not-exist");
        let meta = AccountMetaFile { id: "id".into(), label: "L".into(), created_at: "2026-01-01T00:00:00Z".into() };

        snapshot_to_dir(&acc, &meta, &live_json, &live_creds).unwrap();
        assert!(acc.join("oauth-account.json").exists());
        assert!(!acc.join("credentials.json").exists());
        fs::remove_dir_all(&root).ok();
    }
}
