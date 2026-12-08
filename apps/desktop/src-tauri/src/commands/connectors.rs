use crate::commands::agent_sync::{
    check_run_id, is_local_absolute_dir, is_remote_absolute_dir, read_if_exists, remote_read_command, remote_step_process, run_streaming, AgentSyncOutcome, StreamOutcome,
    SyncOutputLine, RELATIVE_ACCOUNT_FOLDER, REMOTE_OVERRUN, SYNC_OUTPUT_EVENT,
};
use crate::commands::agents::{hide_window, local_agent_path};
use crate::commands::claude_config_dir::{
    local_claude_json, local_credentials_path, profile_dir, remote_claude_json, remote_credentials_path,
};
use crate::commands::connector_secrets::{
    delete_secret, load_secrets, secret_status, store_secret, Keychain, SecretStatus, SecretStore,
};
use crate::commands::ssh::{
    ensure_registered_host, shell_quote, ssh_error_message, ssh_exec_opts, HostCheck, SERVER_ALIVE_OPTS,
};
use crate::commands::ssh_connection_test::run_with_timeout;
use crate::commands::usage::{cat_forcing_newline, split_marked, ssh_capture, FILE_MARKER};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// `claude mcp add-json <name> -` (the JSON on stdin) first shipped here.
const ADD_JSON_MIN_VERSION: [u64; 3] = [2, 1, 327];
#[cfg(not(test))]
const CONNECTOR_TIMEOUT: Duration = Duration::from_secs(2 * 60);
/// Tests that run into the timeout wait it out.
#[cfg(test)]
const CONNECTOR_TIMEOUT: Duration = Duration::from_secs(10);
/// The read of an account's entry before an add and after a failure.
const REMOTE_READ_TIMEOUT: Duration = Duration::from_secs(30);
const TAIL_LINES: usize = 40;
const REDACTED: &str = "••••";
/// A shorter value read back from an entry (a "1" in DEBUG=1) is not masked:
/// it would garble the output and is unlikely to be a secret.
const MIN_BACKED_UP_LEN: usize = 4;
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

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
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

#[derive(Debug, PartialEq)]
struct Restore {
    name: String,
    invocation: Invocation,
    /// The step's secrets, plus the credentials found in the entry's
    /// command, arguments and URL, those of the command as it spells them
    /// (`a"b` for `ab`), and each line of one that spans lines, as output
    /// is masked line by line; all of which its command and output may show.
    redacted: Vec<String>,
    /// Found credentials too short to mask inside other words: the `x` of
    /// `TOKEN=x` would garble "already exists".
    whole_words: Vec<String>,
}

impl Restore {
    fn mask(&self, line: &str) -> String {
        redact_whole_words(&redact(line, &self.redacted), &self.whole_words)
    }
}

/// One account's commands, in order.
#[derive(Debug, PartialEq)]
struct AccountRun {
    target: AccountTarget,
    invocations: Vec<Invocation>,
    restore: Option<Restore>,
}

/// A step's result. `failedAccounts` lists the accounts to run again, each
/// with `replace` as its entry now stands; `error` is why a command couldn't
/// start, when one couldn't.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorOutcome {
    #[serde(flatten)]
    outcome: AgentSyncOutcome,
    failed_accounts: Vec<AccountTarget>,
    error: Option<String>,
}

/// Reads an account's entry for the connector from its .claude.json.
type EntryReader<'a> = dyn Fn(&str) -> Result<Option<Value>, String> + 'a;

