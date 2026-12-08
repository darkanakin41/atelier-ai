use crate::commands::agent_sync::{posix_script, run_streaming, AgentSyncOutcome, SyncOutputLine, SYNC_OUTPUT_EVENT};
use crate::commands::agents::{hide_window, local_agent_path};
use crate::commands::claude_config_dir::{
    local_claude_json, local_credentials_path, profile_dir, remote_claude_json, remote_credentials_path,
};
use crate::commands::connector_secrets::{load_secrets, Keychain, SecretStore};
use crate::commands::id_validation::is_safe_id;
use crate::commands::ssh::{shell_quote, ssh_exec};
use crate::commands::usage::{cat_forcing_newline, split_marked, ssh_capture, FILE_MARKER};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// `claude mcp add-json <name> -` (the JSON on stdin) first shipped here.
const ADD_JSON_MIN_VERSION: [u64; 3] = [2, 1, 327];
const CONNECTOR_TIMEOUT: Duration = Duration::from_secs(2 * 60);
const TAIL_LINES: usize = 40;
const REDACTED: &str = "••••";
/// Set inside a Claude Code session. `claude mcp add-json` refuses to run
/// nested, so the runner drops them even when Atelier itself was started
/// from a Claude Code terminal.
const SESSION_VARS: [&str; 3] = ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT"];

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Transport {
    Stdio,
    Http,
    Sse,
}

impl Transport {
    fn as_str(self) -> &'static str {
        match self {
            Transport::Stdio => "stdio",
            Transport::Http => "http",
            Transport::Sse => "sse",
        }
    }
}

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Auth {
    None,
    Secret,
    Oauth,
}

