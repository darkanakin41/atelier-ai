use crate::commands::agents::{hide_window, INSTALL_DIRS};
use crate::commands::claude_config_dir::{local_config_home, profile_dir, remote_config_home};
use crate::commands::id_validation::is_safe_id;
use crate::commands::remote_file::{write_local_file, write_remote_file};
use crate::commands::ssh::{
    ensure_registered_host, shell_quote, ssh_exec_batch, ssh_run, HostCheck, SSH_CONNECT_TIMEOUT_SECS,
};
use crate::AppError;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::OnceLock;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// The install recipes are data shared with the frontend, which shows the
/// same commands in the sync review before they run.
const RECIPES_JSON: &str = include_str!("../../../src/lib/agentRecipes.json");

pub const SYNC_OUTPUT_EVENT: &str = "agent-sync-output";
/// A native installer downloads a ~100 MB binary; a slow link needs minutes.
const SYNC_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const TAIL_LINES: usize = 40;
const TICK: Duration = Duration::from_millis(100);
/// Between two looks at a process that closed its output, usually because it is about to exit.
const CLOSED_TICK: Duration = Duration::from_millis(5);
/// How long output may keep arriving after the process exits, from a child it
/// left behind that still holds the pipe.
const DRAIN_AFTER_EXIT: Duration = Duration::from_millis(500);
const AUTO_UPDATER_KEY: &str = "DISABLE_AUTOUPDATER";
/// The remote limit trails the local one, so a step that runs long is
/// reported as timed out locally rather than as killed remotely.
const REMOTE_GRACE: Duration = Duration::from_secs(10);
/// How long a restore waits, best effort, for a timed-out remote step to stop
/// where the host has GNU `timeout`: the grace, plus the ssh `ConnectTimeout`
/// that can start the remote limit later than the local one. `ConnectTimeout`
/// bounds the TCP connect and the banner, not authentication or the remote
/// shell's startup, so after a slow login the remote step may still run when
/// the wait ends.
pub(crate) const REMOTE_OVERRUN: Duration = Duration::from_secs(REMOTE_GRACE.as_secs() + SSH_CONNECT_TIMEOUT_SECS);

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum VersionRule {
    Latest,
    Stable,
    Pinned,
}

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SyncAction {
    Install,
    Update,
}

#[derive(Deserialize, Debug, Default)]
struct PlatformRecipe {
    install: HashMap<VersionRule, String>,
    #[serde(default)]
    update: HashMap<VersionRule, String>,
}

#[derive(Deserialize, Debug)]
struct AgentRecipe {
    posix: Option<PlatformRecipe>,
    windows: Option<PlatformRecipe>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Platform {
    Posix,
    Windows,
}

/// What to run, as structured data: the command itself is always built from
/// the recipe, never taken from the webview.
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentSyncStep {
    agent: String,
    action: SyncAction,
    rule: VersionRule,
    version: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentSyncOutcome {
    command: String,
    exit_code: Option<i32>,
    timed_out: bool,
    output: String,
}

impl AgentSyncOutcome {
    /// Keeps the last `tail_lines` of `lines` as the output.
    pub(crate) fn new(command: String, exit_code: Option<i32>, timed_out: bool, lines: &[String], tail_lines: usize) -> Self {
        let output = lines[lines.len().saturating_sub(tail_lines)..].join("\n");
        Self { command, exit_code, timed_out, output }
    }

    #[cfg(all(test, unix))]
    pub(crate) fn exit_code(&self) -> Option<i32> {
        self.exit_code
    }

    #[cfg(all(test, unix))]
    pub(crate) fn command(&self) -> &str {
        &self.command
    }

    #[cfg(all(test, unix))]
    pub(crate) fn output(&self) -> &str {
        &self.output
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SyncOutputLine<'a> {
    pub(crate) id: &'a str,
    pub(crate) line: &'a str,
}

#[derive(Debug, PartialEq)]
pub(crate) struct StreamOutcome {
    pub(crate) exit_code: Option<i32>,
    pub(crate) timed_out: bool,
    pub(crate) tail: Vec<String>,
}

fn recipes() -> &'static HashMap<String, AgentRecipe> {
    static RECIPES: OnceLock<HashMap<String, AgentRecipe>> = OnceLock::new();
    RECIPES.get_or_init(|| serde_json::from_str(RECIPES_JSON).expect("agentRecipes.json is valid"))
}

fn is_valid_version(version: &str) -> bool {
    let (release, prerelease) = match version.split_once('-') {
        Some((release, pre)) => (release, Some(pre)),
        None => (version, None),
    };
    let parts: Vec<&str> = release.split('.').collect();
    let release_ok = (2..=4).contains(&parts.len())
        && parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()));
    let prerelease_ok =
        prerelease.is_none_or(|pre| !pre.is_empty() && pre.chars().all(|c| c.is_ascii_alphanumeric() || c == '.'));
    release_ok && prerelease_ok
}

fn recipe_command(step: &AgentSyncStep, platform: Platform) -> Result<String, String> {
    let recipe = recipes().get(&step.agent).ok_or_else(|| format!("Unknown agent: {}", step.agent))?;
    let platform_recipe = match platform {
        Platform::Posix => recipe.posix.as_ref(),
        Platform::Windows => recipe.windows.as_ref(),
    }
    .ok_or_else(|| format!("Atelier has no installer it can run for {} here; install it by hand", step.agent))?;
    let update = (step.action == SyncAction::Update).then(|| platform_recipe.update.get(&step.rule)).flatten();
    let template = update
        .or_else(|| platform_recipe.install.get(&step.rule))
        .ok_or_else(|| format!("{} has no installer for this version rule", step.agent))?;
    if step.rule != VersionRule::Pinned {
        return Ok(template.clone());
    }
    match step.version.as_deref() {
        Some(version) if is_valid_version(version) => Ok(template.replace("{version}", version)),
        _ => Err("A pinned version must look like 2.1.40".to_string()),
    }
}

/// A non-interactive shell often lacks the installer folders on PATH, so a
/// fresh install's `claude update` would not resolve without them.
fn posix_script(command: &str) -> String {
    let dirs = INSTALL_DIRS.iter().map(|dir| format!("$HOME/{dir}")).collect::<Vec<_>>().join(":");
    format!("PATH=\"{dirs}:$PATH\"; export PATH; {command}")
}

fn windows_script(command: &str) -> String {
    let dirs = INSTALL_DIRS
        .iter()
        .map(|dir| format!("$env:USERPROFILE\\{};", dir.replace('/', "\\")))
        .collect::<String>();
    format!("$env:Path = \"{dirs}\" + $env:Path; {command}")
}