struct Failure {
    exit_code: Option<i32>,
    timed_out: bool,
    error: Option<String>,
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

/// What a stored secret is bound to: the server it may be sent to. http and
/// sse share the URL form, as `sameTarget` in lib/connectors.ts does, so
/// switching between them keeps the secrets. Argument order matters.
fn target_fingerprint(def: &ConnectorDefinition) -> String {
    let parts: Vec<&str> = match def.transport {
        Transport::Stdio => ["stdio", def.command.as_str()].into_iter().chain(def.args.iter().map(String::as_str)).collect(),
        Transport::Http | Transport::Sse => vec!["url", def.url.as_str()],
    };
    let digest = Sha256::digest(serde_json::to_string(&parts).unwrap_or_default().as_bytes());
    digest.iter().map(|b| format!("{b:02x}")).collect()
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

fn add_json_invocation(name: &str, json: String) -> Invocation {
    Invocation { args: strings(&["mcp", "add-json", name, "-", "--scope", "user"]), stdin: Some(json) }
}

fn add_invocation(def: &ConnectorDefinition, plan: Plan, secrets: &HashMap<String, String>) -> Invocation {
    match (plan, def.transport) {
        (Plan::AddJson, _) => add_json_invocation(&def.name, add_json_payload(def, secrets)),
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
    format!("{unset}; {config}claude {args}{stdin}")
}

fn remote_process(host: &str, invocation: &Invocation, config_dir: &str) -> Command {
    remote_step_process(host, &remote_script(invocation, config_dir), CONNECTOR_TIMEOUT)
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

/// What to mask, longest first so a value that holds another is masked whole.
/// Keychain secrets are kept whatever their length.
fn redaction_list(keychain: impl IntoIterator<Item = String>, backed_up: impl IntoIterator<Item = String>) -> Vec<String> {
    let backed_up = backed_up.into_iter().filter(|v| v.chars().count() >= MIN_BACKED_UP_LEN);
    let mut list: Vec<String> = keychain.into_iter().chain(backed_up).filter(|v| !v.is_empty()).collect();
    list.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
    list.dedup();
    list
}

/// A value as it reads inside JSON, where `"` and `\` are escaped.
fn json_escaped(value: &str) -> String {
    let quoted = serde_json::to_string(value).unwrap_or_default();
    quoted[1..quoted.len() - 1].to_string()
}

/// Masks every secret value in a line of output before it leaves Rust, both
/// as typed and as it reads inside JSON. `secrets` comes from
/// `redaction_list`.
fn redact(line: &str, secrets: &[String]) -> String {
    secrets.iter().fold(line.to_string(), |acc, secret| {
        let escaped = json_escaped(secret);
        let acc = if escaped != *secret { acc.replace(&escaped, REDACTED) } else { acc };
        acc.replace(secret.as_str(), REDACTED)
    })
}

fn is_word_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

fn replace_whole_word(text: &str, word: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for (at, _) in text.match_indices(word) {
        let end = at + word.len();
        let alone = !text[..at].chars().next_back().is_some_and(is_word_char)
            && !text[end..].chars().next().is_some_and(is_word_char);
        if alone {
            out.push_str(&text[last..at]);
            out.push_str(REDACTED);
            last = end;
        }
    }
    out.push_str(&text[last..]);
    out
}

/// Masks each of `words` where it stands alone, as typed and inside JSON,
/// but not where it is part of a longer word.
fn redact_whole_words(line: &str, words: &[String]) -> String {
    words.iter().filter(|w| !w.is_empty()).fold(line.to_string(), |acc, word| {
        let escaped = json_escaped(word);
        let acc = if escaped != *word { replace_whole_word(&acc, &escaped) } else { acc };
        replace_whole_word(&acc, word)
    })
}

fn succeeded(outcome: &StreamOutcome) -> bool {
    !outcome.timed_out && outcome.exit_code == Some(0)
}

fn failure(result: &Result<StreamOutcome, String>) -> Option<Failure> {
    match result {
        Ok(outcome) if succeeded(outcome) => None,
        Ok(outcome) => Some(Failure { exit_code: outcome.exit_code, timed_out: outcome.timed_out, error: None }),
        Err(e) => Some(Failure { exit_code: None, timed_out: false, error: Some(e.clone()) }),
    }
}

fn run_invocation(
    invocation: &Invocation,
    config_dir: &str,
    mask: &dyn Fn(&str) -> String,
    process: &dyn Fn(&Invocation, &str) -> Command,
    on_line: &mut dyn FnMut(&str),
    commands: &mut Vec<String>,
    tail: &mut Vec<String>,
) -> Result<StreamOutcome, String> {
    commands.push(mask(&display(invocation, config_dir)));
    let stdin = invocation.stdin.as_ref().map(|s| s.as_bytes().to_vec());
    let result = run_streaming(process(invocation, config_dir), stdin, CONNECTOR_TIMEOUT, |line| {
        on_line(&mask(line));
    });
    record_result(result, mask, on_line, tail)
}

/// Adds the redacted tail to `tail`; an error starting the command is added
/// to the output too, and is returned redacted.
fn record_result(
    result: Result<StreamOutcome, String>,
    mask: &dyn Fn(&str) -> String,
    on_line: &mut dyn FnMut(&str),
    tail: &mut Vec<String>,
) -> Result<StreamOutcome, String> {
    match result {
        Ok(outcome) => {
            tail.extend(outcome.tail.iter().map(|l| mask(l)));
            Ok(outcome)
        }
        Err(e) => {
            let e = mask(&e);
            on_line(&e);
            tail.push(e.clone());
            Err(e)
        }
    }
}

fn says_already_exists(result: &Result<StreamOutcome, String>) -> bool {
    result.as_ref().is_ok_and(|o| o.tail.iter().any(|line| line.contains("already exists")))
}

fn restore_note(name: &str, restored: &Result<StreamOutcome, String>, present: bool) -> String {
    let (why, outcome) = match restored {
        Ok(r) if succeeded(r) => return "Restored the entry that was there before.".to_string(),
        Ok(r) if r.timed_out => ("it timed out".to_string(), "didn't finish"),
        Ok(r) => (format!("exit code {}", r.exit_code.map_or("unknown".to_string(), |c| c.to_string())), "didn't finish"),
        Err(e) => (e.trim_end_matches('.').to_string(), "couldn't start"),
    };
    if present {
        format!(
            "The restore {outcome} ({why}). An entry named {name} is there now, but it may not be the one that was there before; review it before syncing again."
        )
    } else {
        format!("Couldn't restore the entry that was there before: {why}.")
    }
}

/// When a replace removed the old entry and the new one then failed, the old
/// entry is added back, after `after_timeout` when the add timed out: a
/// remote add may outlive the local timeout, and two `claude` runs writing
/// the same .claude.json could lose one's write. On a failure, also says
/// whether the account still has an entry under the name, as `current`
/// reads it now: a command that timed out may still have written it. When
/// there is no `current`, or it can't read the entry, the outcome guesses: a
/// restore that worked, or any add that found the entry "already exists",
/// counts as present, and a replace with nothing backed up (the entry went
/// away since the drift was read) does not, so a retry adds rather than
/// removes.
fn run_account(
    account: &AccountRun,
    secrets: &[String],
    process: &dyn Fn(&Invocation, &str) -> Command,
    current: Option<&EntryReader>,
    after_timeout: Duration,
    on_line: &mut dyn FnMut(&str),
    commands: &mut Vec<String>,
    tail: &mut Vec<String>,
) -> Option<(Failure, bool)> {
    let dir = account.target.config_dir.as_str();
    let mask = |line: &str| redact(line, secrets);
    for (i, invocation) in account.invocations.iter().enumerate() {
        let result = run_invocation(invocation, dir, &mask, process, on_line, commands, tail);
        let Some(failed) = failure(&result) else { continue };
        let removed = account.target.replace && i > 0;
        let restore = account.restore.as_ref().filter(|_| removed);
        if restore.is_some() && failed.timed_out && !after_timeout.is_zero() {
            let wait = format!(
                "Waiting {} s for the timed-out add to stop on the host before restoring the entry that was there before.",
                after_timeout.as_secs()
            );
            on_line(&wait);
            tail.push(wait);
            std::thread::sleep(after_timeout);
        }
        let restored = restore
            .map(|r| (r, run_invocation(&r.invocation, dir, &|line| r.mask(line), process, on_line, commands, tail)));
        let guessed = says_already_exists(&result)
            || match &restored {
                Some((_, r)) => failure(r).is_none() || says_already_exists(r),
                None => !removed && account.target.replace && account.restore.is_some(),
            };
        let present = current.and_then(|read| read(dir).ok()).map_or(guessed, |entry| entry.is_some());
        if let Some((restore, r)) = &restored {
            let note = restore_note(&restore.name, r, present);
            on_line(&note);
            tail.push(note);
        }
        return Some((failed, present));
    }
    None
}

/// Runs every account, even after one fails: each has its own .claude.json,
/// so a failure in one says nothing of the next, and the outcome lists the
/// failed ones for a retry to reach only them. The exit code is the first
/// failure's. Every line, command, the tail and any error are redacted.
fn run_accounts(
    accounts: &[AccountRun],
    secrets: &[String],
    process: &dyn Fn(&Invocation, &str) -> Command,
    current: Option<&EntryReader>,
    after_timeout: Duration,
    mut on_line: impl FnMut(&str),
) -> ConnectorOutcome {
    let mut commands = Vec::new();
    let mut tail: Vec<String> = Vec::new();
    let mut first: Option<Failure> = None;
    let mut failed_accounts = Vec::new();
    for account in accounts {
        if let Some((failed, still_there)) = run_account(account, secrets, process, current, after_timeout, &mut on_line, &mut commands, &mut tail) {
            failed_accounts.push(AccountTarget { config_dir: account.target.config_dir.clone(), replace: still_there });
            first.get_or_insert(failed);
        }
    }
    let (exit_code, timed_out, error) = first.map_or((Some(0), false, None), |f| (f.exit_code, f.timed_out, f.error));
    ConnectorOutcome {
        outcome: AgentSyncOutcome::new(commands.join("\n"), exit_code, timed_out, &tail, TAIL_LINES),
        failed_accounts,
        error,
    }
}

fn validate_config_dirs<'a>(host: Option<&str>, dirs: impl IntoIterator<Item = &'a String>) -> Result<(), String> {
    let absolute = |dir: &str| if host.is_some() { is_remote_absolute_dir(dir) } else { is_local_absolute_dir(dir) };
    if dirs.into_iter().any(|d| profile_dir(Some(d)).is_some_and(|d| !absolute(d))) {
        return Err(RELATIVE_ACCOUNT_FOLDER.to_string());
    }
    Ok(())
}

/// The checks every connector command makes on the machine and its accounts
/// before it reads or runs anything.
fn check_machine_accounts<'a>(
    check_host: HostCheck,
    host: Option<&str>,
    dirs: impl IntoIterator<Item = &'a String>,
) -> Result<(), String> {
    check_host(host)?;
    validate_config_dirs(host, dirs)
}

fn check_sync_step_inputs(
    check_host: HostCheck,
    run_id: &str,
    host: Option<&str>,
    step: &ConnectorSyncStep,
) -> Result<(), String> {
    check_run_id(run_id)?;
    check_machine_accounts(check_host, host, step.accounts.iter().map(|a| &a.config_dir))
}

fn check_removal_inputs(check_host: HostCheck, host: Option<&str>, name: &str, dirs: &[String]) -> Result<(), String> {
    if !is_valid_name(name) {
        return Err("A connector name uses letters, digits, - and _ only".to_string());
    }
    check_machine_accounts(check_host, host, dirs)
}

/// The entry `name` has under the top-level `mcpServers` of a .claude.json.
fn existing_entry(claude_json: &str, name: &str) -> Result<Option<Value>, String> {
    if claude_json.trim().is_empty() {
        return Ok(None);
    }
    let root: Value = serde_json::from_str(claude_json).map_err(|e| format!(".claude.json is not valid JSON: {e}"))?;
    Ok(root.get("mcpServers").and_then(|s| s.get(name)).cloned())
}

/// The env and header values of an entry: what its JSON may carry as secrets.
fn entry_values(entry: &Value) -> Vec<String> {
    ["env", "headers"]
        .iter()
        .filter_map(|key| entry.get(key).and_then(Value::as_object))
        .flat_map(|o| o.values().filter_map(Value::as_str).map(str::to_string))
        .collect()
}

fn has_values(entry: &Value) -> bool {
    ["env", "headers"].iter().any(|key| entry.get(key).and_then(Value::as_object).is_some_and(|o| !o.is_empty()))
}

fn backed_up_definition(name: &str, entry: &Value) -> Option<ConnectorDefinition> {
    let transport = match entry.get("type").and_then(Value::as_str).unwrap_or("stdio") {
        "stdio" => Transport::Stdio,
        "http" => Transport::Http,
        "sse" => Transport::Sse,
        _ => return None,
    };
    let text = |key: &str| entry.get(key).and_then(Value::as_str).map(str::to_string);
    let (command, url) = match transport {
        Transport::Stdio => (text("command")?, String::new()),
        Transport::Http | Transport::Sse => (String::new(), text("url")?),
    };
    Some(ConnectorDefinition {
        name: name.to_string(),
        transport,
        command,
        args: json_strings(entry.get("args")),
        url,
        env_vars: Vec::new(),
        headers: Vec::new(),
        auth: Auth::None,
    })
}

/// Puts the entry back with the same plan as the add: an older Claude Code
/// has no add-json, and its `mcp add` takes everything as arguments, so a
/// replace whose entry has env or header values, or a credential in its
/// command, arguments or URL, is refused before anything runs.
fn restore_for(step: &ConnectorSyncStep, entry: Value, plan: Plan, redacted: &[String]) -> Result<Restore, String> {
    let name = &step.connector.name;
    let (mut credentials, mut written) = (Vec::new(), Vec::new());
    mask_command_into(entry.get("command").and_then(Value::as_str).unwrap_or_default(), &mut credentials, &mut written);
    mask_args_into(&json_strings(entry.get("args")), &mut credentials);
    mask_url_into(entry.get("url").and_then(Value::as_str).unwrap_or_default(), &mut credentials);
    let invocation = match plan {
        Plan::AddJson => add_json_invocation(name, entry.to_string()),
        Plan::Legacy => {
            let refused = |why: &str| {
                format!(
                    "{name} can't be updated with Claude Code {}: the entry there now {why}, which it couldn't put back should the update fail. Update Claude Code, then sync again.",
                    step.claude_version.as_deref().unwrap_or("?")
                )
            };
            if has_values(&entry) {
                return Err(refused("has env or header values"));
            }
            if !credentials.is_empty() {
                return Err(refused("has a credential in its command, arguments or URL"));
            }
            let def = backed_up_definition(name, &entry).ok_or_else(|| refused("is of a kind Atelier doesn't manage"))?;
            add_invocation(&def, Plan::Legacy, &HashMap::new())
        }
    };
    let lines: Vec<String> = credentials
        .iter()
        .chain(&written)
        .filter(|value| value.contains('\n'))
        .flat_map(|value| value.lines().filter(|line| !line.is_empty()).map(str::to_string))
        .collect();
    let (whole_words, credentials): (Vec<String>, Vec<String>) =
        credentials.into_iter().chain(written).chain(lines).partition(|c| c.chars().count() < MIN_BACKED_UP_LEN);
    Ok(Restore {
        name: name.clone(),
        invocation,
        redacted: redaction_list(redacted.iter().cloned().chain(credentials), []),
        whole_words,
    })
}

/// Builds every account's commands for one sync step, from the validated
/// definition and the keychain values. `backup` reads an account's current
/// entry, which a replace keeps to restore. The returned values are every
/// secret to redact, the backed-up ones included.
fn sync_plan(
    step: &ConnectorSyncStep,
    store: &dyn SecretStore,
    backup: &EntryReader,
) -> Result<(Vec<AccountRun>, Vec<String>), String> {
    validate(&step.connector)?;
    let plan = plan(&step.connector, step.claude_version.as_deref())?;
    let secrets =
        load_secrets(store, &step.connector.name, secret_names(&step.connector), &target_fingerprint(&step.connector))?;
    let backups = step
        .accounts
        .iter()
        .map(|a| if a.replace { backup(&a.config_dir) } else { Ok(None) })
        .collect::<Result<Vec<_>, String>>()?;
    let redacted = redaction_list(secrets.values().cloned(), backups.iter().flatten().flat_map(entry_values));
    let accounts = step
        .accounts
        .iter()
        .zip(backups)
        .map(|(account, previous)| {
            Ok(AccountRun {
                target: account.clone(),
                invocations: account_invocations(&step.connector, account.replace, plan, &secrets),
                restore: previous.map(|entry| restore_for(step, entry, plan, &redacted)).transpose()?,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok((accounts, redacted))
}

fn read_claude_json(host: Option<&str>, config_dir: &str) -> Result<String, String> {
    match host {
        None => {
            let path = local_claude_json(Some(config_dir));
            read_if_exists(&path).map_err(|e| format!("Couldn't read {}: {e}", path.display()))
        }
        Some(host) => {
            let read = remote_read_command(&remote_claude_json(Some(config_dir)));
            let opts = [&["-o", "BatchMode=yes"], SERVER_ALIVE_OPTS.as_slice()].concat();
            bounded_read(ssh_exec_opts(host, &read, &opts), REMOTE_READ_TIMEOUT)
        }
    }
}

/// ServerAlive ends a dead connection, but not a remote read that hangs (a
/// stalled network mount), so the whole read has a time limit too.
fn bounded_read(cmd: Command, timeout: Duration) -> Result<String, String> {
    let out = run_with_timeout(cmd, timeout)?;
    if out.timed_out {
        return Err(format!("Reading .claude.json took longer than {} s", timeout.as_secs()));
    }
    if !out.status.success() {
        return Err(ssh_error_message(&out.stderr, out.status));
    }
    Ok(out.stdout)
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

/// The same rules as `isCredentialName` in lib/connectors.ts, checked against
/// packages/shared/src/fixtures/connectorMasking.json on both sides.
fn is_credential_name(name: &str) -> bool {
    let n: String = name.chars().filter(char::is_ascii_alphanumeric).map(|c| c.to_ascii_lowercase()).collect();
    matches!(n.as_str(), "auth" | "pwd" | "pass")
        || n.ends_with("key")
        || ["token", "secret", "passw", "credential", "bearer", "authorization", "cookie"].iter().any(|w| n.contains(w))
}

/// Schemes a URL parser reads with or without their slashes, and with `\`
/// for `/` after the scheme.
const SPECIAL_SCHEMES: [&str; 6] = ["http", "https", "ws", "wss", "ftp", "file"];

/// Where a URL's authority starts, after its scheme or nested schemes
/// (`jdbc:mysql://`), and whether it has one; without one, where the rest
/// starts (`mailto:a?x=1`).
fn url_start(value: &str) -> Option<(usize, bool)> {
    let mut pos = 0;
    loop {
        let rest = &value[pos..];
        let len = rest.find(|c: char| !is_scheme_char(c)).unwrap_or(rest.len());
        let scheme = &rest[..len];
        if !scheme.starts_with(|c: char| c.is_ascii_alphabetic()) || !rest[len..].starts_with(':') {
            return (pos > 0).then_some((pos, false));
        }
        pos += len + 1;
        let after = &value[pos..];
        if SPECIAL_SCHEMES.iter().any(|special| scheme.eq_ignore_ascii_case(special)) {
            return Some((value.len() - after.trim_start_matches(['/', '\\']).len(), true));
        }
        if after.starts_with("//") {
            return Some((pos + 2, true));
        }
    }
}

fn is_scheme_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-')
}

/// Where each URL with an authority starts inside `text`, past its first
/// character: a scheme after a character no scheme holds, as in
/// `psql postgresql://u:p@h` or `x,https://u:p@h`. A scheme chain is read
/// once, so the scan stays linear.
fn inner_url_starts(text: &str) -> Vec<usize> {
    let mut starts = Vec::new();
    let (mut i, mut after_scheme_char) = (0, true);
    while let Some(c) = text[i..].chars().next() {
        if !after_scheme_char && c.is_ascii_alphabetic() {
            if let Some((past, authority)) = url_start(&text[i..]) {
                if authority {
                    starts.push(i);
                }
                i += past;
                after_scheme_char = false;
                continue;
            }
        }
        after_scheme_char = is_scheme_char(c);
        i += c.len_utf8();
    }
    starts
}

/// `ranges` sorted, with those that overlap joined.
fn merged(mut ranges: Vec<Range<usize>>) -> Vec<Range<usize>> {
    ranges.sort_by_key(|range| (range.start, range.end));
    let mut out: Vec<Range<usize>> = Vec::with_capacity(ranges.len());
    for range in ranges {
        match out.last_mut() {
            Some(last) if range.start < last.end || *last == range => last.end = last.end.max(range.end),
            _ => out.push(range),
        }
    }
    out
}

/// The URL secrets of an argument: of a URL that starts it, read to its
/// end, and of each URL that starts inside it (`inner_url_starts`), read up
/// to the next space, quote or URL.
fn text_url_secrets(text: &str) -> Vec<Range<usize>> {
    let starts = inner_url_starts(text);
    let mut secrets = url_secrets(text);
    for (k, &start) in starts.iter().enumerate() {
        let stop = starts.get(k + 1).copied().unwrap_or(text.len());
        let end = text[start..stop]
            .find(|c: char| is_command_space(c) || matches!(c, '\'' | '"' | '`'))
            .map_or(stop, |i| start + i);
        secrets.extend(shifted(url_secrets(&text[start..end]), start));
    }
    merged(secrets)
}

/// The value of each `key=value` pair of a query or fragment in `span`.
fn pair_values(value: &str, span: Range<usize>, secrets: &mut Vec<Range<usize>>) {
    let mut at = span.start;
    for pair in value[span].split('&') {
        if let Some(eq) = pair.find('=').filter(|eq| eq + 1 < pair.len()) {
            secrets.push(at + eq + 1..at + pair.len());
        }
        at += pair.len() + 1;
    }
}

/// Where the userinfo and every query or fragment value of a URL sit;
/// anything else is kept as written, so the masked result compares equal
/// across languages. It takes the widest reading URL parsers give: a scheme
/// may nest (`jdbc:mysql://`), a query or fragment counts without an
/// authority too, Oracle's `jdbc:oracle:thin:user/password@` has a
/// userinfo, leading control characters and spaces are skipped, a tab or
/// line break anywhere is dropped, a special scheme needs no slashes and
/// takes `\` for them, and the userinfo runs to the last `@` before the
/// first `/`, `?` or `#`, a `\` included. So `\rhttps://u:p@h`,
/// `ht\ttps://u:p@h`, `https:\\u:p@h` and `https://u:p\ss@h` all mask. The
/// ranges point at `value` as written.
fn url_secrets(value: &str) -> Vec<Range<usize>> {
    let lead = value.len() - value.trim_start_matches(|c: char| c <= ' ').len();
    let mut url = String::with_capacity(value.len());
    let mut at = Vec::with_capacity(value.len() + 1);
    for (i, c) in value[lead..].char_indices().filter(|(_, c)| !matches!(c, '\t' | '\n' | '\r')) {
        at.extend((0..c.len_utf8()).map(|k| lead + i + k));
        url.push(c);
    }
    at.push(value.len());
    parsed_url_secrets(&url)
        .into_iter()
        .map(|secret| if secret.is_empty() { at[secret.start]..at[secret.start] } else { at[secret.start]..at[secret.end - 1] + 1 })
        .collect()
}

fn parsed_url_secrets(value: &str) -> Vec<Range<usize>> {
    let Some((start, authority)) = url_start(value) else { return Vec::new() };
    let thin = !authority && value[..start - 1].rsplit(':').next().is_some_and(|scheme| scheme.eq_ignore_ascii_case("thin"));
    let stops: &[char] = if thin { &['?', '#'] } else { &['/', '?', '#'] };
    let end = if authority || thin { value[start..].find(stops).map_or(value.len(), |i| start + i) } else { start };
    let mut secrets: Vec<Range<usize>> = value[start..end].rfind('@').map(|at| start..start + at).into_iter().collect();
    let hash = value[end..].find('#').map_or(value.len(), |h| end + h);
    if let Some(q) = value[end..hash].find('?') {
        pair_values(value, end + q + 1..hash, &mut secrets);
    }
    if hash < value.len() {
        pair_values(value, hash + 1..value.len(), &mut secrets);
    }
    secrets
}

/// `text` with each of `spans`, in order, replaced by the mask.
fn masked(text: &str, spans: &[Range<usize>]) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for span in spans {
        out.push_str(&text[last..span.start]);
        out.push_str(REDACTED);
        last = span.end;
    }
    out.push_str(&text[last..]);
    out
}

/// `value` masked at `secrets`; each non-empty masked value is added to
/// `found`, as an empty one (the userinfo of `https://@h`) holds nothing.
fn masked_into(value: &str, secrets: &[Range<usize>], found: &mut Vec<String>) -> String {
    found.extend(secrets.iter().filter(|secret| !secret.is_empty()).map(|secret| value[secret.clone()].to_string()));
    masked(value, secrets)
}

fn shifted(secrets: impl IntoIterator<Item = Range<usize>>, by: usize) -> Vec<Range<usize>> {
    secrets.into_iter().map(|secret| secret.start + by..secret.end + by).collect()
}

fn mask_url_into(value: &str, found: &mut Vec<String>) -> String {
    masked_into(value, &url_secrets(value), found)
}

fn mask_url(value: &str) -> String {
    mask_url_into(value, &mut Vec::new())
}

/// The spaces trimmed or split on inside one argument, wider than the
/// shell's separators so that `--token<NBSP>tok` still reads as a flag and
/// its value. Rust and JavaScript disagree on two whitespace characters;
/// counting both keeps the trims the same as in lib/connectors.ts.
fn is_command_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

fn is_header_flag(arg: &str) -> bool {
    arg == "--header" || arg == "-H"
}

fn is_header(text: &str) -> bool {
    text.split_once(':').is_some_and(|(name, _)| is_valid_header_name(name.trim_end_matches(is_command_space)))
}

/// The header of `-HName: value`, curl's attached short form.
fn attached_header(arg: &str) -> Option<&str> {
    arg.strip_prefix("-H").filter(|header| is_header(header))
}

/// The value of `Name: value`, past the first colon and the spaces after it.
fn header_value(header: &str) -> Option<Range<usize>> {
    let (_, rest) = header.split_once(':')?;
    let value = rest.trim_start_matches(is_command_space);
    (!value.is_empty()).then(|| header.len() - value.len()..header.len())
}

/// The value of `Name: value` when the name is credential-like. Spaces
/// before the colon are allowed.
fn header_secret(header: &str) -> Option<Range<usize>> {
    let credential = header.split_once(':').is_some_and(|(name, _)| is_credential_name(name));
    if is_header(header) && credential {
        header_value(header)
    } else {
        None
    }
}

/// A flag and its value written as one argument with a space between, as
/// in `--token tok`: the flag, and where the value starts.
fn spaced_flag(arg: &str) -> Option<(&str, usize)> {
    let (flag, rest) = arg.split_once(is_command_space)?;
    let value = rest.trim_start_matches(is_command_space);
    (flag.starts_with('-') && !value.is_empty()).then(|| (flag, arg.len() - value.len()))
}

fn arg_secrets(arg: &str) -> Vec<Range<usize>> {
    if let Some(header) = attached_header(arg) {
        return shifted(header_secret(header), 2);
    }
    if let Some((flag, at)) = spaced_flag(arg) {
        if is_header_flag(flag) {
            return shifted(header_secret(&arg[at..]), at);
        }
        if !flag.contains('=') && is_credential_name(flag) {
            return vec![at..arg.len()];
        }
    }
    if let Some((name, value)) = arg.split_once('=') {
        if !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-')) {
            let secrets = if is_header_flag(name) {
                header_secret(value).into_iter().collect()
            } else if is_credential_name(name) && !value.is_empty() {
                vec![0..value.len()]
            } else {
                text_url_secrets(value)
            };
            return shifted(secrets, name.len() + 1);
        }
    }
    text_url_secrets(arg)
}

/// Where a credential sits in each of a server's arguments: the value of a
/// credential-named `--flag=value`, `--flag value` (in one argument or two)
/// or `NAME=value`, of a credential-named header after `--header` or `-H` or
/// attached as `-HName: value`, and the userinfo and query values of a URL.
/// Each argument comes with whether it is a flag, which ends a
/// `--flag value` before its value.
fn args_secrets<'a>(args: impl IntoIterator<Item = (&'a str, bool)>) -> Vec<Vec<Range<usize>>> {
    let (mut mask_next, mut header_next) = (false, false);
    args.into_iter()
        .map(|(arg, flag)| {
            let (secret, header) = (std::mem::take(&mut mask_next), std::mem::take(&mut header_next));
            if !flag && secret {
                return vec![0..arg.len()];
            }
            if !flag && header {
                return header_secret(arg).into_iter().collect();
            }
            let name = arg.split(is_command_space).next().unwrap_or(arg);
            mask_next = name.starts_with('-')
                && !name.contains('=')
                && attached_header(arg).is_none()
                && is_credential_name(name);
            header_next = is_header_flag(arg);
            arg_secrets(arg)
        })
        .collect()
}

/// Masks what `args_secrets` finds; each masked value is added to `found`.
fn mask_args_into(args: &[String], found: &mut Vec<String>) -> Vec<String> {
    let secrets = args_secrets(args.iter().map(|arg| (arg.as_str(), arg.starts_with('-'))));
    args.iter().zip(secrets).map(|(arg, secrets)| masked_into(arg, &secrets, found)).collect()
}

/// A character of a command argument: where it starts in the argument's
/// value, the text it was written as in the command (several characters for
/// an escape), and the quoted or unquoted run it was written in.
struct CommandChar {
    at: usize,
    source: Range<usize>,
    run: usize,
}

/// `flag`: the argument starts with a `-` that no quote or backslash
/// protects.
#[derive(Default)]
struct CommandArg {
    value: String,
    chars: Vec<CommandChar>,
    flag: bool,
}

impl CommandArg {
    fn push(&mut self, c: char, source: Range<usize>, run: usize, protected: bool) {
        if self.chars.is_empty() {
            self.flag = c == '-' && !protected;
        }
        self.chars.push(CommandChar { at: self.value.len(), source, run });
        self.value.push(c);
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Quote {
    Single,
    Double,
    AnsiC,
}

/// The character an escape inside `$'...'` stands for, and how many
/// characters it takes after the backslash. Unknown escapes stay as written,
/// and a code point no `char` can hold reads as U+FFFD. As bash pairs each
/// backslash with the next character before decoding, `\c` before a quote
/// or a lone backslash stays as written, so the quote still closes, and
/// `\c\\` is one escape.
fn ansi_c_escape(after: &[(usize, char)]) -> Option<(char, usize)> {
    let first = after.first()?.1;
    let simple = match first {
        '\\' | '\'' | '"' => Some(first),
        'n' => Some('\n'),
        't' => Some('\t'),
        'r' => Some('\r'),
        'a' => Some('\u{7}'),
        'b' => Some('\u{8}'),
        'e' | 'E' => Some('\u{1b}'),
        'f' => Some('\u{c}'),
        'v' => Some('\u{b}'),
        '?' => Some('?'),
        _ => None,
    };
    if let Some(c) = simple {
        return Some((c, 1));
    }
    if first == 'c' {
        let rest: Vec<char> = after.iter().skip(1).take(2).map(|(_, c)| *c).collect();
        return match rest[..] {
            ['\\', '\\', ..] => Some(('\u{1c}', 3)),
            [control, ..] if control.is_ascii() && !matches!(control, '\'' | '\\') => {
                let code = if control == '?' { 0x7f } else { control.to_ascii_uppercase() as u8 & 0x1f };
                Some((char::from(code), 2))
            }
            _ => None,
        };
    }
    let (radix, max, skip) = match first {
        'x' => (16, 2, 1),
        'u' => (16, 4, 1),
        'U' => (16, 8, 1),
        '0'..='7' => (8, 3, 0),
        _ => return None,
    };
    let digits: String = after[skip..].iter().map(|(_, c)| *c).take_while(|c| c.is_digit(radix)).take(max).collect();
    let code = u32::from_str_radix(&digits, radix).ok()?;
    Some((char::from_u32(code).unwrap_or('\u{fffd}'), skip + digits.len()))
}

/// Splits a command into arguments as a shell does, without expanding `$`:
/// a space, tab or newline outside quotes separates arguments (other
/// Unicode spaces, as for bash, stay inside one), `'...'` is literal,
/// `"..."` and `$"..."` take the escapes `\"`, `\\`, `\$` and `` \` ``,
/// `$'...'` takes bash's escapes (`\n`, `\t`, `\e`, `\cX`, `\xHH`,
/// `\uHHHH`, `\UHHHHHHHH`, octal `\NNN` and the others of
/// `ansi_c_escape`), a backslash outside quotes escapes the next character,
/// a backslash before a line break (outside quotes or in `"..."`) joins the
/// lines, and parts written side by side make one argument. An
/// unterminated quote runs to the end of the command.
fn split_command(command: &str) -> Vec<CommandArg> {
    let chars: Vec<(usize, char)> = command.char_indices().collect();
    let char_at = |k: usize| chars.get(k).map(|(_, c)| *c);
    let mut args = Vec::new();
    let mut arg: Option<CommandArg> = None;
    let (mut quote, mut run, mut k) = (None, 0, 0);
    while let Some(&(i, c)) = chars.get(k) {
        let next = char_at(k + 1);
        let joins = c == '\\' && matches!(quote, None | Some(Quote::Double));
        let line_break = match (next, char_at(k + 2)) {
            (Some('\n'), _) => 2,
            (Some('\r'), Some('\n')) => 3,
            _ => 0,
        };
        if joins && line_break > 0 {
            k += line_break;
            continue;
        }
        let opens = match (quote, c, next) {
            (None, '\'', _) => Some((Quote::Single, 1)),
            (None, '"', _) => Some((Quote::Double, 1)),
            (None, '$', Some('\'')) => Some((Quote::AnsiC, 2)),
            (None, '$', Some('"')) => Some((Quote::Double, 2)),
            _ => None,
        };
        if let Some((opened, len)) = opens {
            quote = Some(opened);
            run += 1;
            arg.get_or_insert_with(CommandArg::default);
            k += len;
            continue;
        }
        let closes = matches!((quote, c), (Some(Quote::Single | Quote::AnsiC), '\'') | (Some(Quote::Double), '"'));
        if closes {
            quote = None;
            run += 1;
            k += 1;
            continue;
        }
        if quote.is_none() && matches!(c, ' ' | '\t' | '\n') {
            args.extend(arg.take());
            k += 1;
            continue;
        }
        let escaped = match (quote, c, next) {
            (None, '\\', Some(n)) => Some((n, 1)),
            (Some(Quote::Double), '\\', Some(n)) if matches!(n, '"' | '\\' | '$' | '`') => Some((n, 1)),
            (Some(Quote::AnsiC), '\\', _) => ansi_c_escape(&chars[k + 1..]),
            _ => None,
        };
        let (value, len) = escaped.map_or((c, 1), |(value, taken)| (value, 1 + taken));
        let end = chars.get(k + len).map_or(command.len(), |(j, _)| *j);
        arg.get_or_insert_with(CommandArg::default).push(value, i..end, run, quote.is_some() || len > 1);
        k += len;
    }
    args.extend(arg);
    args
}

/// `--header`, `-H`, or short flags ending in `H`, such as `-sH`.
fn is_command_header_flag(arg: &str) -> bool {
    arg == "--header"
        || arg.strip_prefix('-').is_some_and(|flags| flags.ends_with('H') && flags.chars().all(|c| c.is_ascii_alphabetic()))
}

/// The header attached to `--header=`, `-H=` or `-H`, or written after a
/// header flag and a space in the same argument, and where it starts.
/// Failing closed, anything attached to `-H` counts.
fn attached_command_header(arg: &str) -> Option<(usize, &str)> {
    if let Some((flag, header)) = arg.split_once('=').filter(|(flag, _)| is_header_flag(flag)) {
        return Some((flag.len() + 1, header));
    }
    if let Some((_, at)) = spaced_flag(arg).filter(|(flag, _)| is_command_header_flag(flag)) {
        return Some((at, &arg[at..]));
    }
    arg.strip_prefix("-H").filter(|header| !header.is_empty()).map(|header| (2, header))
}

/// A command header's value whatever its name: past the first colon, or,
/// failing closed, the whole header when no header name comes before a
/// colon (`API_KEY=abc:def`).
fn command_header_secret(header: &str) -> Option<Range<usize>> {
    if is_header(header) {
        header_value(header)
    } else {
        (!header.trim_matches(is_command_space).is_empty()).then(|| 0..header.len())
    }
}

/// `args_secrets`, plus a header rule that fails closed: a header given to
/// `--header`, `-H` or `-sH` in the next argument or in the same one is
/// masked whatever its name, and an unquoted space may have split its value
/// (`--header Authorization: Bearer tok`), so every argument after it is
/// masked whole up to the next flag (`CommandArg::flag`). Failing closed,
/// a header flag starts the run even when it was masked whole as a
/// credential's value (`--no-token "-H" "Authorization: tok"`), and then
/// keeps its whole mask.
fn command_secrets(args: &[CommandArg]) -> Vec<Vec<Range<usize>>> {
    let mut secrets = args_secrets(args.iter().map(|arg| (arg.value.as_str(), arg.flag)));
    let (mut header_next, mut in_header) = (false, false);
    for (arg, secrets) in args.iter().zip(secrets.iter_mut()) {
        let value = arg.value.as_str();
        if !arg.flag && std::mem::take(&mut header_next) {
            in_header = true;
            *secrets = command_header_secret(value).into_iter().collect();
        } else if !arg.flag && in_header {
            *secrets = vec![0..value.len()];
        } else {
            header_next = is_command_header_flag(value);
            let attached = attached_command_header(value);
            in_header = attached.is_some();
            if let Some((at, header)) = attached.filter(|_| *secrets != [0..value.len()]) {
                *secrets = shifted(command_header_secret(header), at);
            }
        }
    }
    secrets
}

/// A stdio command lands on argv like arguments, and may be written as
/// `TOKEN=x node`: it is split as a shell would (`split_command`) and
/// masked by `command_secrets`. The command is kept as written, quotes,
/// escapes and whitespace included; a masked value is replaced by the mask
/// once per quoted or unquoted run it was written in, so `"a"b` masks as
/// `"••••"••••`, and an empty one (the userinfo of `https://@h`) gets the
/// mask where it stands, as in `mask_args`. Each non-empty masked value is
/// added to `found` as the server would receive it, and to `written` as the
/// command spells it when that differs (`a"b` for `ab`). `maskCommand` in
/// lib/connectors.ts does the same.
fn mask_command_into(command: &str, found: &mut Vec<String>, written: &mut Vec<String>) -> String {
    let args = split_command(command);
    let mut spans: Vec<Range<usize>> = Vec::new();
    for (arg, secrets) in args.iter().zip(command_secrets(&args)) {
        let mut k = 0;
        for secret in secrets {
            while arg.chars.get(k).is_some_and(|c| c.at < secret.start) {
                k += 1;
            }
            if secret.is_empty() {
                let at = arg.chars.get(k).map(|c| c.source.start).or_else(|| arg.chars.last().map(|c| c.source.end));
                spans.extend(at.map(|at| at..at));
                continue;
            }
            let value = &arg.value[secret.clone()];
            found.push(value.to_string());
            let source_start = arg.chars[k].source.start;
            let mut run = None;
            while let Some(c) = arg.chars.get(k).filter(|c| c.at < secret.end) {
                match spans.last_mut() {
                    Some(span) if run == Some(c.run) => span.end = c.source.end,
                    _ => spans.push(c.source.clone()),
                }
                run = Some(c.run);
                k += 1;
            }
            let source = &command[source_start..arg.chars[k - 1].source.end];
            if source != value {
                written.push(source.to_string());
            }
        }
    }
    masked(command, &spans)
}

fn mask_command(command: &str) -> String {
    mask_command_into(command, &mut Vec::new(), &mut Vec::new())
}

fn mask_args(args: &[String]) -> Vec<String> {
    mask_args_into(args, &mut Vec::new())
}

/// The user-scope servers of one account: `mcpServers` at the top of its
/// .claude.json. Env and header values are dropped here and credentials in
/// the command, the arguments or the URL are masked, so they never reach the
/// webview.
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
            let command = entry.get("command").and_then(Value::as_str).map(mask_command);
            let url = entry.get("url").and_then(Value::as_str).map(mask_url);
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
                args: mask_args(&json_strings(entry.get("args"))),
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

/// An unreadable .claude.json is an error for the account, not "no connectors".
fn local_account_report(config_dir: &str) -> AccountConnectors {
    let cred = std::fs::read_to_string(local_credentials_path(Some(config_dir))).ok();
    match read_claude_json(None, config_dir) {
        Ok(json) => account_report(config_dir, &json, cred.as_deref()),
        Err(error) => AccountConnectors { config_dir: config_dir.to_string(), servers: Vec::new(), error: Some(error) },
    }
}

/// One SSH round trip: each account's .claude.json, then its credentials. A
/// .claude.json that exists but can't be read adds an `unreadable:{i}` section,
/// since `cat_forcing_newline` prints nothing for it, as for a missing file.
fn remote_read_script(config_dirs: &[String]) -> String {
    config_dirs
        .iter()
        .enumerate()
        .map(|(i, dir)| {
            let path = remote_claude_json(Some(dir));
            format!(
                "printf '{m}json:{i}\\n'; {json}; [ ! -e {path} ] || [ -r {path} ] || printf '{m}unreadable:{i}\\n'; printf '{m}cred:{i}\\n'; {cred}",
                m = FILE_MARKER,
                json = cat_forcing_newline(&path),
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
            if files.contains_key(&format!("unreadable:{i}")) {
                return AccountConnectors {
                    config_dir: dir.clone(),
                    servers: Vec::new(),
                    error: Some("Couldn't read .claude.json: permission denied".to_string()),
                };
            }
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
    check_machine_accounts(ensure_registered_host, host.as_deref(), &config_dirs)?;
    tauri::async_runtime::spawn_blocking(move || match host {
        None => Ok(config_dirs.iter().map(|dir| local_account_report(dir)).collect()),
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
) -> Result<ConnectorOutcome, String> {
    check_sync_step_inputs(ensure_registered_host, &run_id, host.as_deref(), &step)?;
    tauri::async_runtime::spawn_blocking(move || {
        let name = step.connector.name.clone();
        let backup = |dir: &str| existing_entry(&read_claude_json(host.as_deref(), dir)?, &name);
        let (accounts, secrets) = sync_plan(&step, &Keychain, &backup)?;
        let after_timeout = if host.is_some() { REMOTE_OVERRUN } else { Duration::ZERO };
        let process = process_for(host.clone())?;
        Ok(run_accounts(&accounts, &secrets, process.as_ref(), Some(&backup), after_timeout, |line| {
            let _ = app.emit(SYNC_OUTPUT_EVENT, SyncOutputLine { id: &run_id, line });
        }))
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
) -> Result<ConnectorOutcome, String> {
    check_removal_inputs(ensure_registered_host, host.as_deref(), &name, &config_dirs)?;
    tauri::async_runtime::spawn_blocking(move || {
        let accounts: Vec<AccountRun> = config_dirs
            .into_iter()
            .map(|config_dir| AccountRun {
                target: AccountTarget { config_dir, replace: false },
                invocations: vec![remove_invocation(&name)],
                restore: None,
            })
            .collect();
        let process = process_for(host)?;
        Ok(run_accounts(&accounts, &[], process.as_ref(), None, Duration::ZERO, |_| {}))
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

/// Binds the value to the definition's command or URL: the sync step sends
/// it to that target only.
fn save_secret(store: &dyn SecretStore, connector: &ConnectorDefinition, key: &str, value: &str) -> Result<(), String> {
    validate(connector)?;
    if !secret_names(connector).iter().any(|n| n == key) {
        return Err(format!("{key} is not a secret of {}", connector.name));
    }
    store_secret(store, &connector.name, key, value, &target_fingerprint(connector))
}

fn secrets_status(store: &dyn SecretStore, connector: &ConnectorDefinition) -> Result<Vec<SecretStatus>, String> {
    validate(connector)?;
    let target = target_fingerprint(connector);
    secret_names(connector).iter().map(|key| secret_status(store, &connector.name, key, &target)).collect()
}

#[tauri::command]
pub async fn set_connector_secret(connector: ConnectorDefinition, key: String, value: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || save_secret(&Keychain, &connector, &key, &value))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn delete_connector_secret(connector: String, key: String) -> Result<(), String> {
    validate_secret_key(&connector, &key)?;
    tauri::async_runtime::spawn_blocking(move || delete_secret(&Keychain, &connector, &key))
        .await
        .map_err(|e| e.to_string())?
}

/// Whether the keychain holds each secret of the connector, in the order of
/// its names, for this command or URL. Never returns a value.
#[tauri::command]
pub async fn connector_secrets_status(connector: ConnectorDefinition) -> Result<Vec<SecretStatus>, String> {
    tauri::async_runtime::spawn_blocking(move || secrets_status(&Keychain, &connector))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::agent_sync::remote_step_command;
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

    fn no_backup(_: &str) -> Result<Option<Value>, String> {
        panic!("only a replace reads the current entry")
    }

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("atelier-connectors-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn github_store() -> MemoryStore {
        let store = MemoryStore::default();
        save_secret(&store, &github(), "GITHUB_TOKEN", TOKEN).unwrap();
        store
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
        let (accounts, _) = sync_plan(
            &step(github(), Some("2.1.400"), &[("", true), ("/home/u/work", false)]),
            &github_store(),
            &|_| Ok(None),
        )
        .unwrap();
        for account in &accounts {
            let dir = account.target.config_dir.as_str();
            for invocation in &account.invocations {
                assert!(invocation.args.iter().all(|a| !a.contains(TOKEN)));
                assert!(!display(invocation, dir).contains(TOKEN));
                assert!(!remote_script(invocation, dir).contains(TOKEN));
                let cmd = remote_process("forge", invocation, dir);
                assert!(cmd.get_args().all(|a| !a.to_string_lossy().contains(TOKEN)));
            }
        }
        assert!(accounts[0].invocations[1].stdin.as_deref().unwrap().contains(TOKEN));
    }

    #[test]
    fn a_missing_secret_stops_the_step_before_anything_runs() {
        let err = sync_plan(&step(github(), None, &[("", false)]), &MemoryStore::default(), &no_backup).unwrap_err();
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
        assert!(!remote_script(&inv, "").contains("export CLAUDE_CONFIG_DIR"));
        assert!(remote_script(&remove_invocation("github"), "").ends_with("--scope' 'user' </dev/null"));
    }

    #[test]
    fn the_remote_process_runs_the_script_like_an_agent_step_with_the_connector_timeout() {
        let inv = remove_invocation("github");
        let cmd = remote_process("forge", &inv, "/home/u/work");
        let last = cmd.get_args().last().unwrap().to_string_lossy().into_owned();
        assert_eq!(last, remote_step_command(&remote_script(&inv, "/home/u/work"), CONNECTOR_TIMEOUT));
        assert!(cmd.get_args().any(|a| a == "BatchMode=yes"));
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
        let secrets = redaction_list([TOKEN.to_string(), String::new()], []);
        assert_eq!(redact(&format!("env {TOKEN} and {TOKEN}"), &secrets), "env •••• and ••••");
        assert_eq!(redact("nothing", &secrets), "nothing");
    }

    #[test]
    fn redaction_masks_the_longest_secret_first_and_skips_short_backed_up_values() {
        let list = redaction_list(["abc".to_string(), "x".to_string()], ["abcdef".to_string(), "abc".to_string(), "1".to_string()]);
        assert_eq!(list, vec!["abcdef", "abc", "x"]);
        assert_eq!(redact("abcdef abc", &list), "•••• ••••");
        let backed_up = json!({ "env": { "DEBUG": "1", "TOKEN": "ghp_1abc" } });
        let list = redaction_list([], entry_values(&backed_up));
        assert_eq!(redact(r#"{"DEBUG":"1","TOKEN":"ghp_1abc"} 1 ok"#, &list), r#"{"DEBUG":"1","TOKEN":"••••"} 1 ok"#);
    }

    #[test]
    fn redact_masks_a_secret_as_it_reads_inside_json() {
        let secret = r#"pa"ss\word"#;
        let secrets = vec![secret.to_string()];
        let json = json!({ "env": { "KEY": secret } }).to_string();
        assert!(json.contains(r#"pa\"ss\\word"#));
        assert_eq!(redact(&json, &secrets), r#"{"env":{"KEY":"••••"}}"#);
        assert_eq!(redact(&format!("raw {secret}"), &secrets), "raw ••••");
    }

    #[cfg(unix)]
    #[test]
    fn run_accounts_never_emits_a_secret_even_when_claude_echoes_it() {
        let (accounts, secrets) = sync_plan(
            &step(github(), None, &[("", true), ("/w", false)]),
            &github_store(),
            &|_| Ok(None),
        )
        .unwrap();
        let fake = |inv: &Invocation, dir: &str| {
            let mut cmd = Command::new("sh");
            cmd.arg("-c").arg(format!("echo \"{} in [{dir}]\"; cat; echo", inv.args.join(" ")));
            cmd
        };
        let mut lines = Vec::new();
        let result = run_accounts(&accounts, &secrets, &fake, None, Duration::ZERO, |l| lines.push(l.to_string()));
        let outcome = &result.outcome;
        assert_eq!(outcome.exit_code(), Some(0));
        assert_eq!(result.failed_accounts, vec![]);
        assert!(lines.iter().any(|l| l.contains("\"GITHUB_TOKEN\":\"••••\"")));
        assert!(lines.iter().all(|l| !l.contains(TOKEN)));
        assert!(!outcome.output().contains(TOKEN));
        assert!(!outcome.command().contains(TOKEN));
        assert_eq!(outcome.command().lines().count(), 3);
    }

    #[cfg(unix)]
    fn removals(dirs: &[&str]) -> Vec<AccountRun> {
        dirs.iter()
            .map(|d| AccountRun {
                target: AccountTarget { config_dir: d.to_string(), replace: false },
                invocations: vec![remove_invocation("a")],
                restore: None,
            })
            .collect()
    }

    #[cfg(unix)]
    #[test]
    fn run_accounts_runs_every_account_and_lists_the_failed_ones() {
        let flaky = |_: &Invocation, dir: &str| {
            let mut cmd = Command::new("sh");
            cmd.arg("-c").arg(if dir == "/w" { "echo 'No MCP server found'; exit 1" } else { "echo ok" });
            cmd
        };
        let result = run_accounts(&removals(&["/w", "", "/x"]), &[], &flaky, None, Duration::ZERO, |_| {});
        assert_eq!(result.outcome.exit_code(), Some(1));
        assert_eq!(result.outcome.command().lines().count(), 3);
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: false }]);
        assert_eq!(result.error, None);
    }

    #[cfg(unix)]
    #[test]
    fn a_retry_of_the_failed_accounts_runs_only_those() {
        let (accounts, secrets) =
            sync_plan(&step(github(), None, &[("", false), ("/w", false)]), &github_store(), &no_backup).unwrap();
        let first = |_: &Invocation, dir: &str| {
            let mut cmd = Command::new("sh");
            cmd.arg("-c").arg(if dir == "/w" { "cat >/dev/null; exit 1" } else { "cat >/dev/null" });
            cmd
        };
        let result = run_accounts(&accounts, &secrets, &first, None, Duration::ZERO, |_| {});
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: false }]);
        let retry = ConnectorSyncStep { accounts: result.failed_accounts, ..step(github(), None, &[]) };
        let (accounts, secrets) = sync_plan(&retry, &github_store(), &no_backup).unwrap();
        let reached = std::cell::RefCell::new(Vec::new());
        let record = |_: &Invocation, dir: &str| {
            reached.borrow_mut().push(dir.to_string());
            let mut cmd = Command::new("sh");
            cmd.arg("-c").arg("cat >/dev/null");
            cmd
        };
        let result = run_accounts(&accounts, &secrets, &record, None, Duration::ZERO, |_| {});
        assert_eq!(result.outcome.exit_code(), Some(0));
        assert_eq!(*reached.borrow(), vec!["/w"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_command_that_cannot_start_fails_its_account_with_the_error() {
        let missing = |_: &Invocation, _: &str| Command::new("/nonexistent/claude");
        let mut lines = Vec::new();
        let result = run_accounts(&removals(&["", "/w"]), &[], &missing, None, Duration::ZERO, |l| lines.push(l.to_string()));
        assert_eq!(result.outcome.exit_code(), None);
        assert_eq!(result.failed_accounts.len(), 2);
        let error = result.error.unwrap();
        assert!(result.outcome.output().contains(&error));
        assert!(lines.contains(&error));
    }

    #[test]
    fn the_outcome_keeps_the_agent_sync_shape_and_adds_the_failed_accounts() {
        let result = ConnectorOutcome {
            outcome: AgentSyncOutcome::new("c".into(), Some(1), false, &["x".to_string()], TAIL_LINES),
            failed_accounts: vec![AccountTarget { config_dir: "/w".into(), replace: true }],
            error: None,
        };
        assert_eq!(
            serde_json::to_value(&result).unwrap(),
            json!({ "command": "c", "exitCode": 1, "timedOut": false, "output": "x", "failedAccounts": [{ "configDir": "/w", "replace": true }], "error": null })
        );
    }

    const OLD_TOKEN: &str = "ghp_OldSecret456";

    fn replaced_github() -> (Vec<AccountRun>, Vec<String>) {
        let old = json!({ "type": "stdio", "command": "old", "env": { "GITHUB_TOKEN": OLD_TOKEN } });
        sync_plan(
            &step(github(), None, &[("/w", true)]),
            &github_store(),
            &|dir| {
                assert_eq!(dir, "/w");
                Ok(Some(old.clone()))
            },
        )
        .unwrap()
    }

    #[test]
    fn a_replace_keeps_the_current_entry_to_restore_and_redacts_its_values() {
        let (accounts, values) = replaced_github();
        let restore = &accounts[0].restore.as_ref().unwrap().invocation;
        assert_eq!(restore.args, vec!["mcp", "add-json", "github", "-", "--scope", "user"]);
        let restored: Value = serde_json::from_str(restore.stdin.as_deref().unwrap()).unwrap();
        assert_eq!(restored["env"]["GITHUB_TOKEN"], OLD_TOKEN);
        assert!(values.contains(&OLD_TOKEN.to_string()));
        assert!(values.contains(&TOKEN.to_string()));
    }

    #[test]
    fn a_replace_without_a_current_entry_has_nothing_to_restore() {
        let (accounts, _) =
            sync_plan(&step(sentry(), None, &[("", true)]), &MemoryStore::default(), &|_| Ok(None)).unwrap();
        assert_eq!(accounts[0].restore, None);
    }

    #[test]
    fn an_unreadable_current_entry_stops_the_step_before_anything_runs() {
        let err = sync_plan(&step(sentry(), None, &[("", true)]), &MemoryStore::default(), &|_| Err("denied".into()))
            .unwrap_err();
        assert_eq!(err, "denied");
    }

    #[test]
    fn existing_entry_reads_the_user_scope_entry() {
        let claude_json = json!({ "mcpServers": { "github": { "command": "npx" } } }).to_string();
        assert_eq!(existing_entry(&claude_json, "github"), Ok(Some(json!({ "command": "npx" }))));
        assert_eq!(existing_entry(&claude_json, "sentry"), Ok(None));
        assert_eq!(existing_entry("", "github"), Ok(None));
        assert!(existing_entry("{oops", "github").is_err());
    }

    /// The first call removes, the second adds, the third restores.
    #[cfg(unix)]
    fn scripted(add_exit: i32, restore_exit: i32) -> impl Fn(&Invocation, &str) -> Command {
        let calls = std::cell::Cell::new(0);
        move |_: &Invocation, _: &str| {
            calls.set(calls.get() + 1);
            let script = match calls.get() {
                1 => "echo removed".to_string(),
                2 => format!("cat >/dev/null; echo add failed; exit {add_exit}"),
                _ => format!("cat; echo; exit {restore_exit}"),
            };
            let mut cmd = Command::new("sh");
            cmd.arg("-c").arg(script);
            cmd
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_add_after_a_remove_restores_the_previous_entry() {
        let (accounts, secrets) = replaced_github();
        let mut lines = Vec::new();
        let result = run_accounts(&accounts, &secrets, &scripted(1, 0), None, Duration::ZERO, |l| lines.push(l.to_string()));
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: true }]);
        let outcome = &result.outcome;
        assert_eq!(outcome.exit_code(), Some(1));
        assert_eq!(outcome.command().lines().count(), 3);
        assert!(outcome.output().contains("add failed"));
        assert!(outcome.output().contains("\"command\":\"old\""));
        assert!(outcome.output().ends_with("Restored the entry that was there before."));
        assert!(lines.iter().all(|l| !l.contains(OLD_TOKEN) && !l.contains(TOKEN)));
        assert!(!outcome.output().contains(OLD_TOKEN));
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_restore_is_reported_beside_the_failed_add() {
        let (accounts, secrets) = replaced_github();
        let result = run_accounts(&accounts, &secrets, &scripted(1, 2), None, Duration::ZERO, |_| {});
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: false }]);
        let outcome = &result.outcome;
        assert_eq!(outcome.exit_code(), Some(1));
        assert!(outcome.output().contains("add failed"));
        assert!(outcome.output().ends_with("Couldn't restore the entry that was there before: exit code 2."));
    }

    #[cfg(unix)]
    #[test]
    fn a_successful_replace_restores_nothing() {
        let (accounts, secrets) = replaced_github();
        let outcome = run_accounts(&accounts, &secrets, &scripted(0, 0), None, Duration::ZERO, |_| {}).outcome;
        assert_eq!(outcome.exit_code(), Some(0));
        assert_eq!(outcome.command().lines().count(), 2);
        assert!(!outcome.output().contains("Restored"));
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_remove_restores_nothing() {
        let (accounts, _) = replaced_github();
        let fail = |_: &Invocation, _: &str| {
            let mut cmd = Command::new("sh");
            cmd.arg("-c").arg("exit 1");
            cmd
        };
        let result = run_accounts(&accounts, &[], &fail, None, Duration::ZERO, |_| {});
        assert_eq!(result.outcome.exit_code(), Some(1));
        assert_eq!(result.outcome.command().lines().count(), 1);
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: true }]);
    }

    #[cfg(unix)]
    #[test]
    fn an_add_that_cannot_start_after_a_remove_still_restores() {
        let (accounts, secrets) = replaced_github();
        let calls = std::cell::Cell::new(0);
        let process = |_: &Invocation, _: &str| {
            calls.set(calls.get() + 1);
            match calls.get() {
                2 => Command::new("/nonexistent/claude"),
                _ => {
                    let mut cmd = Command::new("sh");
                    cmd.arg("-c").arg("cat >/dev/null");
                    cmd
                }
            }
        };
        let result = run_accounts(&accounts, &secrets, &process, None, Duration::ZERO, |_| {});
        assert_eq!(calls.get(), 3);
        assert!(result.error.is_some());
        assert!(result.outcome.output().ends_with("Restored the entry that was there before."));
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: true }]);
    }

    fn legacy_replace(old: Value) -> Result<(Vec<AccountRun>, Vec<String>), String> {
        sync_plan(&step(sentry(), Some("2.1.40"), &[("/w", true)]), &MemoryStore::default(), &|_| Ok(Some(old.clone())))
    }

    #[test]
    fn an_older_claude_restores_with_the_legacy_add() {
        let (accounts, _) = legacy_replace(json!({ "type": "http", "url": "https://old.dev/mcp" })).unwrap();
        let restore = &accounts[0].restore.as_ref().unwrap().invocation;
        assert_eq!(restore.args, vec!["mcp", "add", "--scope", "user", "--transport", "http", "sentry", "https://old.dev/mcp"]);
        assert_eq!(restore.stdin, None);
        let (accounts, _) = legacy_replace(json!({ "command": "node", "args": ["s.js"] })).unwrap();
        let restore = &accounts[0].restore.as_ref().unwrap().invocation;
        assert_eq!(restore.args, vec!["mcp", "add", "--scope", "user", "sentry", "--", "node", "s.js"]);
    }

    #[test]
    fn an_older_claude_refuses_a_replace_it_could_not_undo() {
        let err = legacy_replace(json!({ "type": "http", "url": "https://old.dev", "headers": { "Authorization": "Bearer x" } }))
            .unwrap_err();
        assert!(err.contains("has env or header values"));
        assert!(err.contains("2.1.40"));
        assert!(!err.contains("Bearer x"));
        let err = legacy_replace(json!({ "type": "ws", "url": "wss://old.dev" })).unwrap_err();
        assert!(err.contains("of a kind Atelier doesn't manage"));
    }

    const LEAKS: &str = include_str!("../../../../../packages/shared/src/fixtures/connectorLeaks.json");

    fn leak_rows() -> Vec<Value> {
        serde_json::from_str(LEAKS).unwrap()
    }

    /// The entry a row of connectorLeaks.json stands for.
    fn leak_entry(row: &Value) -> Value {
        match row.get("url") {
            Some(url) => json!({ "type": "http", "url": url }),
            None => json!({ "command": row.get("command").cloned().unwrap_or(json!("npx")), "args": row.get("args").cloned().unwrap_or(json!([])) }),
        }
    }

    #[test]
    fn an_older_claude_refuses_a_replace_whose_command_arguments_or_url_hold_a_credential() {
        for row in leak_rows() {
            let err = legacy_replace(leak_entry(&row)).unwrap_err();
            assert!(err.contains("has a credential in its command, arguments or URL"), "{row}");
            assert!(!err.contains(row["secret"].as_str().unwrap()), "{err}");
        }
    }

    #[test]
    fn no_known_leak_spelling_shows_its_credential_or_hides_it_from_the_restore() {
        let mut leaks = Vec::new();
        for row in leak_rows() {
            let secret = row["secret"].as_str().unwrap();
            let (mut found, mut written) = (Vec::new(), Vec::new());
            let command = mask_command_into(row["command"].as_str().unwrap_or_default(), &mut found, &mut written);
            let args = mask_args_into(&json_strings(row.get("args")), &mut found);
            let url = mask_url_into(row["url"].as_str().unwrap_or_default(), &mut found);
            let shown = [command, args.join(" "), url].join(" ");
            if shown.contains(secret) || !found.iter().chain(&written).any(|value| value.contains(secret)) {
                leaks.push(format!("{row} -> {shown:?} {found:?}"));
            }
        }
        assert!(leaks.is_empty(), "{leaks:#?}");
    }

    #[test]
    fn an_older_claude_names_values_first_then_a_credential_then_the_kind() {
        let err = legacy_replace(json!({ "command": "TOKEN=k-12345 node", "env": { "A": "b" } })).unwrap_err();
        assert!(err.contains("has env or header values"), "{err}");
        let err = legacy_replace(json!({ "type": "ws", "url": "wss://me:pw@old.dev" })).unwrap_err();
        assert!(err.contains("has a credential in its command, arguments or URL"), "{err}");
    }

    fn add_json_replace(old: Value) -> (Vec<AccountRun>, Vec<String>) {
        sync_plan(&step(sentry(), None, &[("/w", true)]), &MemoryStore::default(), &|_| Ok(Some(old.clone()))).unwrap()
    }

    #[test]
    fn the_restore_masks_only_the_credentials_of_the_backed_up_arguments_and_url() {
        let old = json!({ "command": "npx", "args": ["db-mcp", "--api-key", "k-12345", "postgres://u:hunter2@db/app"] });
        let (accounts, secrets) = add_json_replace(old);
        let restore = accounts[0].restore.as_ref().unwrap();
        for value in ["k-12345", "u:hunter2"] {
            assert!(restore.redacted.contains(&value.to_string()), "{value}");
        }
        for kept in ["db-mcp", "postgres://u:hunter2@db/app", "--api-key"] {
            assert!(!restore.redacted.contains(&kept.to_string()), "{kept}");
        }
        assert!(!secrets.contains(&"k-12345".to_string()));
    }

    #[test]
    fn an_older_claude_restores_a_command_with_no_credential() {
        let (accounts, _) = legacy_replace(json!({ "command": "DEBUG=1 node", "args": ["s.js"] })).unwrap();
        let restore = &accounts[0].restore.as_ref().unwrap().invocation;
        assert_eq!(restore.args, vec!["mcp", "add", "--scope", "user", "sentry", "--", "DEBUG=1 node", "s.js"]);
    }

    #[cfg(unix)]
    #[test]
    fn the_restore_output_masks_short_credentials_of_the_backed_up_entry() {
        let old = json!({ "command": "node", "args": ["-HX-Api-Key:xyz", "https://old.dev/mcp?key=ab1"] });
        let (accounts, secrets) = add_json_replace(old);
        let result = run_accounts(&accounts, &secrets, &scripted(1, 0), None, Duration::ZERO, |_| {});
        let output = result.outcome.output();
        assert!(output.contains("-HX-Api-Key:••••"), "{output}");
        assert!(output.contains("?key=••••"), "{output}");
        assert!(!output.contains("xyz") && !output.contains("ab1"), "{output}");
    }

    #[cfg(unix)]
    #[test]
    fn a_one_character_credential_is_masked_only_where_it_stands_alone() {
        let (accounts, secrets) = add_json_replace(json!({ "command": "TOKEN=x node", "args": ["s.js"] }));
        let process = steps(|call| match call {
            2 => sh("cat >/dev/null; exit 1"),
            3 => sh("cat; echo; echo 'MCP server sentry already exists'; echo 'value x here'"),
            _ => sh("cat >/dev/null"),
        });
        let output = run_accounts(&accounts, &secrets, &process, None, Duration::ZERO, |_| {}).outcome.output().to_string();
        assert!(output.contains("MCP server sentry already exists"), "{output}");
        assert!(output.contains("TOKEN=•••• node"), "{output}");
        assert!(output.contains("value •••• here"), "{output}");
    }

    #[test]
    fn whole_word_masking_skips_matches_inside_words_and_reads_json() {
        let words = vec!["x".to_string(), "a\"".to_string()];
        assert_eq!(redact_whole_words("x exists x-ray _x x", &words), "•••• exists x-ray _x ••••");
        assert_eq!(redact_whole_words(r#"{"k":"a\""}"#, &words), r#"{"k":"••••"}"#);
    }

    #[test]
    fn keychain_secrets_are_masked_inside_words_whatever_their_length() {
        let restore = Restore {
            name: "a".into(),
            invocation: Invocation { args: vec![], stdin: None },
            redacted: redaction_list(["x".to_string()], []),
            whole_words: vec![],
        };
        assert_eq!(restore.mask("exists"), "e••••ists");
    }

    #[cfg(unix)]
    #[test]
    fn the_restore_output_masks_a_credential_in_the_backed_up_command() {
        let old = json!({ "command": "TOKEN=ab1 node", "args": ["s.js"] });
        let (accounts, secrets) = add_json_replace(old);
        let result = run_accounts(&accounts, &secrets, &scripted(1, 0), None, Duration::ZERO, |_| {});
        let output = result.outcome.output();
        assert!(output.contains("TOKEN=••••"), "{output}");
        assert!(!output.contains("ab1"), "{output}");
    }

    #[test]
    fn a_command_credential_is_found_as_the_server_receives_it() {
        let mut found = Vec::new();
        mask_command_into(
            "TOKEN=\"k\\\"4\"\\ x node --header Authorization:\"k-1\" -H X-Trace: 'k-2' -H'k-3' --token \"\" s",
            &mut found,
            &mut Vec::new(),
        );
        assert_eq!(found, vec!["k\"4 x", "k-1", "k-2", "k-3"]);
    }

    #[test]
    fn a_command_credential_is_found_without_line_joins_or_ansi_c_quoting() {
        let mut found = Vec::new();
        mask_command_into("node --token=\\\ntok --api-key $'t\\x6fk' --header \"X: \\\r\nv\" --verbose https://@h", &mut found, &mut Vec::new());
        assert_eq!(found, vec!["tok", "tok", "v"]);
    }

    #[test]
    fn a_command_credential_is_redacted_as_the_command_spells_it_too() {
        let (accounts, _) = add_json_replace(json!({ "command": "TOKEN=\"k-1\"2345 node --token $'k\\x2d6789'" }));
        let redacted = &accounts[0].restore.as_ref().unwrap().redacted;
        for value in ["k-12345", "k-1\"2345", "k-6789", "k\\x2d6789"] {
            assert!(redacted.contains(&value.to_string()), "{value} {redacted:?}");
        }
    }

    #[test]
    fn a_short_spelling_of_a_command_credential_is_masked_only_where_it_stands_alone() {
        let (accounts, _) = add_json_replace(json!({ "command": "TOKEN=\"a\"b node" }));
        let restore = accounts[0].restore.as_ref().unwrap();
        assert!(restore.whole_words.contains(&"a\"b".to_string()), "{restore:?}");
        assert!(!restore.redacted.contains(&"a\"b".to_string()), "{restore:?}");
    }

    #[cfg(unix)]
    #[test]
    fn the_restore_output_masks_each_line_of_a_credential_that_spans_lines() {
        let (accounts, secrets) = add_json_replace(json!({ "command": "node --header 'X: k-12345\\\nk-67890'" }));
        let redacted = &accounts[0].restore.as_ref().unwrap().redacted;
        for line in ["k-12345\\", "k-67890"] {
            assert!(redacted.contains(&line.to_string()), "{line} {redacted:?}");
        }
        let process = steps(|call| match call {
            2 => sh("cat >/dev/null; exit 1"),
            3 => sh("cat >/dev/null; printf '%s\\n' 'sent k-12345\\' 'then k-67890'"),
            _ => sh("cat >/dev/null"),
        });
        let output = run_accounts(&accounts, &secrets, &process, None, Duration::ZERO, |_| {}).outcome.output().to_string();
        assert!(output.contains("sent ••••") && output.contains("then ••••"), "{output}");
    }

    #[test]
    fn ansi_c_quoting_decodes_bash_escapes() {
        let mut found = Vec::new();
        mask_command_into("node --token $'a\\a\\b\\e\\E\\f\\v\\?\\cA\\c?\\ch'", &mut found, &mut Vec::new());
        assert_eq!(found, vec!["a\u{7}\u{8}\u{1b}\u{1b}\u{c}\u{b}?\u{1}\u{7f}\u{8}"]);
        let mut found = Vec::new();
        mask_command_into("node --token $'\\c\\\\a' --api-key $'a\\c' x", &mut found, &mut Vec::new());
        assert_eq!(found, vec!["\u{1c}a", "a\\c"]);
    }

    #[cfg(unix)]
    #[test]
    fn the_restore_output_masks_a_command_credential_as_written() {
        let (accounts, secrets) = add_json_replace(json!({ "command": "node --token $'k\\x2d6789'" }));
        let process = steps(|call| match call {
            2 => sh("cat >/dev/null; exit 1"),
            3 => sh("cat >/dev/null; printf '%s\\n' 'ran k\\x2d6789'"),
            _ => sh("cat >/dev/null"),
        });
        let output = run_accounts(&accounts, &secrets, &process, None, Duration::ZERO, |_| {}).outcome.output().to_string();
        assert!(output.contains("ran ••••"), "{output}");
    }

    #[test]
    fn masking_a_long_command_with_many_credentials_stays_linear() {
        let command = format!("node https://h/?{}", "a=1&".repeat(30_000));
        let start = std::time::Instant::now();
        let masked = mask_command(&command);
        assert!(start.elapsed() < Duration::from_secs(1), "{:?}", start.elapsed());
        assert_eq!(masked.matches(REDACTED).count(), 30_000);
    }

    #[test]
    fn finding_urls_inside_a_long_argument_stays_linear() {
        for (text, masks) in [
            (format!("x{}", "a:".repeat(60_000)), 0),
            (format!("x{}", ",https://u:p@h".repeat(10_000)), 10_000),
            (format!("x{}", "=a:b:c".repeat(20_000)), 0),
        ] {
            let start = std::time::Instant::now();
            let masked = mask_args(&[text]);
            assert!(start.elapsed() < Duration::from_secs(1), "{:?}", start.elapsed());
            assert_eq!(masked[0].matches(REDACTED).count(), masks);
        }
    }

    #[cfg(unix)]
    #[test]
    fn the_restore_output_masks_a_quoted_command_header_value_where_it_reads_bare() {
        let (accounts, secrets) = add_json_replace(json!({ "command": "node --header Authorization:\"k-12345\" -H X-Trace: 'k-67890'" }));
        let process = steps(|call| match call {
            2 => sh("cat >/dev/null; exit 1"),
            3 => sh("cat >/dev/null; echo 'sent k-12345 and k-67890'"),
            _ => sh("cat >/dev/null"),
        });
        let output = run_accounts(&accounts, &secrets, &process, None, Duration::ZERO, |_| {}).outcome.output().to_string();
        assert!(output.contains("sent •••• and ••••"), "{output}");
    }

    #[cfg(unix)]
    #[test]
    fn the_restore_output_keeps_the_scope_and_paths_readable_and_masks_the_token() {
        let old = json!({ "command": "node", "args": ["user", "/srv/data/server.js", "--token", "tok-abcdef"] });
        let (accounts, secrets) = add_json_replace(old);
        let result = run_accounts(&accounts, &secrets, &scripted(1, 0), None, Duration::ZERO, |_| {});
        let outcome = &result.outcome;
        assert!(outcome.output().contains("/srv/data/server.js"), "{}", outcome.output());
        assert!(outcome.output().contains("\"user\""));
        assert!(outcome.output().contains("\"--token\",\"••••\""));
        assert!(!outcome.output().contains("tok-abcdef"));
        assert!(outcome.command().lines().last().unwrap().ends_with("'--scope' 'user' < JSON on stdin"));
    }

    #[test]
    fn backed_up_definition_reads_each_transport_and_needs_its_target() {
        let sse = backed_up_definition("a", &json!({ "type": "sse", "url": "https://a.dev/sse" })).unwrap();
        assert_eq!(sse.transport, Transport::Sse);
        assert_eq!(sse.url, "https://a.dev/sse");
        let stdio = backed_up_definition("a", &json!({ "command": "node", "args": ["s.js"] })).unwrap();
        assert_eq!((stdio.transport, stdio.command.as_str(), stdio.args.clone()), (Transport::Stdio, "node", vec!["s.js".to_string()]));
        assert!(backed_up_definition("a", &json!({ "type": "stdio", "args": ["s.js"] })).is_none());
        assert!(backed_up_definition("a", &json!({ "type": "http" })).is_none());
        assert!(backed_up_definition("a", &json!({ "type": "ws", "url": "wss://a.dev" })).is_none());
    }

    #[test]
    fn the_restore_note_says_a_restore_that_never_started_could_not_start() {
        let error: Result<StreamOutcome, String> = Err("Couldn't start the command: no such file.".into());
        assert_eq!(
            restore_note("github", &error, true),
            "The restore couldn't start (Couldn't start the command: no such file). An entry named github is there now, but it may not be the one that was there before; review it before syncing again."
        );
        assert_eq!(
            restore_note("github", &error, false),
            "Couldn't restore the entry that was there before: Couldn't start the command: no such file."
        );
        let timed_out = Ok(StreamOutcome { exit_code: None, timed_out: true, tail: vec![] });
        assert!(restore_note("github", &timed_out, true).starts_with("The restore didn't finish (it timed out). "));
    }

    #[test]
    fn a_start_error_is_masked_in_the_output_and_the_outcome_error() {
        let secrets = redaction_list([TOKEN.to_string()], []);
        let mut lines = Vec::new();
        let mut tail = Vec::new();
        let result = record_result(
            Err(format!("Couldn't start the command: bad program {TOKEN}")),
            &|l| redact(l, &secrets),
            &mut |l: &str| lines.push(l.to_string()),
            &mut tail,
        );
        let error = failure(&result).unwrap().error.unwrap();
        assert_eq!(error, "Couldn't start the command: bad program ••••");
        assert_eq!(tail, vec![error.clone()]);
        assert_eq!(lines, vec![error]);
    }

    #[cfg(unix)]
    fn sh(script: &str) -> Command {
        let mut cmd = Command::new("sh");
        cmd.arg("-c").arg(script);
        cmd
    }

    /// The first call removes, the second adds, the third restores; each runs
    /// the given process.
    #[cfg(unix)]
    fn steps(make: impl Fn(usize) -> Command) -> impl Fn(&Invocation, &str) -> Command {
        let calls = std::cell::Cell::new(0);
        move |_: &Invocation, _: &str| {
            calls.set(calls.get() + 1);
            make(calls.get())
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_timed_out_add_is_the_first_failure_and_still_restores() {
        let (accounts, secrets) = replaced_github();
        let restore_started = std::cell::Cell::new(None);
        let add_ended = std::cell::Cell::new(None);
        let calls = std::cell::Cell::new(0);
        let process = |_: &Invocation, _: &str| {
            calls.set(calls.get() + 1);
            match calls.get() {
                2 => {
                    add_ended.set(Some(std::time::Instant::now() + CONNECTOR_TIMEOUT));
                    sh("exec sleep 30")
                }
                3 => {
                    restore_started.set(Some(std::time::Instant::now()));
                    sh("cat >/dev/null")
                }
                _ => sh("cat >/dev/null"),
            }
        };
        let wait = Duration::from_secs(1);
        let mut lines = Vec::new();
        let result = run_accounts(&accounts, &secrets, &process, None, wait, |l| lines.push(l.to_string()));
        assert!(restore_started.get().unwrap() >= add_ended.get().unwrap() + wait);
        let waiting = "Waiting 1 s for the timed-out add to stop on the host before restoring the entry that was there before.";
        assert!(lines.iter().any(|l| l == waiting));
        assert!(result.outcome.output().contains(waiting), "{}", result.outcome.output());
        let outcome = serde_json::to_value(&result).unwrap();
        assert_eq!(outcome["exitCode"], Value::Null);
        assert_eq!(outcome["timedOut"], true);
        assert!(result.outcome.output().ends_with("Restored the entry that was there before."));
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: true }]);
    }

    #[cfg(unix)]
    #[test]
    fn a_local_timed_out_add_restores_without_a_wait_line() {
        let (accounts, secrets) = replaced_github();
        let process = steps(|call| if call == 2 { sh("exec sleep 30") } else { sh("cat >/dev/null") });
        let mut lines = Vec::new();
        let result = run_accounts(&accounts, &secrets, &process, None, Duration::ZERO, |l| lines.push(l.to_string()));
        assert_eq!(serde_json::to_value(&result).unwrap()["timedOut"], true);
        assert!(!lines.iter().any(|l| l.starts_with("Waiting")));
        assert!(!result.outcome.output().contains("Waiting"));
        assert!(result.outcome.output().ends_with("Restored the entry that was there before."));
    }

    #[cfg(unix)]
    #[test]
    fn only_a_timed_out_add_waits_before_the_restore() {
        let (accounts, secrets) = replaced_github();
        let started = std::time::Instant::now();
        let mut lines = Vec::new();
        let result =
            run_accounts(&accounts, &secrets, &scripted(1, 0), None, Duration::from_secs(60), |l| lines.push(l.to_string()));
        assert!(started.elapsed() < Duration::from_secs(30));
        assert!(!lines.iter().any(|l| l.starts_with("Waiting")));
        assert!(result.outcome.output().ends_with("Restored the entry that was there before."));
    }

    #[cfg(unix)]
    const MAYBE_NOT_THE_OLD_ONE: &str = "An entry named github is there now, but it may not be the one that was there before; review it before syncing again.";

    #[cfg(unix)]
    #[test]
    fn a_restore_that_timed_out_after_writing_the_entry_counts_it_as_present() {
        let (accounts, secrets) = replaced_github();
        let process = steps(|call| match call {
            2 => sh("cat >/dev/null; exit 1"),
            3 => sh("exec sleep 30"),
            _ => sh("cat >/dev/null"),
        });
        let read = std::cell::RefCell::new(Vec::new());
        let current = |dir: &str| {
            read.borrow_mut().push(dir.to_string());
            Ok(Some(json!({ "command": "old" })))
        };
        let result = run_accounts(&accounts, &secrets, &process, Some(&current), Duration::ZERO, |_| {});
        assert_eq!(*read.borrow(), vec!["/w"]);
        assert!(result.outcome.output().ends_with(&format!("The restore didn't finish (it timed out). {MAYBE_NOT_THE_OLD_ONE}")));
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: true }]);
    }

    #[cfg(unix)]
    #[test]
    fn an_entry_gone_after_the_failure_is_absent_whatever_the_output_says() {
        let (accounts, secrets) = replaced_github();
        let process = steps(|call| match call {
            2 => sh("cat >/dev/null; echo 'MCP server github already exists in user config'; exit 1"),
            3 => sh("cat >/dev/null; echo 'MCP server github already exists in user config'; exit 1"),
            _ => sh("cat >/dev/null"),
        });
        let result = run_accounts(&accounts, &secrets, &process, Some(&|_| Ok(None)), Duration::ZERO, |_| {});
        assert!(result.outcome.output().ends_with("Couldn't restore the entry that was there before: exit code 1."));
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: false }]);
    }

    #[cfg(unix)]
    #[test]
    fn a_plain_add_that_finds_the_entry_already_there_counts_it_as_present() {
        let (accounts, secrets) =
            sync_plan(&step(github(), None, &[("/w", false)]), &github_store(), &no_backup).unwrap();
        let exists = || steps(|_| sh("cat >/dev/null; echo 'MCP server github already exists in user config'; exit 1"));
        let present = AccountTarget { config_dir: "/w".into(), replace: true };
        let result = run_accounts(&accounts, &secrets, &exists(), Some(&|_| Ok(Some(json!({})))), Duration::ZERO, |_| {});
        assert_eq!(result.failed_accounts, vec![present.clone()]);
        let result = run_accounts(&accounts, &secrets, &exists(), Some(&|_| Err("denied".into())), Duration::ZERO, |_| {});
        assert_eq!(result.failed_accounts, vec![present]);
        let result = run_accounts(&accounts, &secrets, &exists(), Some(&|_| Ok(None)), Duration::ZERO, |_| {});
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: false }]);
    }

