use crate::commands::agents::{hide_window, INSTALL_DIRS};
use crate::commands::claude_config_dir::{local_config_home, profile_dir, remote_config_home};
use crate::commands::id_validation::is_safe_id;
use crate::commands::remote_file::write_remote_file;
use crate::commands::ssh::{shell_quote, ssh_exec, ssh_run};
use crate::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, RecvTimeoutError};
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
/// How long output may keep arriving after the process exits, from a child it
/// left behind that still holds the pipe.
const DRAIN_AFTER_EXIT: Duration = Duration::from_millis(500);
const AUTO_UPDATER_KEY: &str = "DISABLE_AUTOUPDATER";
/// The remote limit trails the local one, so a step that runs long is
/// reported as timed out locally rather than as killed remotely.
const REMOTE_GRACE: Duration = Duration::from_secs(10);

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

    #[cfg(test)]
    pub(crate) fn exit_code(&self) -> Option<i32> {
        self.exit_code
    }

    #[cfg(test)]
    pub(crate) fn command(&self) -> &str {
        &self.command
    }

    #[cfg(test)]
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

/// The ssh argument for a remote step. The script runs in `sh` so a fish or
/// csh login shell still parses it, with the PATH the user's interactive
/// login shell sets, as agent detection sees it, so an npm or nvm install
/// resolves. Killing the local ssh client leaves the remote side running, so
/// GNU `timeout`, where the host has it, kills the remote process group. A
/// tty (`ssh -tt`) would hang the remote side up too, but it would echo the
/// stdin payload, which carries connector secrets.
pub(crate) fn remote_step_command(command: &str, timeout: Duration) -> String {
    let login_path = "p=\"$(\"$SHELL\" -l -i -c 'printf \"%s\\n\" \"$PATH\"' </dev/null 2>/dev/null | tail -n 1)\"; \
                      if [ -n \"$p\" ]; then PATH=\"$p\"; fi; ";
    let script = shell_quote(&format!("{login_path}{}", posix_script(command)));
    let limit = (timeout + REMOTE_GRACE).as_secs();
    let guarded = format!(
        "if command -v timeout >/dev/null 2>&1; then exec timeout -s KILL {limit} sh -c {script}; fi; exec sh -c {script}"
    );
    format!("sh -c {}", shell_quote(&guarded))
}