/// The ssh argument for a remote step. The login shell may be fish or csh,
/// so all it parses is `sh -c '<decoder>'` with no backslash or nested quote;
/// the step travels base64-encoded and runs in `sh`. It first takes the PATH
/// the user's interactive login shell sets, as agent detection sees it, so an
/// npm or nvm install resolves; a marker skips rc-file noise, and a value
/// with an entry that is empty or not absolute keeps the plain PATH. Killing
/// the local ssh client leaves the remote side running, so `timeout`, where
/// the host has it, kills the remote step: GNU `timeout` kills its whole
/// process group, BusyBox `timeout` only the step's shell. A tty (`ssh -tt`) would
/// hang the remote side up too, but it would echo the stdin payload, which
/// carries connector secrets.
pub(crate) fn remote_step_command(command: &str, timeout: Duration) -> String {
    let login_path = "p=\"$(\"$SHELL\" -l -i -c 'printf \"ATELIER_PATH=%s\\n\" \"$PATH\"' </dev/null 2>/dev/null \
                      | sed -n 's/^ATELIER_PATH=//p' | tail -n 1)\"; \
                      case \":$p\" in *:[!/]*|*:) ;; *) PATH=\"$p\" ;; esac; ";
    let script = shell_quote(&format!("{login_path}{}", posix_script(command)));
    let limit = (timeout + REMOTE_GRACE).as_secs();
    let guarded = format!(
        "if command -v timeout >/dev/null 2>&1; then exec timeout -s KILL {limit} sh -c {script}; fi; exec sh -c {script}"
    );
    let encoded = STANDARD.encode(guarded);
    format!(
        "sh -c 'b={encoded}; s=\"$(printf %s \"$b\" | base64 -d 2>/dev/null || printf %s \"$b\" | base64 -D 2>/dev/null \
         || printf %s \"$b\" | openssl base64 -d -A)\" && exec sh -c \"$s\"'"
    )
}

/// A sync step runs in its own process group, where an ssh password prompt
/// on the terminal would stop the step until the timeout, and in the app
/// nothing could answer it: `BatchMode=yes` fails fast instead.
pub(crate) fn remote_step_process(host: &str, command: &str, timeout: Duration) -> Command {
    ssh_exec_batch(host, &remote_step_command(command, timeout))
}

fn step_process(host: Option<&str>, command: &str) -> Command {
    match host {
        Some(host) => remote_step_process(host, command, SYNC_TIMEOUT),
        None if cfg!(target_os = "windows") => {
            let mut cmd = Command::new("powershell.exe");
            cmd.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", &windows_script(command)]);
            hide_window(&mut cmd);
            cmd
        }
        None => {
            let mut cmd = Command::new("sh");
            cmd.arg("-c").arg(posix_script(command));
            cmd
        }
    }
}

/// Runs `cmd`, calling `on_line` for each stdout or stderr line as it comes.
/// Without `stdin` the process reads /dev/null, so a prompt can't hang it.
pub(crate) fn run_streaming(
    mut cmd: Command,
    stdin: Option<Vec<u8>>,
    timeout: Duration,
    mut on_line: impl FnMut(&str),
) -> Result<StreamOutcome, String> {
    cmd.stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    lead_process_group(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("Couldn't start the command: {e}"))?;
    if let (Some(bytes), Some(mut pipe)) = (stdin, child.stdin.take()) {
        thread::spawn(move || {
            let _ = pipe.write_all(&bytes);
        });
    }
    let (tx, rx) = mpsc::channel::<String>();
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [
        child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>),
        child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>),
    ];
    for pipe in pipes.into_iter().flatten() {
        let tx = tx.clone();
        thread::spawn(move || forward_lines(pipe, &tx));
    }
    drop(tx);

    let mut tail = VecDeque::with_capacity(TAIL_LINES);
    let end = follow(&mut child, &rx, timeout, kill_tree, || false, |line| {
        on_line(&line);
        if tail.len() == TAIL_LINES {
            tail.pop_front();
        }
        tail.push_back(line);
        ControlFlow::Continue(())
    })?;
    let exit_code = if let StreamEnd::Exited(status) = end { status.code() } else { None };
    Ok(StreamOutcome { exit_code, timed_out: matches!(end, StreamEnd::TimedOut), tail: tail.into() })
}

pub(crate) enum StreamEnd {
    Exited(ExitStatus),
    TimedOut,
    Stopped,
}