/// A catalog entry as the webview sends it: names only, never secret values.
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorDefinition {
    name: String,
    transport: Transport,
    #[serde(default)]
    command: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    url: String,
    #[serde(default)]
    env_vars: Vec<String>,
    #[serde(default)]
    headers: Vec<String>,
    auth: Auth,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AccountTarget {
    /// "" = the default ~/.claude account.
    config_dir: String,
    /// The account has a different entry under this name: remove it first.
    replace: bool,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorSyncStep {
    connector: ConnectorDefinition,
    accounts: Vec<AccountTarget>,
    /// The machine's Claude Code version; None when unknown.
    claude_version: Option<String>,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InstalledConnector {
    name: String,
    transport: String,
    command: Option<String>,
    args: Vec<String>,
    url: Option<String>,
    env_keys: Vec<String>,
    header_keys: Vec<String>,
    signed_in: Option<bool>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AccountConnectors {
    config_dir: String,
    servers: Vec<InstalledConnector>,
    error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Plan {
    AddJson,
    Legacy,
}

/// One `claude` run: its arguments, and the JSON it reads on stdin.
#[derive(Debug, PartialEq)]
struct Invocation {
    args: Vec<String>,
    stdin: Option<String>,
}

fn is_valid_name(name: &str) -> bool {
    (1..=64).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn is_valid_env_name(name: &str) -> bool {
    name.chars().next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn is_valid_header_name(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn is_web_url(url: &str) -> bool {
    url::Url::parse(url).is_ok_and(|u| matches!(u.scheme(), "http" | "https") && u.host_str().is_some())
}

fn secret_names(def: &ConnectorDefinition) -> &[String] {
    match def.transport {
        Transport::Stdio => &def.env_vars,
        Transport::Http | Transport::Sse => &def.headers,
    }
}

/// The same rules as `connectorDraftError` in lib/connectors.ts.
fn validate(def: &ConnectorDefinition) -> Result<(), String> {
    if !is_valid_name(&def.name) {
        return Err("A connector name uses letters, digits, - and _ only".to_string());
    }
    match def.transport {
        Transport::Stdio => {
            if def.command.trim().is_empty() {
                return Err(format!("{} has no command", def.name));
            }
            if std::iter::once(&def.command).chain(&def.args).any(|a| a.contains(['\n', '\r', '\0'])) {
                return Err(format!("The command of {} holds a line break", def.name));
            }
        }
        Transport::Http | Transport::Sse => {
            if !is_web_url(&def.url) {
                return Err(format!("{} needs an http or https URL", def.name));
            }
        }
    }
    if def.auth == Auth::Oauth && def.transport == Transport::Stdio {
        return Err("OAuth needs an http or sse server".to_string());
    }
    let names = secret_names(def);
    if (def.auth == Auth::Secret) != !names.is_empty() {
        return Err(format!("{} lists secrets that don't match its auth", def.name));
    }
    let valid = |n: &String| match def.transport {
        Transport::Stdio => is_valid_env_name(n),
        Transport::Http | Transport::Sse => is_valid_header_name(n),
    };
    if let Some(bad) = names.iter().find(|n| !valid(n)) {
        return Err(format!("{bad} is not a valid secret name"));
    }
    Ok(())
}

fn version_parts(version: &str) -> Option<Vec<u64>> {
    let release = version.split('-').next().unwrap_or_default();
    let parts: Option<Vec<u64>> = release.split('.').map(|p| p.parse().ok()).collect();
    parts.filter(|p| p.len() >= 2)
}

/// An unknown version counts as current: a fresh install in the same sync is.
fn supports_add_json(version: Option<&str>) -> bool {
    let Some(have) = version.and_then(version_parts) else { return true };
    for (i, need) in ADD_JSON_MIN_VERSION.iter().enumerate() {
        let have = have.get(i).copied().unwrap_or(0);
        if have != *need {
            return have > *need;
        }
    }
    true
}

/// The fallback for an older Claude Code takes everything as arguments, so
/// it is refused when a secret would end up on the command line.
fn plan(def: &ConnectorDefinition, claude_version: Option<&str>) -> Result<Plan, String> {
    if supports_add_json(claude_version) {
        return Ok(Plan::AddJson);
    }
    if !secret_names(def).is_empty() {
        return Err(format!(
            "Claude Code {} is older than 2.1.327, which can take secrets without putting them on the command line. Update Claude Code, then sync again.",
            claude_version.unwrap_or("?")
        ));
    }
    Ok(Plan::Legacy)
}

/// `type` is always written: an entry with a `url` and no `type` is read as
/// stdio and fails.
fn add_json_payload(def: &ConnectorDefinition, secrets: &HashMap<String, String>) -> String {
    let mut entry = Map::new();
    entry.insert("type".into(), Value::String(def.transport.as_str().into()));
    let values: Map<String, Value> = secret_names(def)
        .iter()
        .map(|k| (k.clone(), Value::String(secrets.get(k).cloned().unwrap_or_default())))
        .collect();
    match def.transport {
        Transport::Stdio => {
            entry.insert("command".into(), Value::String(def.command.clone()));
            entry.insert("args".into(), Value::Array(def.args.iter().cloned().map(Value::String).collect()));
            if !values.is_empty() {
                entry.insert("env".into(), Value::Object(values));
            }
        }
        Transport::Http | Transport::Sse => {
            entry.insert("url".into(), Value::String(def.url.clone()));
            if !values.is_empty() {
                entry.insert("headers".into(), Value::Object(values));
            }
        }
    }
    Value::Object(entry).to_string()
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn remove_invocation(name: &str) -> Invocation {
    Invocation { args: strings(&["mcp", "remove", name, "--scope", "user"]), stdin: None }
}

fn add_invocation(def: &ConnectorDefinition, plan: Plan, secrets: &HashMap<String, String>) -> Invocation {
    match (plan, def.transport) {
        (Plan::AddJson, _) => Invocation {
            args: strings(&["mcp", "add-json", &def.name, "-", "--scope", "user"]),
            stdin: Some(add_json_payload(def, secrets)),
        },
        (Plan::Legacy, Transport::Stdio) => {
            let mut args = strings(&["mcp", "add", "--scope", "user", &def.name, "--", &def.command]);
            args.extend(def.args.iter().cloned());
            Invocation { args, stdin: None }
        }
        (Plan::Legacy, transport) => Invocation {
            args: strings(&["mcp", "add", "--scope", "user", "--transport", transport.as_str(), &def.name, &def.url]),
            stdin: None,
        },
    }
}

fn account_invocations(
    def: &ConnectorDefinition,
    replace: bool,
    plan: Plan,
    secrets: &HashMap<String, String>,
) -> Vec<Invocation> {
    let add = add_invocation(def, plan, secrets);
    if replace {
        vec![remove_invocation(&def.name), add]
    } else {
        vec![add]
    }
}

/// What the run shows as its command: the arguments only, never the stdin.
fn display(invocation: &Invocation, config_dir: &str) -> String {
    let env = profile_dir(Some(config_dir)).map(|d| format!("CLAUDE_CONFIG_DIR={} ", shell_quote(d))).unwrap_or_default();
    let args = invocation.args.iter().map(|a| shell_quote(a)).collect::<Vec<_>>().join(" ");
    let stdin = if invocation.stdin.is_some() { " < JSON on stdin" } else { "" };
    format!("{env}claude {args}{stdin}")
}

/// The remote shell may have been started from a Claude Code session too.
fn remote_script(invocation: &Invocation, config_dir: &str) -> String {
    let unset = format!("unset {} CLAUDE_CONFIG_DIR", SESSION_VARS.join(" "));
    let config = profile_dir(Some(config_dir))
        .map(|d| format!("CLAUDE_CONFIG_DIR={}; export CLAUDE_CONFIG_DIR; ", shell_quote(d)))
        .unwrap_or_default();
    let args = invocation.args.iter().map(|a| shell_quote(a)).collect::<Vec<_>>().join(" ");
    let stdin = if invocation.stdin.is_some() { "" } else { " </dev/null" };
    posix_script(&format!("{unset}; {config}claude {args}{stdin}"))
}

fn remote_process(host: &str, invocation: &Invocation, config_dir: &str) -> Command {
    ssh_exec(host, &format!("sh -c {}", shell_quote(&remote_script(invocation, config_dir))))
}

fn local_process(claude: &str, invocation: &Invocation, config_dir: &str) -> Command {
    let mut cmd = Command::new(claude);
    cmd.args(&invocation.args);
    for var in SESSION_VARS {
        cmd.env_remove(var);
    }
    match profile_dir(Some(config_dir)) {
        Some(dir) => cmd.env("CLAUDE_CONFIG_DIR", dir),
        None => cmd.env_remove("CLAUDE_CONFIG_DIR"),
    };
    hide_window(&mut cmd);
    cmd
}

/// Masks every secret value in a line of output before it leaves Rust.
fn redact(line: &str, secrets: &[&str]) -> String {
    secrets
        .iter()
        .filter(|s| !s.is_empty())
        .fold(line.to_string(), |acc, secret| acc.replace(secret, REDACTED))
}

/// Runs each account's commands in order and stops at the first failure.
/// Every line, the tail and any error are redacted.
fn run_accounts(
    accounts: &[(String, Vec<Invocation>)],
    secrets: &[&str],
    process: &dyn Fn(&Invocation, &str) -> Command,
    mut on_line: impl FnMut(&str),
) -> Result<AgentSyncOutcome, String> {
    let mut commands = Vec::new();
    let mut tail: Vec<String> = Vec::new();
    for (config_dir, invocations) in accounts {
        for invocation in invocations {
            commands.push(display(invocation, config_dir));
            let stdin = invocation.stdin.as_ref().map(|s| s.as_bytes().to_vec());
            let outcome = run_streaming(process(invocation, config_dir), stdin, CONNECTOR_TIMEOUT, |line| {
                on_line(&redact(line, secrets));
            })
            .map_err(|e| redact(&e, secrets))?;
            tail.extend(outcome.tail.iter().map(|l| redact(l, secrets)));
            if outcome.timed_out || outcome.exit_code != Some(0) {
                return Ok(AgentSyncOutcome::new(commands.join("\n"), outcome.exit_code, outcome.timed_out, &tail, TAIL_LINES));
            }
        }
    }
    Ok(AgentSyncOutcome::new(commands.join("\n"), Some(0), false, &tail, TAIL_LINES))
}

fn validate_config_dirs<'a>(host: Option<&str>, dirs: impl IntoIterator<Item = &'a String>) -> Result<(), String> {
    if host.is_some() && dirs.into_iter().any(|d| profile_dir(Some(d)).is_some_and(|d| !d.starts_with('/'))) {
        return Err("A remote account folder must be an absolute path".to_string());
    }
    Ok(())
}

/// Builds every account's commands for one sync step, from the validated
/// definition and the keychain values.
fn sync_plan(
    step: &ConnectorSyncStep,
    store: &dyn SecretStore,
) -> Result<(Vec<(String, Vec<Invocation>)>, Vec<String>), String> {
    validate(&step.connector)?;
    let plan = plan(&step.connector, step.claude_version.as_deref())?;
    let secrets = load_secrets(store, &step.connector.name, secret_names(&step.connector))?;
    let accounts = step
        .accounts
        .iter()
        .map(|a| (a.config_dir.clone(), account_invocations(&step.connector, a.replace, plan, &secrets)))
        .collect();
    Ok((accounts, secrets.into_values().collect()))
}

fn json_strings(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
        .unwrap_or_default()
}

fn json_keys(value: Option<&Value>) -> Vec<String> {
    let mut keys: Vec<String> = value.and_then(Value::as_object).map(|o| o.keys().cloned().collect()).unwrap_or_default();
    keys.sort();
    keys
}

/// Names of the servers Claude Code holds an OAuth token for, or None when
/// the file is missing or unreadable. The token itself is never kept.
fn signed_in_servers(credentials: &str) -> Option<HashSet<String>> {
    let root: Value = serde_json::from_str(credentials).ok()?;
    let entries = root.get("mcpOAuth").and_then(Value::as_object);
    Some(
        entries
            .into_iter()
            .flat_map(|o| o.values())
            .filter(|e| e.get("accessToken").and_then(Value::as_str).is_some_and(|t| !t.is_empty()))
            .filter_map(|e| e.get("serverName").and_then(Value::as_str).map(str::to_string))
            .collect(),
    )
}

/// The user-scope servers of one account: `mcpServers` at the top of its
/// .claude.json. Env and header values are dropped here, so they never reach
/// the webview.
fn parse_installed(claude_json: &str, credentials: Option<&str>) -> Result<Vec<InstalledConnector>, String> {
    if claude_json.trim().is_empty() {
        return Ok(Vec::new());
    }
    let root: Value = serde_json::from_str(claude_json).map_err(|e| format!(".claude.json is not valid JSON: {e}"))?;
    let signed_in = credentials.and_then(signed_in_servers);
    let Some(servers) = root.get("mcpServers").and_then(Value::as_object) else { return Ok(Vec::new()) };
    let mut list: Vec<InstalledConnector> = servers
        .iter()
        .map(|(name, entry)| {
            let command = entry.get("command").and_then(Value::as_str).map(str::to_string);
            let url = entry.get("url").and_then(Value::as_str).map(str::to_string);
            let transport = entry
                .get("type")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| "stdio".to_string());
            let remote = transport != "stdio";
            InstalledConnector {
                name: name.clone(),
                signed_in: if remote { signed_in.as_ref().map(|s| s.contains(name)) } else { None },
                transport,
                command,
                args: json_strings(entry.get("args")),
                url,
                env_keys: json_keys(entry.get("env")),
                header_keys: json_keys(entry.get("headers")),
            }
        })
        .collect();
    list.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(list)
}

fn account_report(config_dir: &str, claude_json: &str, credentials: Option<&str>) -> AccountConnectors {
    match parse_installed(claude_json, credentials) {
        Ok(servers) => AccountConnectors { config_dir: config_dir.to_string(), servers, error: None },
        Err(error) => AccountConnectors { config_dir: config_dir.to_string(), servers: Vec::new(), error: Some(error) },
    }
}

/// One SSH round trip: each account's .claude.json, then its credentials.
fn remote_read_script(config_dirs: &[String]) -> String {
    config_dirs
        .iter()
        .enumerate()
        .map(|(i, dir)| {
            format!(
                "printf '{m}json:{i}\\n'; {json}; printf '{m}cred:{i}\\n'; {cred}",
                m = FILE_MARKER,
                json = cat_forcing_newline(&remote_claude_json(Some(dir))),
                cred = cat_forcing_newline(&remote_credentials_path(Some(dir))),
            )
        })
        .collect::<Vec<_>>()
        .join("; ")
}

fn remote_reports(config_dirs: &[String], stdout: &str) -> Vec<AccountConnectors> {
    let files: HashMap<String, String> = split_marked(stdout).into_iter().collect();
    config_dirs
        .iter()
        .enumerate()
        .map(|(i, dir)| {
            let json = files.get(&format!("json:{i}")).map(String::as_str).unwrap_or_default();
            let cred = files.get(&format!("cred:{i}")).map(String::as_str).filter(|c| !c.trim().is_empty());
            account_report(dir, json, cred)
        })
        .collect()
}

/// The user-scope MCP servers of each Claude account on a machine. Reads the
/// files rather than `claude mcp list`, which prints text for people and
/// starts every server to check its health.
#[tauri::command]
pub async fn read_machine_connectors(
    host: Option<String>,
    config_dirs: Vec<String>,
) -> Result<Vec<AccountConnectors>, String> {
    validate_config_dirs(host.as_deref(), &config_dirs)?;
    tauri::async_runtime::spawn_blocking(move || match host {
        None => Ok(config_dirs
            .iter()
            .map(|dir| {
                let json = std::fs::read_to_string(local_claude_json(Some(dir))).unwrap_or_default();
                let cred = std::fs::read_to_string(local_credentials_path(Some(dir))).ok();
                account_report(dir, &json, cred.as_deref())
            })
            .collect()),
        Some(host) => {
            let stdout = ssh_capture(&host, &remote_read_script(&config_dirs), None)?;
            Ok(remote_reports(&config_dirs, &stdout))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn process_for(host: Option<String>) -> Result<Box<dyn Fn(&Invocation, &str) -> Command + Send>, String> {
    match host {
        Some(host) => Ok(Box::new(move |inv: &Invocation, dir: &str| remote_process(&host, inv, dir))),
        None => {
            let claude = local_agent_path("claude").ok_or("Claude Code is not installed on this machine")?;
            Ok(Box::new(move |inv: &Invocation, dir: &str| local_process(&claude, inv, dir)))
        }
    }
}

/// Installs one connector into the listed Claude accounts of this machine or
/// an SSH host. Secrets come from the keychain and reach `claude` on stdin
/// only; output lines are emitted as `agent-sync-output`, redacted.
#[tauri::command]
pub async fn run_connector_sync_step(
    app: AppHandle,
    run_id: String,
    host: Option<String>,
    step: ConnectorSyncStep,
) -> Result<AgentSyncOutcome, String> {
    if !is_safe_id(&run_id) {
        return Err("Invalid sync run id".to_string());
    }
    validate_config_dirs(host.as_deref(), step.accounts.iter().map(|a| &a.config_dir))?;
    tauri::async_runtime::spawn_blocking(move || {
        let (accounts, secrets) = sync_plan(&step, &Keychain)?;
        let secrets: Vec<&str> = secrets.iter().map(String::as_str).collect();
        let process = process_for(host)?;
        run_accounts(&accounts, &secrets, process.as_ref(), |line| {
            let _ = app.emit(SYNC_OUTPUT_EVENT, SyncOutputLine { id: &run_id, line });
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// `claude mcp remove <name> --scope user` in each listed account. It also
/// deletes the OAuth tokens Claude Code stored for it.
#[tauri::command]
pub async fn remove_connector(
    host: Option<String>,
    name: String,
    config_dirs: Vec<String>,
) -> Result<AgentSyncOutcome, String> {
    if !is_valid_name(&name) {
        return Err("A connector name uses letters, digits, - and _ only".to_string());
    }
    validate_config_dirs(host.as_deref(), &config_dirs)?;
    tauri::async_runtime::spawn_blocking(move || {
        let accounts: Vec<(String, Vec<Invocation>)> =
            config_dirs.into_iter().map(|dir| (dir, vec![remove_invocation(&name)])).collect();
        let process = process_for(host)?;
        run_accounts(&accounts, &[], process.as_ref(), |_| {})
    })
    .await
    .map_err(|e| e.to_string())?
}

fn validate_secret_key(connector: &str, key: &str) -> Result<(), String> {
    if !is_valid_name(connector) || !(is_valid_env_name(key) || is_valid_header_name(key)) {
        return Err("Invalid connector or secret name".to_string());
    }
    Ok(())
}

#[tauri::command]
pub async fn set_connector_secret(connector: String, key: String, value: String) -> Result<(), String> {
    validate_secret_key(&connector, &key)?;
    tauri::async_runtime::spawn_blocking(move || Keychain.set(&connector, &key, &value))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn delete_connector_secret(connector: String, key: String) -> Result<(), String> {
    validate_secret_key(&connector, &key)?;
    tauri::async_runtime::spawn_blocking(move || Keychain.delete(&connector, &key))
        .await
        .map_err(|e| e.to_string())?
}

/// Whether the keychain holds each named secret. Never returns a value.
#[tauri::command]
pub async fn connector_secrets_status(connector: String, keys: Vec<String>) -> Result<Vec<bool>, String> {
    for key in &keys {
        validate_secret_key(&connector, key)?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        keys.iter().map(|key| Keychain.get(&connector, key).map(|v| v.is_some())).collect()
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::connector_secrets::tests::MemoryStore;
    use serde_json::json;

    const TOKEN: &str = "ghp_SuperSecret123";

    fn github() -> ConnectorDefinition {
        ConnectorDefinition {
            name: "github".into(),
            transport: Transport::Stdio,
            command: "npx".into(),
            args: vec!["-y".into(), "@modelcontextprotocol/server-github".into()],
            url: String::new(),
            env_vars: vec!["GITHUB_TOKEN".into()],
            headers: vec![],
            auth: Auth::Secret,
        }
    }

    fn sentry() -> ConnectorDefinition {
        ConnectorDefinition {
            name: "sentry".into(),
            transport: Transport::Http,
            command: String::new(),
            args: vec![],
            url: "https://mcp.sentry.dev/mcp".into(),
            env_vars: vec![],
            headers: vec![],
            auth: Auth::Oauth,
        }
    }

    fn step(connector: ConnectorDefinition, version: Option<&str>, accounts: &[(&str, bool)]) -> ConnectorSyncStep {
        ConnectorSyncStep {
            connector,
            accounts: accounts.iter().map(|(d, r)| AccountTarget { config_dir: d.to_string(), replace: *r }).collect(),
            claude_version: version.map(str::to_string),
        }
    }

    fn secrets() -> HashMap<String, String> {
        HashMap::from([("GITHUB_TOKEN".to_string(), TOKEN.to_string())])
    }

    #[test]
    fn validate_accepts_catalog_entries_and_refuses_bad_input() {
        assert!(validate(&github()).is_ok());
        assert!(validate(&sentry()).is_ok());
        assert!(validate(&ConnectorDefinition { name: "a b".into(), ..github() }).is_err());
        assert!(validate(&ConnectorDefinition { name: "$(id)".into(), ..github() }).is_err());
        assert!(validate(&ConnectorDefinition { command: " ".into(), ..github() }).is_err());
        assert!(validate(&ConnectorDefinition { args: vec!["a\nb".into()], ..github() }).is_err());
        assert!(validate(&ConnectorDefinition { url: "file:///etc/passwd".into(), ..sentry() }).is_err());
        assert!(validate(&ConnectorDefinition { auth: Auth::Oauth, ..github() }).is_err());
        assert!(validate(&ConnectorDefinition { auth: Auth::None, ..github() }).is_err());
        assert!(validate(&ConnectorDefinition { env_vars: vec!["A=B".into()], ..github() }).is_err());
        assert!(validate(&ConnectorDefinition { headers: vec!["X Y".into()], auth: Auth::Secret, ..sentry() }).is_err());
    }

    #[test]
    fn add_json_needs_2_1_327() {
        assert!(supports_add_json(Some("2.1.327")));
        assert!(supports_add_json(Some("2.1.400")));
        assert!(supports_add_json(Some("2.2.0")));
        assert!(supports_add_json(Some("3.0")));
        assert!(!supports_add_json(Some("2.1.40")));
        assert!(!supports_add_json(Some("1.99.999")));
        assert!(supports_add_json(None));
        assert!(supports_add_json(Some("garbage")));
    }

    #[test]
    fn the_fallback_is_refused_when_a_secret_would_be_an_argument() {
        assert_eq!(plan(&github(), Some("2.1.400")), Ok(Plan::AddJson));
        assert_eq!(plan(&sentry(), Some("2.1.40")), Ok(Plan::Legacy));
        assert!(plan(&github(), Some("2.1.40")).unwrap_err().contains("Update Claude Code"));
    }

    #[test]
    fn add_json_payload_always_writes_the_type() {
        let stdio: Value = serde_json::from_str(&add_json_payload(&github(), &secrets())).unwrap();
        assert_eq!(
            stdio,
            json!({ "type": "stdio", "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"], "env": { "GITHUB_TOKEN": TOKEN } })
        );
        let http: Value = serde_json::from_str(&add_json_payload(&sentry(), &HashMap::new())).unwrap();
        assert_eq!(http, json!({ "type": "http", "url": "https://mcp.sentry.dev/mcp" }));
        let headers = ConnectorDefinition { headers: vec!["Authorization".into()], auth: Auth::Secret, ..sentry() };
        let auth = HashMap::from([("Authorization".to_string(), "Bearer x".to_string())]);
        let sse: Value =
            serde_json::from_str(&add_json_payload(&ConnectorDefinition { transport: Transport::Sse, ..headers }, &auth)).unwrap();
        assert_eq!(sse, json!({ "type": "sse", "url": "https://mcp.sentry.dev/mcp", "headers": { "Authorization": "Bearer x" } }));
    }

    #[test]
    fn invocations_follow_the_cli() {
        assert_eq!(
            account_invocations(&github(), false, Plan::AddJson, &secrets())[0].args,
            vec!["mcp", "add-json", "github", "-", "--scope", "user"]
        );
        let replaced = account_invocations(&sentry(), true, Plan::Legacy, &HashMap::new());
        assert_eq!(replaced[0], Invocation { args: strings(&["mcp", "remove", "sentry", "--scope", "user"]), stdin: None });
        assert_eq!(
            replaced[1].args,
            vec!["mcp", "add", "--scope", "user", "--transport", "http", "sentry", "https://mcp.sentry.dev/mcp"]
        );
        let playwright = ConnectorDefinition {
            name: "playwright".into(),
            args: vec!["@playwright/mcp@latest".into()],
            env_vars: vec![],
            auth: Auth::None,
            ..github()
        };
        assert_eq!(
            account_invocations(&playwright, false, Plan::Legacy, &HashMap::new())[0].args,
            vec!["mcp", "add", "--scope", "user", "playwright", "--", "npx", "@playwright/mcp@latest"]
        );
    }

    #[test]
    fn secrets_never_appear_in_arguments_or_shown_commands() {
        let (accounts, _) =
            sync_plan(&step(github(), Some("2.1.400"), &[("", true), ("/home/u/work", false)]), &MemoryStore::with(&[("github", "GITHUB_TOKEN", TOKEN)]))
                .unwrap();
        for (dir, invocations) in &accounts {
            for invocation in invocations {
                assert!(invocation.args.iter().all(|a| !a.contains(TOKEN)));
                assert!(!display(invocation, dir).contains(TOKEN));
                assert!(!remote_script(invocation, dir).contains(TOKEN));
                let cmd = remote_process("forge", invocation, dir);
                assert!(cmd.get_args().all(|a| !a.to_string_lossy().contains(TOKEN)));
            }
        }
        assert!(accounts[0].1[1].stdin.as_deref().unwrap().contains(TOKEN));
    }

    #[test]
    fn a_missing_secret_stops_the_step_before_anything_runs() {
        let err = sync_plan(&step(github(), None, &[("", false)]), &MemoryStore::default()).unwrap_err();
        assert!(err.contains("GITHUB_TOKEN of github is not in the keychain"));
    }

    #[test]
    fn display_names_the_account_and_hides_stdin() {
        let inv = add_invocation(&github(), Plan::AddJson, &secrets());
        assert_eq!(display(&inv, ""), "claude 'mcp' 'add-json' 'github' '-' '--scope' 'user' < JSON on stdin");
        assert_eq!(
            display(&remove_invocation("github"), "/home/u/work"),
            "CLAUDE_CONFIG_DIR='/home/u/work' claude 'mcp' 'remove' 'github' '--scope' 'user'"
        );
    }

    #[test]
    fn the_remote_script_leaves_the_claude_session_and_picks_the_account() {
        let inv = add_invocation(&github(), Plan::AddJson, &secrets());
        let script = remote_script(&inv, "/home/u/work");
        assert!(script.contains("unset CLAUDECODE CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_SSE_PORT CLAUDE_CONFIG_DIR;"));
        assert!(script.contains("CLAUDE_CONFIG_DIR='/home/u/work'; export CLAUDE_CONFIG_DIR; claude 'mcp' 'add-json'"));
        assert!(script.starts_with("PATH=\"$HOME/.local/bin"));
        assert!(!remote_script(&inv, "").contains("export CLAUDE_CONFIG_DIR"));
        assert!(remote_script(&remove_invocation("github"), "").ends_with("--scope' 'user' </dev/null"));
    }

    #[test]
    fn the_local_process_drops_session_vars_and_sets_the_account() {
        let inv = remove_invocation("github");
        let cmd = local_process("/opt/claude", &inv, "/home/u/work");
        let envs: HashMap<String, Option<String>> = cmd
            .get_envs()
            .map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned())))
            .collect();
        assert_eq!(envs["CLAUDECODE"], None);
        assert_eq!(envs["CLAUDE_CODE_ENTRYPOINT"], None);
        assert_eq!(envs["CLAUDE_CONFIG_DIR"], Some("/home/u/work".to_string()));
        let default = local_process("/opt/claude", &inv, "");
        assert!(default.get_envs().any(|(k, v)| k == "CLAUDE_CONFIG_DIR" && v.is_none()));
    }

    #[test]
    fn redact_masks_every_secret() {
        assert_eq!(redact(&format!("env {TOKEN} and {TOKEN}"), &[TOKEN]), "env •••• and ••••");
        assert_eq!(redact("nothing", &[""]), "nothing");
    }

    #[cfg(unix)]
    #[test]
    fn run_accounts_never_emits_a_secret_even_when_claude_echoes_it() {
        let (accounts, values) =
            sync_plan(&step(github(), None, &[("", true), ("/w", false)]), &MemoryStore::with(&[("github", "GITHUB_TOKEN", TOKEN)]))
                .unwrap();
        let secrets: Vec<&str> = values.iter().map(String::as_str).collect();
        let fake = |inv: &Invocation, dir: &str| {
            let mut cmd = Command::new("sh");
            cmd.arg("-c").arg(format!("echo \"{} in [{dir}]\"; cat; echo", inv.args.join(" ")));
            cmd
        };
        let mut lines = Vec::new();
        let outcome = run_accounts(&accounts, &secrets, &fake, |l| lines.push(l.to_string())).unwrap();
        assert_eq!(outcome.exit_code(), Some(0));
        assert!(lines.iter().any(|l| l.contains("\"GITHUB_TOKEN\":\"••••\"")));
        assert!(lines.iter().all(|l| !l.contains(TOKEN)));
        assert!(!outcome.output().contains(TOKEN));
        assert!(!outcome.command().contains(TOKEN));
        assert_eq!(outcome.command().lines().count(), 3);
    }

    #[cfg(unix)]
    #[test]
    fn run_accounts_stops_at_the_first_failure() {
        let accounts = vec![
            ("".to_string(), vec![remove_invocation("a")]),
            ("/w".to_string(), vec![remove_invocation("a")]),
        ];
        let fail = |_: &Invocation, _: &str| {
            let mut cmd = Command::new("sh");
            cmd.arg("-c").arg("echo 'No MCP server found'; exit 1");
            cmd
        };
        let outcome = run_accounts(&accounts, &[], &fail, |_| {}).unwrap();
        assert_eq!(outcome.exit_code(), Some(1));
        assert_eq!(outcome.command().lines().count(), 1);
        assert_eq!(outcome.output(), "No MCP server found");
    }

    #[test]
    fn parse_installed_reads_user_scope_servers_without_values() {
        let claude_json = json!({
            "oauthAccount": { "emailAddress": "x@y.z" },
            "mcpServers": {
                "github": { "type": "stdio", "command": "npx", "args": ["-y", "gh"], "env": { "GITHUB_TOKEN": TOKEN } },
                "sentry": { "type": "http", "url": "https://mcp.sentry.dev/mcp" },
                "legacy": { "command": "node", "args": ["s.js"] },
                "api": { "type": "http", "url": "https://api.dev/mcp", "headers": { "Authorization": "Bearer abc" } }
            },
            "projects": { "/p": { "mcpServers": { "local-only": { "command": "x" } } } }
        })
        .to_string();
        let credentials = json!({
            "claudeAiOauth": { "accessToken": "sk-ant" },
            "mcpOAuth": { "sentry|abc": { "serverName": "sentry", "accessToken": "tok" }, "api|d": { "serverName": "api", "accessToken": "" } }
        })
        .to_string();
        let servers = parse_installed(&claude_json, Some(&credentials)).unwrap();
        assert_eq!(servers.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), vec!["api", "github", "legacy", "sentry"]);
        let by = |n: &str| servers.iter().find(|s| s.name == n).unwrap().clone();
        assert_eq!(by("github").env_keys, vec!["GITHUB_TOKEN"]);
        assert_eq!(by("github").signed_in, None);
        assert_eq!(by("legacy").transport, "stdio");
        assert_eq!(by("sentry").signed_in, Some(true));
        assert_eq!(by("api").signed_in, Some(false));
        assert_eq!(by("api").header_keys, vec!["Authorization"]);
        let serialized = serde_json::to_string(&servers).unwrap();
        assert!(!serialized.contains(TOKEN));
        assert!(!serialized.contains("Bearer abc"));
        assert!(!serialized.contains("tok"));
    }

    #[test]
    fn parse_installed_without_credentials_leaves_sign_in_unknown() {
        let claude_json = json!({ "mcpServers": { "sentry": { "type": "http", "url": "https://x.dev" } } }).to_string();
        assert_eq!(parse_installed(&claude_json, None).unwrap()[0].signed_in, None);
        assert_eq!(parse_installed(&claude_json, Some("not json")).unwrap()[0].signed_in, None);
        assert_eq!(parse_installed(&claude_json, Some("{}")).unwrap()[0].signed_in, Some(false));
    }

    #[test]
    fn parse_installed_handles_a_missing_or_broken_file() {
        assert_eq!(parse_installed("", None), Ok(vec![]));
        assert_eq!(parse_installed("{}", None), Ok(vec![]));
        assert!(parse_installed("{oops", None).is_err());
        let report = account_report("/w", "{oops", None);
        assert!(report.error.is_some());
        assert!(report.servers.is_empty());
    }

    #[test]
    fn remote_reports_split_each_account_files() {
        let dirs = vec!["".to_string(), "/home/u/work".to_string()];
        let script = remote_read_script(&dirs);
        assert!(script.contains("cat ~/.claude.json"));
        assert!(script.contains("cat '/home/u/work/.claude.json'"));
        let stdout = format!(
            "{m}json:0\n{{\"mcpServers\":{{\"a\":{{\"type\":\"http\",\"url\":\"https://a.dev\"}}}}}}\n{m}cred:0\n\n{m}json:1\n\n{m}cred:1\n{{\"mcpOAuth\":{{}}}}\n",
            m = FILE_MARKER
        );
        let reports = remote_reports(&dirs, &stdout);
        assert_eq!(reports[0].servers[0].name, "a");
        assert_eq!(reports[0].servers[0].signed_in, None);
        assert_eq!(reports[1].config_dir, "/home/u/work");
        assert!(reports[1].servers.is_empty());
    }

    #[test]
    fn remote_account_folders_must_be_absolute() {
        assert!(validate_config_dirs(Some("forge"), &["~/w".to_string()]).is_err());
        assert!(validate_config_dirs(Some("forge"), &["".to_string(), "/w".to_string()]).is_ok());
        assert!(validate_config_dirs(None, &["C:\\w".to_string()]).is_ok());
    }

    #[test]
    fn secret_keys_are_validated_before_the_keychain() {
        assert!(validate_secret_key("github", "GITHUB_TOKEN").is_ok());
        assert!(validate_secret_key("github", "Authorization").is_ok());
        assert!(validate_secret_key("../x", "A").is_err());
        assert!(validate_secret_key("github", "A/B").is_err());
    }
}