fn step_process(host: Option<&str>, command: &str) -> Command {
    match host {
        Some(host) => ssh_exec(host, &remote_step_command(command, SYNC_TIMEOUT)),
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
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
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

    let deadline = Instant::now() + timeout;
    let mut exited_at: Option<Instant> = None;
    let mut timed_out = false;
    let mut tail = VecDeque::with_capacity(TAIL_LINES);
    loop {
        match rx.recv_timeout(TICK) {
            Ok(line) => {
                on_line(&line);
                if tail.len() == TAIL_LINES {
                    tail.pop_front();
                }
                tail.push_back(line);
            }
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {}
        }
        let now = Instant::now();
        if exited_at.is_none() && child.try_wait().map_err(|e| e.to_string())?.is_some() {
            exited_at = Some(now);
        }
        if exited_at.is_some_and(|at| now.duration_since(at) >= DRAIN_AFTER_EXIT) {
            break;
        }
        if exited_at.is_none() && now >= deadline {
            kill_tree(&mut child);
            timed_out = true;
            break;
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    Ok(StreamOutcome { exit_code: if timed_out { None } else { status.code() }, timed_out, tail: tail.into() })
}

/// An installer's own children would outlive the shell and keep the output
/// pipes open. On Unix the child leads its own process group (see
/// `run_streaming`); on Windows `taskkill /T` walks the tree while the parent
/// is still alive to find it.
fn kill_tree(child: &mut Child) {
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
fn forward_lines(pipe: Box<dyn Read + Send>, tx: &mpsc::Sender<String>) {
    let mut reader = BufReader::new(pipe);
    let mut buf = Vec::new();
    while reader.read_until(b'\n', &mut buf).is_ok_and(|n| n > 0) {
        let text = String::from_utf8_lossy(&buf);
        let line = text.trim_end_matches(['\n', '\r']).rsplit('\r').next().unwrap_or_default().to_string();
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

/// The new file body, or `None` when nothing changes. A file that isn't a
/// JSON object is left alone rather than replaced.
fn edited_settings(text: &str, disabled: bool) -> Result<Option<String>, AppError> {
    let mut settings = if text.trim().is_empty() {
        Value::Object(Map::new())
    } else {
        serde_json::from_str(text).map_err(|e| AppError::parse(format!("settings.json is not valid JSON: {e}")))?
    };
    if !settings.is_object() {
        return Err(AppError::parse("settings.json is not a JSON object"));
    }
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

/// The account folder comes from the webview: it must be absolute and must
/// already exist, as Claude Code creates it, never Atelier.
fn local_settings_path(config_dir: Option<&str>) -> Result<PathBuf, AppError> {
    if profile_dir(config_dir).is_some_and(|dir| !Path::new(dir).is_absolute()) {
        return Err(AppError::parse("An account folder must be an absolute path"));
    }
    let home = local_config_home(config_dir);
    if !home.is_dir() {
        return Err(AppError::io(format!("{} does not exist", home.display())));
    }
    Ok(home.join("settings.json"))
}

fn set_local_auto_updater(config_dir: Option<&str>, disabled: bool) -> Result<bool, AppError> {
    let path = local_settings_path(config_dir)?;
    let text = read_if_exists(&path).map_err(|e| AppError::io(format!("Couldn't read {}: {e}", path.display())))?;
    let Some(body) = edited_settings(&text, disabled)? else { return Ok(false) };
    std::fs::write(&path, body)?;
    Ok(true)
}

/// Prints nothing for a missing file, and fails for a file `cat` can't read.
pub(crate) fn remote_read_command(path: &str) -> String {
    format!("[ -e {path} ] || exit 0; cat {path}")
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
    if !is_safe_id(&run_id) {
        return Err("Invalid sync run id".to_string());
    }
    let platform = if host.is_none() && cfg!(target_os = "windows") { Platform::Windows } else { Platform::Posix };
    let command = recipe_command(&step, platform)?;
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

/// Sets or clears `env.DISABLE_AUTOUPDATER` in one Claude account's
/// settings.json. Returns whether the file changed: `false` when disabling
/// means the user had already set it.
#[tauri::command]
pub async fn set_claude_auto_updater(
    host: Option<String>,
    config_dir: Option<String>,
    disabled: bool,
) -> Result<bool, AppError> {
    if host.is_some() && profile_dir(config_dir.as_deref()).is_some_and(|dir| !dir.starts_with('/')) {
        return Err(AppError::parse("A remote account folder must be an absolute path"));
    }
    tauri::async_runtime::spawn_blocking(move || match host {
        None => set_local_auto_updater(config_dir.as_deref(), disabled),
        Some(host) => {
            let path = format!("{}/settings.json", remote_config_home(config_dir.as_deref()));
            let text = String::from_utf8_lossy(&ssh_run(&host, &remote_read_command(&path))?).into_owned();
            let Some(body) = edited_settings(&text, disabled)? else { return Ok(false) };
            write_remote_file(&host, &path, &body)?;
            Ok(true)
        }
    })
    .await
    .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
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
    fn a_remote_step_runs_through_sh_over_ssh() {
        let cmd = step_process(Some("forge"), "claude update");
        let args: Vec<String> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(cmd.get_program(), "ssh");
        let host_at = args.iter().position(|a| a == "--").unwrap() + 1;
        assert_eq!(args[host_at], "forge");
        assert_eq!(args[host_at + 1], remote_step_command("claude update", SYNC_TIMEOUT));
    }

    #[test]
    fn a_remote_step_takes_the_login_shell_path_and_a_remote_time_limit() {
        let remote = remote_step_command("claude update", Duration::from_secs(60));
        assert!(remote.starts_with("sh -c '"));
        assert!(remote.contains("exec timeout -s KILL 70 sh -c"));
        assert!(remote.contains("$SHELL"));
        assert!(remote.contains(" -l -i -c "));
        assert!(remote.contains("claude update"));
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

    /// Runs the remote command as the remote login shell would, with a fake
    /// `$SHELL` whose PATH holds a tool the plain PATH lacks.
    #[cfg(unix)]
    #[test]
    fn a_remote_step_resolves_a_binary_only_the_login_shell_path_has() {
        let dir = scratch("login-path");
        let bin = dir.join("bin");
        std::fs::create_dir(&bin).unwrap();
        executable(&bin.join("atelier-fake-agent"), "#!/bin/sh\necho \"agent ran with '$1'\"\n");
        let shell = dir.join("fake-shell");
        executable(&shell, &format!("#!/bin/sh\necho 'motd noise'\necho '{}:/usr/bin:/bin'\n", bin.display()));
        let mut cmd = Command::new("sh");
        cmd.arg("-c")
            .arg(remote_step_command("atelier-fake-agent \"it's\"", Duration::from_secs(30)))
            .env("SHELL", &shell)
            .env("HOME", &dir)
            .env("PATH", "/usr/bin:/bin");
        let mut lines = Vec::new();
        let outcome = run_streaming(cmd, None, Duration::from_secs(20), |l| lines.push(l.to_string())).unwrap();
        assert_eq!(outcome.exit_code, Some(0), "{lines:?}");
        assert_eq!(lines, vec!["agent ran with 'it's'"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_remote_step_keeps_the_plain_path_when_the_login_shell_prints_nothing() {
        let dir = scratch("no-shell");
        let mut cmd = Command::new("sh");
        cmd.arg("-c")
            .arg(remote_step_command("echo \"$PATH\"", Duration::from_secs(30)))
            .env("SHELL", dir.join("missing-shell"))
            .env("HOME", &dir)
            .env("PATH", "/usr/bin:/bin");
        let mut lines = Vec::new();
        let outcome = run_streaming(cmd, None, Duration::from_secs(20), |l| lines.push(l.to_string())).unwrap();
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

    #[cfg(target_os = "linux")]
    fn is_gone(pid: &str) -> bool {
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

    #[test]
    fn a_local_account_folder_must_be_absolute() {
        let err = local_settings_path(Some("relative/dir")).unwrap_err();
        assert_eq!(err.message, "An account folder must be an absolute path");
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
}