/// Hands over what the process sends until it has ended. `kill` ends it at the
/// timeout, when `is_stopped` says so, or as soon as `on_item` breaks.
pub(crate) fn follow<T>(
    child: &mut Child,
    rx: &Receiver<T>,
    timeout: Duration,
    kill: fn(&mut Child),
    is_stopped: impl Fn() -> bool,
    mut on_item: impl FnMut(T) -> ControlFlow<()>,
) -> Result<StreamEnd, String> {
    let deadline = Instant::now() + timeout;
    let mut exited_at: Option<Instant> = None;
    let mut cut_short = None;
    loop {
        let is_closed = match rx.recv_timeout(TICK) {
            Ok(item) => {
                if on_item(item).is_break() {
                    kill(child);
                    break;
                }
                false
            }
            Err(RecvTimeoutError::Timeout) => false,
            Err(RecvTimeoutError::Disconnected) => true,
        };
        let now = Instant::now();
        if exited_at.is_none() && child.try_wait().map_err(|e| e.to_string())?.is_some() {
            exited_at = Some(now);
        }
        if let Some(at) = exited_at {
            if is_closed || now.duration_since(at) >= DRAIN_AFTER_EXIT {
                break;
            }
            continue;
        }
        if is_stopped() {
            cut_short = Some(StreamEnd::Stopped);
        } else if now >= deadline {
            cut_short = Some(StreamEnd::TimedOut);
        }
        if cut_short.is_some() {
            kill(child);
            break;
        }
        if is_closed {
            thread::sleep(CLOSED_TICK);
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    Ok(cut_short.unwrap_or(StreamEnd::Exited(status)))
}

/// Lets `kill_tree` reach the command's own children on Unix.
pub(crate) fn lead_process_group(_cmd: &mut Command) {
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(_cmd, 0);
}

/// An installer's own children would outlive the shell and keep the output
/// pipes open. On Unix only a child that leads its own process group takes
/// them along (see `lead_process_group`); on Windows `taskkill /T` walks the tree while the parent
/// is still alive to find it.
pub(crate) fn kill_tree(child: &mut Child) {
    #[cfg(unix)]
    if let Ok(pgid) = libc::pid_t::try_from(child.id()) {
        // SAFETY: kill(2) only takes plain integers; a negative pid signals the group the child leads.
        unsafe { libc::kill(-pgid, libc::SIGKILL) };
    }
    #[cfg(windows)]
    {
        let mut taskkill = Command::new("taskkill");
        taskkill.args(["/T", "/F", "/PID", &child.id().to_string()]);
        hide_window(&mut taskkill);
        let _ = taskkill.status();
    }
    let _ = child.kill();
}

/// A carriage return redraws a progress line in place; only the text after
/// the last one is what a terminal would show.
pub(crate) fn shown_line(line: &str) -> &str {
    line.trim_end_matches(['\n', '\r']).rsplit('\r').next().unwrap_or_default()
}

fn forward_lines(pipe: Box<dyn Read + Send>, tx: &mpsc::Sender<String>) {
    let mut reader = BufReader::new(pipe);
    let mut buf = Vec::new();
    while reader.read_until(b'\n', &mut buf).is_ok_and(|n| n > 0) {
        let line = shown_line(&String::from_utf8_lossy(&buf)).to_string();
        buf.clear();
        if !line.trim().is_empty() && tx.send(line).is_err() {
            return;
        }
    }
}

/// Returns whether the settings changed; a root that is not an object is
/// left unchanged. Turning the updater back on only removes the key; the
/// caller passes `false` only where Atelier set it.
pub(crate) fn set_auto_updater_disabled(settings: &mut Value, disabled: bool) -> bool {
    let Some(root) = settings.as_object_mut() else { return false };
    if disabled {
        let env = root.entry("env").or_insert_with(|| Value::Object(Map::new()));
        if !env.is_object() {
            *env = Value::Object(Map::new());
        }
        let Some(env) = env.as_object_mut() else { return false };
        if env.contains_key(AUTO_UPDATER_KEY) {
            return false;
        }
        env.insert(AUTO_UPDATER_KEY.to_string(), Value::String("1".to_string()));
        return true;
    }
    let Some(env) = root.get_mut("env").and_then(Value::as_object_mut) else { return false };
    if env.remove(AUTO_UPDATER_KEY).is_none() {
        return false;
    }
    if env.is_empty() {
        root.remove("env");
    }
    true
}

/// An empty file counts as an empty object. Anything else that isn't a JSON
/// object is an error, so a caller never replaces a file it can't read back.
pub(crate) fn parse_settings(name: &str, text: &str) -> Result<Value, AppError> {
    if text.trim().is_empty() {
        return Ok(Value::Object(Map::new()));
    }
    let settings: Value =
        serde_json::from_str(text).map_err(|e| AppError::parse(format!("{name} is not valid JSON: {e}")))?;
    if !settings.is_object() {
        return Err(AppError::parse(format!("{name} is not a JSON object")));
    }
    Ok(settings)
}

/// The new file body, or `None` when nothing changes.
fn edited_settings(text: &str, disabled: bool) -> Result<Option<String>, AppError> {
    let mut settings = parse_settings("settings.json", text)?;
    if !set_auto_updater_disabled(&mut settings, disabled) {
        return Ok(None);
    }
    serde_json::to_string_pretty(&settings).map(Some).map_err(AppError::parse)
}

/// A file's text, or an empty string when it does not exist. Any other read
/// failure is an error, so an unreadable file is never taken for an empty one.
pub(crate) fn read_if_exists(path: &Path) -> std::io::Result<String> {
    match std::fs::read_to_string(path) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(String::new()),
        other => other,
    }
}

pub(crate) fn read_settings(path: &Path) -> Result<String, AppError> {
    read_if_exists(path).map_err(|e| AppError::io(format!("Couldn't read {}: {e}", path.display())))
}

/// A local account folder from the webview. On Windows only a drive path
/// counts: a UNC path (`\\host\share`) would make Atelier reach a network
/// share, and Windows would offer it the user's credentials.
pub(crate) fn is_local_absolute_dir(dir: &str) -> bool {
    let path = Path::new(dir);
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        let on_drive = matches!(
            path.components().next(),
            Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
        );
        if !on_drive {
            return false;
        }
    }
    path.is_absolute()
}

/// An SSH host's account folder: the remote shell is POSIX whatever this
/// machine is.
pub(crate) fn is_remote_absolute_dir(dir: &str) -> bool {
    dir.starts_with('/')
}

pub(crate) const RELATIVE_ACCOUNT_FOLDER: &str = "An account folder must be an absolute path";

pub(crate) fn check_run_id(run_id: &str) -> Result<(), String> {
    if !is_safe_id(run_id) {
        return Err("Invalid sync run id".to_string());
    }
    Ok(())
}

/// The account folder comes from the webview: it must be absolute and must
/// already exist, as Claude Code creates it, never Atelier.
fn local_settings_path(config_dir: Option<&str>) -> Result<PathBuf, AppError> {
    if profile_dir(config_dir).is_some_and(|dir| !is_local_absolute_dir(dir)) {
        return Err(AppError::parse(RELATIVE_ACCOUNT_FOLDER));
    }
    let home = local_config_home(config_dir);
    if !home.is_dir() {
        return Err(AppError::io(format!("{} does not exist", home.display())));
    }
    Ok(home.join("settings.json"))
}

fn set_local_auto_updater(config_dir: Option<&str>, disabled: bool) -> Result<bool, AppError> {
    let path = local_settings_path(config_dir)?;
    let text = read_settings(&path)?;
    let Some(body) = edited_settings(&text, disabled)? else { return Ok(false) };
    write_local_file(&path, &body)?;
    Ok(true)
}

/// Prints nothing for a missing file, and fails for a file `cat` can't read.
pub(crate) fn remote_read_command(path: &str) -> String {
    format!("[ -e {path} ] || exit 0; cat {path}")
}

pub(crate) fn read_remote_file(host: &str, path: &str) -> Result<Vec<u8>, AppError> {
    ssh_run(host, &remote_read_command(path))
}