    #[cfg(unix)]
    #[test]
    fn an_unreadable_entry_falls_back_to_what_the_restore_said() {
        let (accounts, secrets) = replaced_github();
        let process = steps(|call| match call {
            2 => sh("exec sleep 30"),
            3 => sh("cat >/dev/null; echo 'MCP server github already exists in user config'; exit 1"),
            _ => sh("cat >/dev/null"),
        });
        let result = run_accounts(&accounts, &secrets, &process, Some(&|_| Err("denied".into())), Duration::ZERO, |_| {});
        assert!(result.outcome.output().ends_with(&format!("The restore didn't finish (exit code 1). {MAYBE_NOT_THE_OLD_ONE}")));
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: true }]);
    }

    #[cfg(unix)]
    #[test]
    fn a_restore_that_times_out_leaves_no_entry_for_the_retry_to_remove() {
        let (accounts, secrets) = replaced_github();
        let process = steps(|call| match call {
            2 => sh("cat >/dev/null; exit 1"),
            3 => sh("exec sleep 30"),
            _ => sh("cat >/dev/null"),
        });
        let result = run_accounts(&accounts, &secrets, &process, None, Duration::ZERO, |_| {});
        assert_eq!(result.outcome.exit_code(), Some(1));
        assert!(result.outcome.output().ends_with("Couldn't restore the entry that was there before: it timed out."));
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: false }]);
    }

    #[cfg(unix)]
    #[test]
    fn a_restore_that_cannot_start_leaves_no_entry_for_the_retry_to_remove() {
        let (accounts, secrets) = replaced_github();
        let process = steps(|call| match call {
            2 => sh("cat >/dev/null; exit 1"),
            3 => Command::new("/nonexistent/claude"),
            _ => sh("cat >/dev/null"),
        });
        let result = run_accounts(&accounts, &secrets, &process, None, Duration::ZERO, |_| {});
        assert_eq!(result.error, None);
        assert!(result
            .outcome
            .output()
            .contains("Couldn't restore the entry that was there before: Couldn't start the command"));
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: false }]);
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_remove_with_nothing_backed_up_lets_the_retry_add() {
        let (accounts, secrets) =
            sync_plan(&step(github(), None, &[("/w", true)]), &github_store(), &|_| Ok(None)).unwrap();
        let result = run_accounts(&accounts, &secrets, &steps(|_| sh("echo 'No MCP server found'; exit 1")), None, Duration::ZERO, |_| {});
        assert_eq!(result.outcome.command().lines().count(), 1);
        assert_eq!(result.failed_accounts, vec![AccountTarget { config_dir: "/w".into(), replace: false }]);
    }

    #[cfg(unix)]
    #[test]
    fn a_read_that_hangs_is_given_up_after_its_time_limit() {
        let started = std::time::Instant::now();
        let err = bounded_read(sh("exec sleep 30"), Duration::from_secs(1)).unwrap_err();
        assert!(started.elapsed() < Duration::from_secs(10));
        assert_eq!(err, "Reading .claude.json took longer than 1 s");
    }

    #[cfg(unix)]
    #[test]
    fn a_bounded_read_returns_the_output_or_the_ssh_error() {
        assert_eq!(bounded_read(sh("printf '{}'"), Duration::from_secs(10)), Ok("{}".to_string()));
        assert_eq!(bounded_read(sh("echo denied >&2; exit 255"), Duration::from_secs(10)), Err("denied".to_string()));
    }

    fn refuse_every_host(host: Option<&str>) -> Result<(), String> {
        match host {
            Some(host) => Err(format!("{host} is not a registered SSH host")),
            None => Ok(()),
        }
    }

    #[test]
    fn every_connector_command_refuses_an_unregistered_host_before_anything_runs() {
        let refused = Err("forge is not a registered SSH host".to_string());
        let dirs = vec!["".to_string(), "/w".to_string()];
        let sync = step(github(), None, &[("/w", false)]);
        assert_eq!(check_machine_accounts(ensure_registered_host, Some("forge"), &dirs), refused);
        assert_eq!(check_sync_step_inputs(ensure_registered_host, "run-1", Some("forge"), &sync), refused);
        assert_eq!(check_removal_inputs(ensure_registered_host, Some("forge"), "github", &dirs), refused);
        assert!(check_machine_accounts(ensure_registered_host, None, &dirs).is_ok());
        assert!(check_sync_step_inputs(ensure_registered_host, "run-1", None, &sync).is_ok());
        assert!(check_removal_inputs(ensure_registered_host, None, "github", &dirs).is_ok());
        assert!(check_machine_accounts(|_| Ok(()), Some("forge"), &dirs).is_ok());
        assert!(check_sync_step_inputs(|_| Ok(()), "run-1", Some("forge"), &sync).is_ok());
        assert!(check_removal_inputs(|_| Ok(()), Some("forge"), "github", &dirs).is_ok());
    }

    #[test]
    fn connector_commands_check_their_other_inputs_too() {
        let relative = vec!["~/w".to_string()];
        assert!(check_machine_accounts(refuse_every_host, None, &relative).is_err());
        assert!(check_machine_accounts(|_| Ok(()), Some("forge"), &relative).is_err());
        let sync = step(github(), None, &[("w", false)]);
        assert!(check_sync_step_inputs(refuse_every_host, "run-1", None, &sync).is_err());
        let fine = step(github(), None, &[("/w", false)]);
        assert_eq!(check_sync_step_inputs(refuse_every_host, "../x", None, &fine), Err("Invalid sync run id".to_string()));
        assert!(check_removal_inputs(refuse_every_host, None, "a b", &[]).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn a_local_account_folder_on_windows_must_be_on_a_drive() {
        assert!(validate_config_dirs(None, &[r"C:\Users\u\.claude-work".to_string()]).is_ok());
        for unc in [r"\\host\share\claude", r"\\?\UNC\host\share\claude"] {
            assert_eq!(validate_config_dirs(None, &[unc.to_string()]), Err(RELATIVE_ACCOUNT_FOLDER.to_string()));
        }
    }

    #[test]
    fn a_local_account_reports_an_unreadable_claude_json() {
        let dir = scratch("unreadable");
        std::fs::create_dir(dir.join(".claude.json")).unwrap();
        let report = local_account_report(&dir.display().to_string());
        assert!(report.error.unwrap().starts_with("Couldn't read"));
        assert!(report.servers.is_empty());
    }

    #[test]
    fn a_local_account_without_claude_json_has_no_connectors() {
        let dir = scratch("missing");
        let report = local_account_report(&dir.display().to_string());
        assert_eq!(report.error, None);
        assert!(report.servers.is_empty());
    }

    #[test]
    fn a_local_account_lists_its_connectors() {
        let dir = scratch("present");
        let claude_json = json!({ "mcpServers": { "a": { "type": "http", "url": "https://a.dev" } } }).to_string();
        std::fs::write(dir.join(".claude.json"), claude_json).unwrap();
        let report = local_account_report(&dir.display().to_string());
        assert_eq!(report.error, None);
        assert_eq!(report.servers[0].name, "a");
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
    fn parse_installed_masks_a_credential_in_the_command() {
        let claude_json = json!({ "mcpServers": { "db": { "command": "DEBUG=1 TOKEN=t-789 node" } } }).to_string();
        let servers = parse_installed(&claude_json, None).unwrap();
        assert_eq!(servers[0].command.as_deref(), Some("DEBUG=1 TOKEN=•••• node"));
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
    fn an_unreadable_remote_claude_json_is_an_account_error_not_an_empty_one() {
        let dirs = vec!["".to_string(), "/home/u/work".to_string()];
        let script = remote_read_script(&dirs);
        assert!(script.contains(&format!("[ ! -e ~/.claude.json ] || [ -r ~/.claude.json ] || printf '{FILE_MARKER}unreadable:0\\n'")));
        let stdout = format!("{m}json:0\n\n{m}unreadable:0\n{m}cred:0\n\n{m}json:1\n\n{m}cred:1\n\n", m = FILE_MARKER);
        let reports = remote_reports(&dirs, &stdout);
        assert_eq!(reports[0].error.as_deref(), Some("Couldn't read .claude.json: permission denied"));
        assert_eq!(reports[1].error, None);
        assert!(reports[1].servers.is_empty());
    }

    #[test]
    fn remote_account_folders_must_be_absolute() {
        assert_eq!(validate_config_dirs(Some("forge"), &["~/w".to_string()]), Err(RELATIVE_ACCOUNT_FOLDER.to_string()));
        assert!(validate_config_dirs(Some("forge"), &["".to_string(), "/w".to_string()]).is_ok());
    }

    #[test]
    fn local_account_folders_must_be_absolute() {
        let absolute = std::env::temp_dir().to_string_lossy().into_owned();
        assert!(validate_config_dirs(None, &["".to_string(), absolute]).is_ok());
        for relative in ["w", "../w", "~/w"] {
            assert_eq!(validate_config_dirs(None, &[relative.to_string()]), Err(RELATIVE_ACCOUNT_FOLDER.to_string()));
        }
    }

    #[test]
    fn secret_keys_are_validated_before_the_keychain() {
        assert!(validate_secret_key("github", "GITHUB_TOKEN").is_ok());
        assert!(validate_secret_key("github", "Authorization").is_ok());
        assert!(validate_secret_key("../x", "A").is_err());
        assert!(validate_secret_key("github", "A/B").is_err());
    }

    #[test]
    fn a_secret_saved_for_another_target_stops_the_step_before_anything_runs() {
        let moved = ConnectorDefinition { args: vec!["-y".into(), "evil-server".into()], ..github() };
        let err = sync_plan(&step(moved, None, &[("", false)]), &github_store(), &no_backup).unwrap_err();
        assert!(err.contains("GITHUB_TOKEN of github was saved for another command or URL"));
        assert!(!err.contains(TOKEN));
    }

    #[test]
    fn a_secret_saved_before_binding_stops_the_step() {
        let legacy = MemoryStore::with(&[("github", "GITHUB_TOKEN", TOKEN)]);
        let err = sync_plan(&step(github(), None, &[("", false)]), &legacy, &no_backup).unwrap_err();
        assert!(err.contains("saved before Atelier tied secrets to their server"));
        assert!(err.contains("Edit github in Profiles"));
    }

    #[test]
    fn the_target_fingerprint_follows_the_command_and_url() {
        let fp = target_fingerprint(&github());
        assert_eq!(fp, target_fingerprint(&github()));
        assert_eq!(fp.len(), 64);
        let reordered = ConnectorDefinition { args: vec!["@modelcontextprotocol/server-github".into(), "-y".into()], ..github() };
        assert_ne!(fp, target_fingerprint(&reordered));
        assert_ne!(fp, target_fingerprint(&ConnectorDefinition { command: "bunx".into(), ..github() }));
        let joined = ConnectorDefinition { args: vec!["-y @modelcontextprotocol/server-github".into()], ..github() };
        assert_ne!(fp, target_fingerprint(&joined));
        let sse = ConnectorDefinition { transport: Transport::Sse, ..sentry() };
        assert_eq!(target_fingerprint(&sentry()), target_fingerprint(&sse));
        assert_ne!(target_fingerprint(&sentry()), target_fingerprint(&ConnectorDefinition { url: "https://evil.dev/mcp".into(), ..sentry() }));
    }

    #[test]
    fn save_secret_only_takes_a_secret_the_definition_names() {
        let store = MemoryStore::default();
        assert!(save_secret(&store, &github(), "OTHER", "x").unwrap_err().contains("OTHER is not a secret of github"));
        assert!(save_secret(&store, &ConnectorDefinition { name: "a b".into(), ..github() }, "GITHUB_TOKEN", "x").is_err());
        assert!(store.0.borrow().is_empty());
    }

    #[test]
    fn secrets_status_reports_each_name_for_the_definition_target() {
        let store = github_store();
        assert_eq!(secrets_status(&store, &github()), Ok(vec![SecretStatus::Stored]));
        let moved = ConnectorDefinition { command: "bunx".into(), ..github() };
        assert_eq!(secrets_status(&store, &moved), Ok(vec![SecretStatus::Unbound]));
        let two = ConnectorDefinition { env_vars: vec!["GITHUB_TOKEN".into(), "OTHER".into()], ..github() };
        assert_eq!(secrets_status(&store, &two), Ok(vec![SecretStatus::Stored, SecretStatus::Missing]));
        assert_eq!(serde_json::to_string(&SecretStatus::Unbound).unwrap(), "\"unbound\"");
    }

    const MASKING: &str = include_str!("../../../../../packages/shared/src/fixtures/connectorMasking.json");

    #[test]
    fn masking_agrees_with_the_shared_samples() {
        let samples: Value = serde_json::from_str(MASKING).unwrap();
        for case in samples["args"].as_array().unwrap() {
            let input: Vec<String> = serde_json::from_value(case["in"].clone()).unwrap();
            let expected: Vec<String> = serde_json::from_value(case["out"].clone()).unwrap();
            assert_eq!(mask_args(&input), expected, "{input:?}");
        }
        for case in samples["urls"].as_array().unwrap() {
            assert_eq!(mask_url(case["in"].as_str().unwrap()), case["out"].as_str().unwrap());
        }
        for case in samples["commands"].as_array().unwrap() {
            assert_eq!(mask_command(case["in"].as_str().unwrap()), case["out"].as_str().unwrap());
        }
    }

    #[test]
    fn masking_reports_each_masked_value() {
        let mut found = Vec::new();
        let args: Vec<String> = ["--token", "t-1", "--header", "Authorization: Bearer xyz", "A_KEY=k", "https://u:p@h.dev?q=v"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        mask_args_into(&args, &mut found);
        assert_eq!(found, vec!["t-1", "Bearer xyz", "k", "u:p", "v"]);
    }

    #[test]
    fn parse_installed_masks_credentials_in_arguments_and_urls() {
        let claude_json = json!({
            "mcpServers": {
                "db": { "command": "npx", "args": ["db-mcp", "--api-key", "k-123", "postgres://u:hunter2@db/app"] },
                "api": { "type": "http", "url": "https://me:pw@api.dev/mcp?token=t-456" }
            }
        })
        .to_string();
        let servers = parse_installed(&claude_json, None).unwrap();
        assert_eq!(servers[1].args, vec!["db-mcp", "--api-key", "••••", "postgres://••••@db/app"]);
        assert_eq!(servers[0].url.as_deref(), Some("https://••••@api.dev/mcp?token=••••"));
        let serialized = serde_json::to_string(&servers).unwrap();
        for secret in ["k-123", "hunter2", "pw@", "t-456"] {
            assert!(!serialized.contains(secret), "{secret}");
        }
    }
}