/// Writes back what `edit` returns, or nothing for `None`. Returns whether it
/// wrote. Refuses text that is not UTF-8: writing it back would corrupt it.
pub(crate) fn edit_remote_settings(
    host: &str,
    path: &str,
    read: impl FnOnce(&str, &str) -> Result<Vec<u8>, AppError>,
    edit: impl FnOnce(&str) -> Result<Option<String>, AppError>,
    write: impl FnOnce(&str, &str, &str) -> Result<(), AppError>,
) -> Result<bool, AppError> {
    let text = String::from_utf8(read(host, path)?)
        .map_err(|e| AppError::parse(format!("{path} on {host} is not valid UTF-8: {e}")))?;
    let Some(body) = edit(&text)? else { return Ok(false) };
    write(host, path, &body)?;
    Ok(true)
}

/// Checks every input of `run_agent_sync_step` before it runs anything and
/// returns the command to run.
fn sync_step_command(
    check_host: HostCheck,
    run_id: &str,
    host: Option<&str>,
    step: &AgentSyncStep,
) -> Result<String, String> {
    check_run_id(run_id)?;
    check_host(host)?;
    let platform = if host.is_none() && cfg!(target_os = "windows") { Platform::Windows } else { Platform::Posix };
    recipe_command(step, platform)
}

/// Runs one install or update step on this machine or an SSH host and streams
/// each output line as an `agent-sync-output` event tagged with `run_id`.
#[tauri::command]
pub async fn run_agent_sync_step(
    app: AppHandle,
    run_id: String,
    host: Option<String>,
    step: AgentSyncStep,
) -> Result<AgentSyncOutcome, String> {
    let command = sync_step_command(ensure_registered_host, &run_id, host.as_deref(), &step)?;
    tauri::async_runtime::spawn_blocking(move || {
        let outcome = run_streaming(step_process(host.as_deref(), &command), None, SYNC_TIMEOUT, |line| {
            let _ = app.emit(SYNC_OUTPUT_EVENT, SyncOutputLine { id: &run_id, line });
        })?;
        Ok(AgentSyncOutcome {
            command,
            exit_code: outcome.exit_code,
            timed_out: outcome.timed_out,
            output: outcome.tail.join("\n"),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The checks `set_claude_auto_updater` makes before it reads or writes
/// anything; a local folder is checked by `local_settings_path`.
fn check_auto_updater_inputs(check_host: HostCheck, host: Option<&str>, config_dir: Option<&str>) -> Result<(), AppError> {
    if host.is_some() && profile_dir(config_dir).is_some_and(|dir| !is_remote_absolute_dir(dir)) {
        return Err(AppError::parse(RELATIVE_ACCOUNT_FOLDER));
    }
    check_host(host).map_err(AppError::parse)
}

/// Sets or clears `env.DISABLE_AUTOUPDATER` in one Claude account's
/// settings.json. Returns whether the file changed: `false` when disabling
/// means the user had already set it.
#[tauri::command]
pub async fn set_claude_auto_updater(
    host: Option<String>,
    config_dir: Option<String>,
    disabled: bool,
) -> Result<bool, AppError> {
    check_auto_updater_inputs(ensure_registered_host, host.as_deref(), config_dir.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || match host {
        None => set_local_auto_updater(config_dir.as_deref(), disabled),
        Some(host) => {
            let path = format!("{}/settings.json", remote_config_home(config_dir.as_deref()));
            edit_remote_settings(
                &host,
                &path,
                read_remote_file,
                |text| edited_settings(text, disabled),
                write_remote_file,
            )
        }
    })
    .await
    .map_err(AppError::io)?
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use serde_json::json;

    fn step(agent: &str, action: SyncAction, rule: VersionRule, version: Option<&str>) -> AgentSyncStep {
        AgentSyncStep { agent: agent.into(), action, rule, version: version.map(str::to_string) }
    }

    #[test]
    fn every_recipe_parses() {
        assert!(recipes().contains_key("claude"));
        assert!(recipes()["opencode"].windows.is_none());
        assert!(recipes()["codex"].posix.is_none());
    }

    #[test]
    fn claude_commands_follow_the_vendor_installer() {
        use SyncAction::*;
        use VersionRule::*;
        assert_eq!(
            recipe_command(&step("claude", Install, Latest, None), Platform::Posix).unwrap(),
            "curl -fsSL https://claude.ai/install.sh | bash"
        );
        assert_eq!(recipe_command(&step("claude", Update, Latest, None), Platform::Posix).unwrap(), "claude update");
        assert_eq!(
            recipe_command(&step("claude", Update, Stable, None), Platform::Posix).unwrap(),
            "curl -fsSL https://claude.ai/install.sh | bash -s stable"
        );
        assert_eq!(
            recipe_command(&step("claude", Update, Pinned, Some("2.1.40")), Platform::Posix).unwrap(),
            "curl -fsSL https://claude.ai/install.sh | bash -s 2.1.40"
        );
        assert_eq!(
            recipe_command(&step("claude", Install, Pinned, Some("2.1.40")), Platform::Windows).unwrap(),
            "& ([scriptblock]::Create((irm https://claude.ai/install.ps1))) 2.1.40"
        );
    }

    #[test]
    fn opencode_update_reruns_its_installer() {
        assert_eq!(
            recipe_command(&step("opencode", SyncAction::Update, VersionRule::Pinned, Some("0.15.2")), Platform::Posix)
                .unwrap(),
            "curl -fsSL https://opencode.ai/v2/install | bash -s -- --no-modify-path --version 0.15.2"
        );
    }

    #[test]
    fn steps_without_a_runnable_recipe_are_refused() {
        use SyncAction::*;
        use VersionRule::*;
        assert!(recipe_command(&step("opencode", Install, Latest, None), Platform::Windows).is_err());
        assert!(recipe_command(&step("codex", Install, Latest, None), Platform::Posix).is_err());
        assert!(recipe_command(&step("rm -rf ~", Install, Latest, None), Platform::Posix).is_err());
        assert!(recipe_command(&step("opencode", Install, Stable, None), Platform::Posix).is_err());
    }

    #[test]
    fn a_pinned_step_needs_a_plain_version() {
        use SyncAction::*;
        use VersionRule::*;
        assert!(recipe_command(&step("claude", Install, Pinned, None), Platform::Posix).is_err());
        assert!(recipe_command(&step("claude", Install, Pinned, Some("2.1.40; rm -rf ~")), Platform::Posix).is_err());
        assert!(recipe_command(&step("claude", Install, Pinned, Some("$(id)")), Platform::Posix).is_err());
        assert!(recipe_command(&step("claude", Install, Pinned, Some("1.0.0-beta.2")), Platform::Posix).is_ok());
    }

    #[test]
    fn is_valid_version_accepts_dotted_numbers_with_an_optional_prerelease() {
        assert!(is_valid_version("2.1.40"));
        assert!(is_valid_version("0.15"));
        assert!(is_valid_version("1.0.0-rc.1"));
        assert!(!is_valid_version(""));
        assert!(!is_valid_version("2"));
        assert!(!is_valid_version("v2.1.0"));
        assert!(!is_valid_version("2.1.0 --force"));
        assert!(!is_valid_version("2..1"));
        assert!(!is_valid_version("1.0.0-"));
    }

    #[test]
    fn posix_script_puts_the_installer_folders_first_on_path() {
        assert_eq!(
            posix_script("claude update"),
            "PATH=\"$HOME/.local/bin:$HOME/.opencode/bin:$PATH\"; export PATH; claude update"
        );
    }

    #[test]
    fn windows_script_puts_the_installer_folders_first_on_path() {
        assert_eq!(
            windows_script("claude update"),
            "$env:Path = \"$env:USERPROFILE\\.local\\bin;$env:USERPROFILE\\.opencode\\bin;\" + $env:Path; claude update"
        );
    }

    #[test]
    fn a_remote_step_runs_through_sh_over_ssh_without_prompting() {
        let cmd = step_process(Some("forge"), "claude update");
        let args: Vec<String> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(cmd.get_program(), "ssh");
        let batch = args.iter().position(|a| a == "BatchMode=yes").expect("BatchMode=yes present");
        assert!(batch < args.iter().position(|a| a == "BatchMode=no").unwrap());
        let host_at = args.iter().position(|a| a == "--").unwrap() + 1;
        assert_eq!(args[host_at], "forge");
        assert_eq!(args[host_at + 1], remote_step_command("claude update", SYNC_TIMEOUT));
    }

    fn decoded_step(remote: &str) -> String {
        let encoded = remote.strip_prefix("sh -c 'b=").unwrap().split(';').next().unwrap();
        String::from_utf8(STANDARD.decode(encoded).unwrap()).unwrap()
    }

    #[test]
    fn a_remote_step_takes_the_login_shell_path_and_a_remote_time_limit() {
        let step = decoded_step(&remote_step_command("claude update", Duration::from_secs(60)));
        assert!(step.contains("exec timeout -s KILL 70 sh -c"));
        assert!(step.contains("$SHELL"));
        assert!(step.contains(" -l -i -c "));
        assert!(step.contains("claude update"));
    }

    #[test]
    fn the_login_shell_parses_one_single_quoted_span_without_backslashes() {
        let remote = remote_step_command("atelier-fake-agent \"it's\" \\ done", Duration::from_secs(60));
        assert!(remote.starts_with("sh -c '") && remote.ends_with('\''));
        assert_eq!(remote.matches('\'').count(), 2);
        assert!(!remote.contains('\\'));
        assert!(!remote.contains('\n'));
    }

    #[cfg(unix)]
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("atelier-agent-sync-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[cfg(unix)]
    fn executable(path: &Path, body: &str) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::write(path, body).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    /// A fake `$SHELL` that runs its `-c` script with a PATH holding a tool
    /// the plain PATH lacks, between the noise rc files print.
    #[cfg(unix)]
    fn fake_login_shell(dir: &Path, login_path: &str) -> PathBuf {
        let shell = dir.join("fake-shell");
        executable(
            &shell,
            &format!("#!/bin/sh\necho 'motd noise'\nPATH='{login_path}' /bin/sh -c \"$4\"\necho 'logout junk'\n"),
        );
        shell
    }

    #[cfg(unix)]
    fn run_remote_step(
        login: &str,
        dir: &Path,
        shell: &Path,
        command: &str,
        stdin: Option<Vec<u8>>,
    ) -> (StreamOutcome, Vec<String>) {
        run_remote_step_on_path(login, dir, shell, command, stdin, "/usr/bin:/bin")
    }

    #[cfg(unix)]
    fn run_remote_step_on_path(
        login: &str,
        dir: &Path,
        shell: &Path,
        command: &str,
        stdin: Option<Vec<u8>>,
        path: &str,
    ) -> (StreamOutcome, Vec<String>) {
        let mut cmd = Command::new(login);
        cmd.arg("-c")
            .arg(remote_step_command(command, Duration::from_secs(30)))
            .env("SHELL", shell)
            .env("HOME", dir)
            .env("PATH", path);
        let mut lines = Vec::new();
        let outcome = run_streaming(cmd, stdin, Duration::from_secs(20), |l| lines.push(l.to_string())).unwrap();
        (outcome, lines)
    }

    /// Runs the remote command as each login shell found here would, since
    /// sshd hands it to the user's login shell, which may be fish or csh.
    #[cfg(unix)]
    #[test]
    fn a_remote_step_resolves_a_binary_only_the_login_shell_path_has() {
        let dir = scratch("login-path");
        let bin = dir.join("bin");
        std::fs::create_dir(&bin).unwrap();
        executable(&bin.join("atelier-fake-agent"), "#!/bin/sh\necho \"agent ran with '$1'\"\n");
        let shell = fake_login_shell(&dir, &format!("{}:/usr/bin:/bin", bin.display()));
        let logins = ["/bin/sh", "bash", "zsh", "fish", "csh", "tcsh"];
        let available: Vec<&str> =
            logins.into_iter().filter(|login| Command::new(login).arg("-c").arg("true").output().is_ok()).collect();
        assert!(available.contains(&"/bin/sh"));
        for login in available {
            let (outcome, lines) = run_remote_step(login, &dir, &shell, "atelier-fake-agent \"it's\"", None);
            assert_eq!(outcome.exit_code, Some(0), "{login}: {lines:?}");
            assert_eq!(lines, vec!["agent ran with 'it's'"], "{login}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_remote_step_leaves_stdin_to_the_step() {
        let dir = scratch("stdin");
        let shell = fake_login_shell(&dir, "/usr/bin:/bin");
        let payload = b"{\"type\":\"stdio\"}\n".to_vec();
        let (outcome, lines) = run_remote_step("sh", &dir, &shell, "cat", Some(payload));
        assert_eq!(outcome.exit_code, Some(0));
        assert_eq!(lines, vec!["{\"type\":\"stdio\"}"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_remote_step_keeps_the_plain_path_when_the_login_shell_path_is_not_a_path() {
        let dir = scratch("garbage-path");
        let shell = dir.join("fake-shell");
        executable(&shell, "#!/bin/sh\necho 'ATELIER_PATH=/usr/bin:garbage here'\necho 'logout junk'\n");
        let (outcome, lines) = run_remote_step("sh", &dir, &shell, "echo \"$PATH\"", None);
        assert_eq!(outcome.exit_code, Some(0));
        assert_eq!(lines, vec![format!("{h}/.local/bin:{h}/.opencode/bin:/usr/bin:/bin", h = dir.display())]);
    }

    #[cfg(unix)]
    #[test]
    fn a_remote_step_keeps_the_plain_path_when_a_login_shell_path_entry_is_empty_or_relative() {
        let dir = scratch("bad-entries");
        let plain = format!("{h}/.local/bin:{h}/.opencode/bin:/usr/bin:/bin", h = dir.display());
        let login_paths = ["~/bin:/usr/bin", "bin:/usr/bin:/bin", "/usr/bin::/bin", "/usr/bin:/bin:", ":/usr/bin", ""];
        for (i, login_path) in login_paths.into_iter().enumerate() {
            let shell = dir.join(format!("fake-shell-{i}"));
            executable(&shell, &format!("#!/bin/sh\necho 'ATELIER_PATH={login_path}'\n"));
            let (outcome, lines) = run_remote_step("sh", &dir, &shell, "echo \"$PATH\"", None);
            assert_eq!(outcome.exit_code, Some(0), "{login_path}");
            assert_eq!(lines, vec![plain.clone()], "{login_path}");
        }
    }

    #[cfg(unix)]
    fn real_program(name: &str) -> Option<String> {
        let out = Command::new("sh").arg("-c").arg(format!("command -v {name}")).output().ok()?;
        let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
        (out.status.success() && path.starts_with('/')).then_some(path)
    }

    /// Runs `echo decoded` with a `base64` first on PATH that runs `body`.
    #[cfg(unix)]
    fn run_with_fake_base64(name: &str, body: &str) -> (StreamOutcome, Vec<String>) {
        let dir = scratch(name);
        let bin = dir.join("bin");
        std::fs::create_dir(&bin).unwrap();
        executable(&bin.join("base64"), body);
        let shell = fake_login_shell(&dir, "/usr/bin:/bin");
        run_remote_step_on_path("sh", &dir, &shell, "echo decoded", None, &format!("{}:/usr/bin:/bin", bin.display()))
    }

    #[cfg(unix)]
    #[test]
    fn a_remote_step_decodes_with_base64_capital_d_when_base64_d_fails() {
        let real = real_program("base64").expect("base64 on PATH");
        let (outcome, lines) =
            run_with_fake_base64("base64-capital-d", &format!("#!/bin/sh\n[ \"$1\" = -D ] && exec {real} -d\nexit 1\n"));
        assert_eq!(outcome.exit_code, Some(0), "{lines:?}");
        assert_eq!(lines, vec!["decoded"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_remote_step_decodes_with_openssl_when_base64_cannot() {
        if real_program("openssl").is_none() {
            return;
        }
        let (outcome, lines) = run_with_fake_base64("base64-openssl", "#!/bin/sh\nexit 1\n");
        assert_eq!(outcome.exit_code, Some(0), "{lines:?}");
        assert_eq!(lines, vec!["decoded"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_remote_step_ignores_what_the_login_shell_prints_around_the_path() {
        let dir = scratch("noisy-path");
        let shell = fake_login_shell(&dir, "/opt/tools/bin:/usr/bin:/bin");
        let (outcome, lines) = run_remote_step("sh", &dir, &shell, "echo \"$PATH\"", None);
        assert_eq!(outcome.exit_code, Some(0));
        assert_eq!(lines, vec![format!("{h}/.local/bin:{h}/.opencode/bin:/opt/tools/bin:/usr/bin:/bin", h = dir.display())]);
    }

    #[cfg(unix)]
    #[test]
    fn a_remote_step_keeps_the_plain_path_when_the_login_shell_prints_nothing() {
        let dir = scratch("no-shell");
        let (outcome, lines) = run_remote_step("sh", &dir, &dir.join("missing-shell"), "echo \"$PATH\"", None);
        assert_eq!(outcome.exit_code, Some(0));
        assert_eq!(lines, vec![format!("{h}/.local/bin:{h}/.opencode/bin:/usr/bin:/bin", h = dir.display())]);
    }

    #[cfg(unix)]
    #[test]
    fn run_streaming_reports_each_line_and_the_exit_code() {
        let mut cmd = Command::new("sh");
        cmd.arg("-c").arg("echo one; echo two >&2; printf 'three\\r\\n'; exit 3");
        let mut seen = Vec::new();
        let outcome = run_streaming(cmd, None, Duration::from_secs(10), |line| seen.push(line.to_string())).unwrap();
        seen.sort();
        assert_eq!(seen, vec!["one", "three", "two"]);
        assert_eq!(outcome.exit_code, Some(3));
        assert!(!outcome.timed_out);
        assert_eq!(outcome.tail.len(), 3);
    }

    #[cfg(unix)]
    #[test]
    fn run_streaming_writes_stdin_then_closes_it() {
        let mut cmd = Command::new("sh");
        cmd.arg("-c").arg("cat");
        let mut seen = Vec::new();
        let outcome =
            run_streaming(cmd, Some(b"secret\n".to_vec()), Duration::from_secs(10), |l| seen.push(l.to_string()))
                .unwrap();
        assert_eq!(seen, vec!["secret"]);
        assert_eq!(outcome.exit_code, Some(0));
    }

    #[cfg(unix)]
    #[test]
    fn run_streaming_kills_a_command_past_its_timeout() {
        let mut cmd = Command::new("sh");
        cmd.arg("-c").arg("echo started; exec sleep 30");
        let started = Instant::now();
        let outcome = run_streaming(cmd, None, Duration::from_millis(400), |_| {}).unwrap();
        assert!(outcome.timed_out);
        assert_eq!(outcome.tail, vec!["started"]);
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[cfg(unix)]
    #[test]
    fn run_streaming_kills_a_command_that_closed_its_output_past_its_timeout() {
        let mut cmd = Command::new("sh");
        cmd.arg("-c").arg("exec sleep 30 >/dev/null 2>&1");
        let started = Instant::now();
        assert!(run_streaming(cmd, None, Duration::from_millis(300), |_| {}).unwrap().timed_out);
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[cfg(target_os = "linux")]
    pub(crate) fn is_gone(pid: &str) -> bool {
        match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
            Err(_) => true,
            Ok(stat) => stat.rsplit(')').next().is_some_and(|rest| rest.trim_start().starts_with('Z')),
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn run_streaming_kills_the_children_of_a_command_past_its_timeout() {
        let mut cmd = Command::new("sh");
        cmd.arg("-c").arg("sleep 30 & echo $!; wait");
        let started = Instant::now();
        let outcome = run_streaming(cmd, None, Duration::from_millis(400), |_| {}).unwrap();
        assert!(outcome.timed_out);
        assert!(started.elapsed() < Duration::from_secs(5));
        let pid = outcome.tail[0].clone();
        let deadline = Instant::now() + Duration::from_secs(3);
        while !is_gone(&pid) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(50));
        }
        assert!(is_gone(&pid), "sleep {pid} outlived the timeout");
    }

    #[cfg(unix)]
    #[test]
    fn run_streaming_keeps_only_the_last_lines() {
        let mut cmd = Command::new("sh");
        cmd.arg("-c").arg("i=0; while [ $i -lt 100 ]; do echo line$i; i=$((i+1)); done");
        let outcome = run_streaming(cmd, None, Duration::from_secs(10), |_| {}).unwrap();
        assert_eq!(outcome.tail.len(), TAIL_LINES);
        assert_eq!(outcome.tail.last().map(String::as_str), Some("line99"));
    }

    #[test]
    fn run_streaming_reports_a_command_that_cannot_start() {
        let cmd = Command::new("atelier-no-such-program");
        assert!(run_streaming(cmd, None, Duration::from_secs(1), |_| {}).is_err());
    }

    #[test]
    fn disabling_the_updater_adds_the_env_key_and_keeps_the_rest() {
        let mut settings = json!({ "model": "opus", "env": { "FOO": "1" } });
        assert!(set_auto_updater_disabled(&mut settings, true));
        assert_eq!(settings, json!({ "model": "opus", "env": { "FOO": "1", "DISABLE_AUTOUPDATER": "1" } }));
    }

    #[test]
    fn disabling_the_updater_creates_env_when_missing() {
        let mut settings = json!({});
        assert!(set_auto_updater_disabled(&mut settings, true));
        assert_eq!(settings, json!({ "env": { "DISABLE_AUTOUPDATER": "1" } }));
    }

    #[test]
    fn disabling_an_updater_the_user_already_disabled_changes_nothing() {
        let mut settings = json!({ "env": { "DISABLE_AUTOUPDATER": "true" } });
        assert!(!set_auto_updater_disabled(&mut settings, true));
        assert_eq!(settings, json!({ "env": { "DISABLE_AUTOUPDATER": "true" } }));
    }

    #[test]
    fn enabling_the_updater_removes_the_key_and_an_emptied_env() {
        let mut settings = json!({ "model": "opus", "env": { "DISABLE_AUTOUPDATER": "1" } });
        assert!(set_auto_updater_disabled(&mut settings, false));
        assert_eq!(settings, json!({ "model": "opus" }));

        let mut kept = json!({ "env": { "DISABLE_AUTOUPDATER": "1", "FOO": "1" } });
        assert!(set_auto_updater_disabled(&mut kept, false));
        assert_eq!(kept, json!({ "env": { "FOO": "1" } }));
    }

    #[test]
    fn enabling_an_updater_that_is_not_disabled_changes_nothing() {
        let mut settings = json!({ "env": { "FOO": "1" } });
        assert!(!set_auto_updater_disabled(&mut settings, false));
    }

    #[test]
    fn a_settings_root_that_is_not_an_object_is_left_unchanged() {
        let mut settings = json!(["a"]);
        assert!(!set_auto_updater_disabled(&mut settings, true));
        assert_eq!(settings, json!(["a"]));
    }

    #[test]
    fn edited_settings_refuses_invalid_json() {
        let err = edited_settings("{ \"env\": ", true).unwrap_err();
        assert!(err.message.starts_with("settings.json is not valid JSON"));
    }

    #[test]
    fn edited_settings_refuses_a_root_that_is_not_an_object() {
        for text in ["[1, 2]", "\"text\"", "3", "null"] {
            let err = edited_settings(text, true).unwrap_err();
            assert_eq!(err.message, "settings.json is not a JSON object", "{text}");
        }
    }

    #[test]
    fn edited_settings_starts_an_empty_file_from_an_object() {
        let body = edited_settings("  \n", true).unwrap().unwrap();
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap(), json!({ "env": { "DISABLE_AUTOUPDATER": "1" } }));
        assert_eq!(edited_settings("{\"env\":{\"DISABLE_AUTOUPDATER\":\"1\"}}", true).unwrap(), None);
    }

    #[test]
    fn read_if_exists_is_empty_only_for_a_missing_file() {
        let dir = std::env::temp_dir().join(format!("atelier-read-if-exists-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(read_if_exists(&dir.join("missing")).unwrap(), "");
        std::fs::write(dir.join("present"), "x").unwrap();
        assert_eq!(read_if_exists(&dir.join("present")).unwrap(), "x");
        assert!(read_if_exists(&dir).is_err());
    }

    #[test]
    fn a_remote_read_prints_nothing_for_a_missing_file_and_fails_otherwise() {
        assert_eq!(
            remote_read_command("'/w'/settings.json"),
            "[ -e '/w'/settings.json ] || exit 0; cat '/w'/settings.json"
        );
    }

    fn disable_remotely(read: Result<&[u8], AppError>) -> (Result<bool, AppError>, Option<String>) {
        let mut written = None;
        let result = edit_remote_settings(
            "box",
            "~/.claude/settings.json",
            |_, _| read.map(<[u8]>::to_vec),
            |text| edited_settings(text, true),
            |host, path, body| {
                assert_eq!((host, path), ("box", "~/.claude/settings.json"));
                written = Some(body.to_string());
                Ok(())
            },
        );
        (result, written)
    }

    #[test]
    fn a_remote_settings_file_that_cannot_be_read_back_is_never_written() {
        for (read, code) in [
            (Ok(&b"{\"model\":\"\xff\"}"[..]), "parse_error"),
            (Ok(&b"{\"model\":"[..]), "parse_error"),
            (Err(AppError::ssh("connection lost")), "ssh_error"),
        ] {
            let (result, written) = disable_remotely(read);
            assert_eq!(result.unwrap_err().code, code);
            assert_eq!(written, None);
        }
    }

    #[test]
    fn a_valid_remote_settings_file_is_written_only_when_it_changes() {
        let (changed, written) = disable_remotely(Ok(b"{\"model\":\"opus\"}"));
        assert!(changed.unwrap());
        let written: Value = serde_json::from_str(&written.unwrap()).unwrap();
        assert_eq!(written, json!({ "model": "opus", "env": { "DISABLE_AUTOUPDATER": "1" } }));

        let (changed, written) = disable_remotely(Ok(b"{\"env\":{\"DISABLE_AUTOUPDATER\":\"1\"}}"));
        assert!(!changed.unwrap());
        assert_eq!(written, None);
    }

    #[test]
    fn a_failed_remote_write_is_reported() {
        let result = edit_remote_settings(
            "box",
            "p",
            |_, _| Ok(Vec::new()),
            |_| Ok(Some("{}".into())),
            |_, _, _| Err(AppError::ssh("connection lost")),
        );
        assert_eq!(result.unwrap_err().code, "ssh_error");
    }

    fn refuse_every_host(host: Option<&str>) -> Result<(), String> {
        match host {
            Some(host) => Err(format!("{host} is not a registered SSH host")),
            None => Ok(()),
        }
    }

    #[test]
    fn a_sync_step_on_an_unregistered_host_is_refused_before_anything_runs() {
        let latest = step("claude", SyncAction::Update, VersionRule::Latest, None);
        assert_eq!(
            sync_step_command(ensure_registered_host, "run-1", Some("forge"), &latest),
            Err("forge is not a registered SSH host".to_string())
        );
        assert_eq!(sync_step_command(|_| Ok(()), "run-1", Some("forge"), &latest), Ok("claude update".to_string()));
        assert!(sync_step_command(ensure_registered_host, "run-1", None, &latest).is_ok());
    }

    #[test]
    fn a_sync_step_checks_its_run_id_and_version_too() {
        let latest = step("claude", SyncAction::Update, VersionRule::Latest, None);
        assert_eq!(sync_step_command(|_| Ok(()), "../x", None, &latest), Err("Invalid sync run id".to_string()));
        let bad = step("claude", SyncAction::Install, VersionRule::Pinned, Some("$(id)"));
        assert!(sync_step_command(|_| Ok(()), "run-1", Some("forge"), &bad).is_err());
    }

    #[test]
    fn the_auto_updater_on_an_unregistered_host_is_refused_before_anything_runs() {
        let err = check_auto_updater_inputs(ensure_registered_host, Some("forge"), Some("/home/u/w")).unwrap_err();
        assert_eq!(err.message, "forge is not a registered SSH host");
        assert!(check_auto_updater_inputs(refuse_every_host, None, Some("/home/u/w")).is_ok());
        assert!(check_auto_updater_inputs(|_| Ok(()), Some("forge"), Some("/home/u/w")).is_ok());
        let err = check_auto_updater_inputs(|_| Ok(()), Some("forge"), Some("~/w")).unwrap_err();
        assert_eq!(err.message, RELATIVE_ACCOUNT_FOLDER);
    }

    #[cfg(windows)]
    #[test]
    fn a_local_account_folder_on_windows_must_be_on_a_drive() {
        assert!(is_local_absolute_dir(r"C:\Users\u\.claude-work"));
        assert!(is_local_absolute_dir(r"\\?\C:\Users\u\.claude-work"));
        assert!(!is_local_absolute_dir(r"\\host\share\claude"));
        assert!(!is_local_absolute_dir(r"\\?\UNC\host\share\claude"));
        assert!(!is_local_absolute_dir(r"\\.\pipe\claude"));
        assert!(!is_local_absolute_dir(r"Users\u"));
        let err = local_settings_path(Some(r"\\host\share\claude")).unwrap_err();
        assert_eq!(err.message, RELATIVE_ACCOUNT_FOLDER);
    }

    #[test]
    fn a_local_account_folder_must_be_absolute() {
        let err = local_settings_path(Some("relative/dir")).unwrap_err();
        assert_eq!(err.message, RELATIVE_ACCOUNT_FOLDER);
    }

    #[test]
    fn a_missing_local_account_folder_is_refused_and_not_created() {
        let dir = std::env::temp_dir().join(format!("atelier-no-such-account-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let dir_text = dir.display().to_string();
        assert!(set_local_auto_updater(Some(&dir_text), true).unwrap_err().message.ends_with("does not exist"));
        assert!(!dir.exists());
    }

    #[test]
    fn the_local_auto_updater_edits_settings_and_keeps_the_rest() {
        let dir = std::env::temp_dir().join(format!("atelier-account-edit-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let dir_text = dir.display().to_string();
        let file = dir.join("settings.json");
        std::fs::write(&file, "{\"model\":\"opus\"}").unwrap();
        assert!(set_local_auto_updater(Some(&dir_text), true).unwrap());
        let written: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(written, json!({ "model": "opus", "env": { "DISABLE_AUTOUPDATER": "1" } }));
        assert!(!set_local_auto_updater(Some(&dir_text), true).unwrap());
        assert!(set_local_auto_updater(Some(&dir_text), false).unwrap());
        let restored: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(restored, json!({ "model": "opus" }));
    }

    #[test]
    fn the_local_auto_updater_leaves_a_settings_file_it_cannot_parse_or_read() {
        let dir = std::env::temp_dir().join(format!("atelier-account-bad-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let dir_text = dir.display().to_string();
        let file = dir.join("settings.json");
        std::fs::write(&file, "[\"keep\"]").unwrap();
        assert!(set_local_auto_updater(Some(&dir_text), true).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "[\"keep\"]");

        std::fs::remove_file(&file).unwrap();
        std::fs::create_dir(&file).unwrap();
        assert!(set_local_auto_updater(Some(&dir_text), true).unwrap_err().message.starts_with("Couldn't read"));
        assert!(file.is_dir());
    }

    #[test]
    fn disabling_the_updater_replaces_a_non_object_env() {
        let mut settings = json!({ "env": "broken" });
        assert!(set_auto_updater_disabled(&mut settings, true));
        assert_eq!(settings, json!({ "env": { "DISABLE_AUTOUPDATER": "1" } }));
    }

    #[test]
    fn a_remote_overrun_is_the_grace_plus_the_ssh_connect_timeout() {
        assert_eq!(REMOTE_OVERRUN, REMOTE_GRACE + Duration::from_secs(SSH_CONNECT_TIMEOUT_SECS));
    }

    #[test]
    fn a_remote_account_folder_must_be_a_posix_absolute_path() {
        assert!(is_remote_absolute_dir("/home/me/.claude"));
        for dir in [r"C:\x", "C:/x", r"\\h\s", "~/w", "w", ""] {
            assert!(!is_remote_absolute_dir(dir), "accepted {dir:?}");
        }
    }
}
