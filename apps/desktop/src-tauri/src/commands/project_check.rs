use crate::commands::agent_sync::{follow, kill_tree, lead_process_group, StreamEnd, REMOTE_OVERRUN};
use crate::commands::agents::hide_window;
use crate::commands::check_output::CheckOutput;
use crate::commands::git_machine::unique_mark;
use crate::commands::ssh::{
    ensure_registered_host, remote_path_arg, shell_quote, ssh_error_message, ssh_exec_own_connection, ssh_exec_shared,
    BATCH_MODE_OPTS, SERVER_ALIVE_OPTS,
};
use crate::commands::work_state::{local_work_state, remote_work_state_command, Watch};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::ops::ControlFlow;
use std::path::Path;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};
use tauri::State;

const COMMAND_VAR: &str = "ATELIER_CHECK_COMMAND";
const FOLDER_VAR: &str = "ATELIER_CHECK_FOLDER";
/// Printed right before the command, after whatever the user's shell files print.
const START_MARK: &str = "__ATELIER_CHECK_START__";
const FOLDER_GONE: &str = "The folder no longer exists";
/// How long to wait for what a killed command had already printed.
const DRAIN_AFTER_KILL: Duration = Duration::from_millis(200);
const EXIT_WAIT: Duration = Duration::from_secs(3);
const WORK_STATE_LIMIT: Duration = Duration::from_secs(20);
/// Of what ssh says, only the end is shown.
const MAX_NOTE_BYTES: usize = 4096;

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum CheckResult {
    Passed,
    Failed,
    TimedOut,
    Stopped,
    NotStarted,
    Lost,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CheckOutcome {
    result: CheckResult,
    exit_code: Option<i32>,
    message: Option<String>,
    output: String,
    total_lines: usize,
    duration_ms: u64,
    work_state: Option<String>,
}

impl CheckOutcome {
    fn without_run(result: CheckResult, message: Option<String>) -> Self {
        Self { result, exit_code: None, message, output: String::new(), total_lines: 0, duration_ms: 0, work_state: None }
    }
}

enum Run {
    Going(Arc<AtomicBool>),
    /// The stop came before the run. The next run with this id consumes it.
    StoppedEarly,
    /// Kept, so that a stop which comes too late is not taken for an early one.
    Over,
}

#[derive(Default)]
struct Runs {
    by_id: HashMap<String, Run>,
    is_closing: bool,
}

#[derive(Default, Clone)]
pub struct ProjectChecks(Arc<Mutex<Runs>>);

struct Registration {
    checks: ProjectChecks,
    id: String,
    stop: Arc<AtomicBool>,
}

impl Drop for Registration {
    fn drop(&mut self) {
        self.checks.lock().by_id.insert(std::mem::take(&mut self.id), Run::Over);
    }
}

impl ProjectChecks {
    fn lock(&self) -> MutexGuard<'_, Runs> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn register(&self, id: String) -> Result<Registration, String> {
        let mut runs = self.lock();
        if matches!(runs.by_id.get(&id), Some(Run::Going(_))) {
            return Err(format!("The check {id} is already running"));
        }
        let is_stopped = runs.is_closing || matches!(runs.by_id.get(&id), Some(Run::StoppedEarly));
        let stop = Arc::new(AtomicBool::new(is_stopped));
        runs.by_id.insert(id.clone(), Run::Going(stop.clone()));
        Ok(Registration { checks: self.clone(), id, stop })
    }

    fn stop(&self, id: String) {
        match self.lock().by_id.entry(id).or_insert(Run::StoppedEarly) {
            Run::Going(stop) => stop.store(true, Ordering::Relaxed),
            Run::StoppedEarly | Run::Over => {}
        }
    }

    pub(crate) fn stop_all(&self) {
        for run in self.lock().by_id.values() {
            if let Run::Going(stop) = run {
                stop.store(true, Ordering::Relaxed);
            }
        }
    }

    /// For the end of the app, which would otherwise leave the commands running.
    pub(crate) fn stop_all_and_wait(&self) {
        self.lock().is_closing = true;
        self.stop_all();
        let deadline = Instant::now() + EXIT_WAIT;
        while self.lock().by_id.values().any(|run| matches!(run, Run::Going(_))) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
    }
}

struct Check {
    folder: String,
    command: String,
    env: HashMap<String, String>,
    timeout: Duration,
}

/// Replaces the shell with the user's interactive login shell, whose files set PATH as in a pane (`localPosixCommand` in
/// lib/agents.ts), then with `sh`. The process stays the same, so it still leads its group.
fn posix_launch() -> String {
    let run = format!(
        "cd \"${FOLDER_VAR}\" || exit; atelier_command=${COMMAND_VAR}; unset {COMMAND_VAR} {FOLDER_VAR}; \
         printf \"\\n%s\\n\" {START_MARK}; eval \"$atelier_command\""
    );
    // Fish and csh read this line too, so it has no nested quote.
    format!("exec \"${{SHELL:-/bin/sh}}\" -l -i -c {}", shell_quote(&format!("exec sh -c '{run}'")))
}

/// PowerShell itself ends with 1 for every failure, and with 0 when only the last statement succeeded. Here the last program
/// that ran must have succeeded too. The command is read before the mark, so one with a syntax error did not start.
fn windows_launch() -> String {
    format!(
        "try {{ [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false) }} catch {{}}\n\
         $ErrorActionPreference = 'Stop'\n\
         Set-Location -LiteralPath $env:{FOLDER_VAR}\n\
         $atelierRun = [scriptblock]::Create($env:{COMMAND_VAR} + [char]10 + '$atelierOk = $?')\n\
         Remove-Item Env:{COMMAND_VAR}, Env:{FOLDER_VAR}\n\
         $ErrorActionPreference = 'Continue'\n\
         $atelierOk = $false\n\
         $global:LASTEXITCODE = 0\n\
         [Console]::Out.WriteLine('{START_MARK}')\n\
         . $atelierRun\n\
         if ($LASTEXITCODE) {{ exit $LASTEXITCODE }}\n\
         if ($atelierOk) {{ exit 0 }}\n\
         if ($Error.Count -and $Error[0].FullyQualifiedErrorId -eq 'CommandNotFoundException') {{ exit 127 }}\n\
         exit 1"
    )
}

fn local_process(check: &Check) -> Command {
    let mut cmd = if cfg!(windows) {
        let mut cmd = Command::new("pwsh.exe");
        cmd.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", &windows_launch()]);
        cmd
    } else {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", &posix_launch()]);
        cmd
    };
    cmd.envs(&check.env).env(COMMAND_VAR, &check.command).env(FOLDER_VAR, &check.folder).current_dir(&check.folder);
    hide_window(&mut cmd);
    lead_session(&mut cmd);
    cmd
}

/// An interactive shell that shares Atelier's terminal, when it has one, would stop until it is in the foreground there.
fn lead_session(_cmd: &mut Command) {
    // SAFETY: setsid(2) is async-signal-safe and touches no memory.
    #[cfg(unix)]
    unsafe {
        std::os::unix::process::CommandExt::pre_exec(_cmd, || match libc::setsid() {
            -1 => Err(std::io::Error::last_os_error()),
            _ => Ok(()),
        });
    }
}

/// Also ends the descendants that left the process group, such as the servers that test runners start.
fn kill_everything(child: &mut Child) {
    #[cfg(unix)]
    let descendants = crate::commands::process_tree::live_descendants(child.id());
    kill_tree(child);
    #[cfg(unix)]
    for pid in descendants.into_iter().filter_map(|pid| libc::pid_t::try_from(pid).ok()) {
        // SAFETY: kill(2) only takes plain integers.
        unsafe { libc::kill(pid, libc::SIGKILL) };
    }
}

fn is_env_name(name: &str) -> bool {
    !name.starts_with(|c: char| c.is_ascii_digit())
        && !name.is_empty()
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn remote_check_command(check: &Check) -> String {
    let exports: String = check
        .env
        .iter()
        .filter(|(name, _)| is_env_name(name))
        .map(|(name, value)| format!("export {name}={}\n", shell_quote(value)))
        .collect();
    let (command, launch) = (shell_quote(&check.command), posix_launch());
    format!("{exports}export {COMMAND_VAR}={command} {FOLDER_VAR}=\"$PWD\"\n{launch}")
}

/// Runs `command` in `folder`. Read by `sh -s` from its stdin, which hides the command and the env from the process list. That
/// stdin then stays open: its end means that Atelier gave up or that the connection is gone. The limit covers a connection that
/// is lost without the remote machine noticing. `stop` first ends this script (`$$`), which would otherwise take the end of the
/// command for a normal one and end `stop` itself. `kill -9 0` then ends the rest of the group that sshd made for this session.
fn remote_script(folder: &str, command: &str, limit: Duration, mark: &str) -> Vec<u8> {
    format!(
        r#"{{
exec 3<&0 2>/dev/null
tree() {{
  {{ ps -Ao pid=,ppid= || cat /proc/[0-9]*/status | awk '/^Pid:/ {{ pid = $2 }} /^PPid:/ {{ print pid, $2 }}'; }} | awk -v root="$1" '
    {{ parent[$1] = $2 }}
    END {{ for (pid in parent) {{
      at = pid
      for (depth = 0; at != root && (at in parent) && depth < 1000; depth++) at = parent[at]
      if (at == root) print pid
    }} }}'
}}
stop() {{ kill -9 $$ $(tree $check); kill -9 -$check; kill -9 0; }}
cd {folder} || {{ printf '\n%s gone\n' {mark}; exit; }}
(
exec 3<&-
{command}
) </dev/null 2>&1 &
check=$!
{{ sleep {limit}; stop; }} >/dev/null 3<&- &
limit=$!
{{ cat <&3; stop; }} >/dev/null &
link=$!
wait $check
code=$?
kill -9 $(tree $limit) $(tree $link)
printf '\n%s %s\n' {mark} $code
exit
}}
"#,
        folder = remote_path_arg(folder),
        limit = (limit + REMOTE_OVERRUN).as_secs(),
    )
    .into_bytes()
}

/// Each runs `sh -s` on the remote machine.
struct Connections {
    work_state: Command,
    check: Command,
}

impl Connections {
    fn to(host: &str) -> Self {
        let options = [BATCH_MODE_OPTS.as_slice(), SERVER_ALIVE_OPTS.as_slice()].concat();
        Self { work_state: work_state_connection(host), check: ssh_exec_own_connection(host, "sh -s", &options) }
    }
}

fn work_state_connection(host: &str) -> Command {
    ssh_exec_shared(host, "sh -s", &SERVER_ALIVE_OPTS)
}

enum Piece {
    Output(Vec<u8>),
    /// What ssh itself says.
    Note(Vec<u8>),
}

pub(crate) fn forward<T: Send + 'static>(
    mut pipe: impl Read + Send + 'static,
    tx: SyncSender<T>,
    piece: fn(Vec<u8>) -> T,
) {
    thread::spawn(move || {
        let mut chunk = [0; 16 * 1024];
        loop {
            match pipe.read(&mut chunk) {
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Ok(n) if n > 0 && tx.send(piece(chunk[..n].to_vec())).is_ok() => {}
                _ => return,
            }
        }
    });
}

/// Both streams share one pipe, the only way to keep the order in which they were written.
fn start_local(mut cmd: Command) -> std::io::Result<(Child, Receiver<Piece>)> {
    let (reader, writer) = std::io::pipe()?;
    let child = cmd.stdin(Stdio::null()).stdout(writer.try_clone()?).stderr(writer).spawn()?;
    let (tx, rx) = sync_channel(64);
    forward(reader, tx, Piece::Output);
    Ok((child, rx))
}

/// The connection's stdin stays open until the returned sender is dropped.
fn start_remote(mut cmd: Command, script: Vec<u8>) -> std::io::Result<(Child, Receiver<Piece>, SyncSender<()>)> {
    lead_process_group(&mut cmd);
    let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
    let (tx, rx) = sync_channel(64);
    if let Some(pipe) = child.stdout.take() {
        forward(pipe, tx.clone(), Piece::Output);
    }
    if let Some(pipe) = child.stderr.take() {
        forward(pipe, tx, Piece::Note);
    }
    let (keep_open, closed) = sync_channel::<()>(0);
    if let Some(mut stdin) = child.stdin.take() {
        thread::spawn(move || {
            let _ = stdin.write_all(&script).and_then(|()| stdin.flush());
            let _ = closed.recv();
        });
    }
    Ok((child, rx, keep_open))
}

struct Transcript<'a> {
    output: CheckOutput,
    notes: Vec<u8>,
    has_started: bool,
    end_mark: Option<&'a str>,
    /// What follows the end mark: the exit code, or `gone`.
    end: Option<String>,
}

impl<'a> Transcript<'a> {
    fn new(end_mark: Option<&'a str>) -> Self {
        Self { output: CheckOutput::default(), notes: vec![], has_started: false, end_mark, end: None }
    }

    fn lost_message(&self, status: ExitStatus) -> String {
        last_line(&ssh_error_message(&String::from_utf8_lossy(&self.notes), status))
    }

    fn add(&mut self, piece: Piece) -> ControlFlow<()> {
        let bytes = match piece {
            Piece::Output(bytes) => bytes,
            Piece::Note(bytes) => {
                self.notes.extend(bytes);
                self.notes.drain(..self.notes.len().saturating_sub(MAX_NOTE_BYTES));
                return ControlFlow::Continue(());
            }
        };
        let mut rest = bytes.as_slice();
        loop {
            let (has_started, end_mark) = (self.has_started, self.end_mark);
            let is_mark = |line: &str| {
                (!has_started && line == START_MARK) || end_mark.is_some_and(|mark| line.starts_with(mark))
            };
            let Some((line, after)) = self.output.add(rest, is_mark) else { return ControlFlow::Continue(()) };
            if let Some(end) = end_mark.and_then(|mark| line.strip_prefix(mark)) {
                self.output.drop_empty_last_line();
                self.end = Some(end.trim().to_string());
                return ControlFlow::Break(());
            }
            self.has_started = true;
            self.output = CheckOutput::default();
            rest = after;
        }
    }
}

/// The code a shell would report, also for a command that a signal ended.
fn shell_exit_code(status: ExitStatus) -> Option<i32> {
    #[cfg(unix)]
    if let Some(signal) = std::os::unix::process::ExitStatusExt::signal(&status) {
        return Some(128 + signal);
    }
    status.code()
}

fn judge(end: StreamEnd, transcript: &Transcript) -> (CheckResult, Option<i32>, Option<String>) {
    let code = match (&transcript.end, end) {
        (Some(end), _) if end == "gone" => return (CheckResult::NotStarted, None, Some(FOLDER_GONE.into())),
        (Some(end), _) => end.parse().ok(),
        (None, StreamEnd::TimedOut) => return (CheckResult::TimedOut, None, None),
        (None, StreamEnd::Stopped) => return (CheckResult::Stopped, None, None),
        (None, StreamEnd::Exited(status)) if transcript.end_mark.is_some() => {
            return (CheckResult::Lost, None, Some(transcript.lost_message(status)));
        }
        (None, StreamEnd::Exited(status)) => shell_exit_code(status),
    };
    match code {
        _ if !transcript.has_started => (CheckResult::NotStarted, code, Some("The shell could not start the command".into())),
        Some(0) => (CheckResult::Passed, code, None),
        Some(126 | 127) => (CheckResult::NotStarted, code, Some("The shell could not find or start a command".into())),
        _ => (CheckResult::Failed, code, None),
    }
}

fn last_line(text: &str) -> String {
    text.lines().map(str::trim).rfind(|line| !line.is_empty()).unwrap_or_default().to_string()
}

/// `None` when it cannot be read or not in time, an error when the machine cannot be reached.
fn work_state_of(folder: &str, connection: Option<Command>, watch: &Watch) -> Result<Option<String>, String> {
    let Some(cmd) = connection else { return Ok(local_work_state(folder, watch)) };
    let mark = unique_mark();
    let script = remote_script(folder, &remote_work_state_command(), watch.time_left(), &mark);
    let (mut child, rx, _stdin) = start_remote(cmd, script).map_err(|e| format!("Couldn't start ssh: {e}"))?;
    let mut transcript = Transcript::new(Some(&mark));
    let end = follow(&mut child, &rx, watch.time_left(), kill_tree, || watch.is_stopped(), |piece| transcript.add(piece))?;
    match (&transcript.end, end) {
        (Some(code), _) => Ok((code == "0").then(|| transcript.output.finish().0).filter(|hash| !hash.is_empty())),
        (None, StreamEnd::Exited(status)) => Err(transcript.lost_message(status)),
        (None, StreamEnd::TimedOut | StreamEnd::Stopped) => Ok(None),
    }
}

/// Without `connections` the check runs here.
fn run_check(check: &Check, connections: Option<Connections>, stop: &AtomicBool, work_state_limit: Duration) -> CheckOutcome {
    if connections.is_none() && !Path::new(&check.folder).is_dir() {
        return CheckOutcome::without_run(CheckResult::NotStarted, Some(FOLDER_GONE.into()));
    }
    let is_stopped = || stop.load(Ordering::Relaxed);
    if is_stopped() {
        return CheckOutcome::without_run(CheckResult::Stopped, None);
    }
    let (read_connection, connection) = connections.map(|to| (to.work_state, to.check)).unzip();
    let work_state = match work_state_of(&check.folder, read_connection, &Watch::new(work_state_limit, stop)) {
        Ok(work_state) => work_state,
        Err(message) => return CheckOutcome::without_run(CheckResult::Lost, Some(message)),
    };
    if is_stopped() {
        return CheckOutcome { work_state, ..CheckOutcome::without_run(CheckResult::Stopped, None) };
    }

    let mark = unique_mark();
    let is_remote = connection.is_some();
    let started_at = Instant::now();
    let started = match connection {
        Some(cmd) => {
            let script = remote_script(&check.folder, &remote_check_command(check), check.timeout, &mark);
            start_remote(cmd, script).map(|(child, rx, stdin)| (child, rx, Some(stdin)))
        }
        None => start_local(local_process(check)).map(|(child, rx)| (child, rx, None)),
    };
    let (mut child, rx, _stdin) = match started {
        Ok(started) => started,
        Err(e) => {
            let message = format!("Couldn't start {}: {e}", if is_remote { "ssh" } else { "the shell" });
            return CheckOutcome { work_state, ..CheckOutcome::without_run(CheckResult::NotStarted, Some(message)) };
        }
    };
    let mut transcript = Transcript::new(is_remote.then_some(mark.as_str()));
    let kill = if is_remote { kill_tree } else { kill_everything };
    let end = follow(&mut child, &rx, check.timeout, kill, is_stopped, |piece| transcript.add(piece));
    let duration_ms = u64::try_from(started_at.elapsed().as_millis()).unwrap_or(u64::MAX);
    if matches!(end, Ok(StreamEnd::TimedOut | StreamEnd::Stopped)) {
        let deadline = Instant::now() + DRAIN_AFTER_KILL;
        while let Ok(piece) = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            if transcript.add(piece).is_break() {
                break;
            }
        }
    }
    let (result, exit_code, message) = match end {
        Ok(end) => judge(end, &transcript),
        Err(e) => (CheckResult::Lost, None, Some(e)),
    };
    let (output, total_lines) = transcript.output.finish();
    CheckOutcome { result, exit_code, message, output, total_lines, duration_ms, work_state }
}

async fn run_registered(
    checks: ProjectChecks,
    id: String,
    host: Option<String>,
    check: Check,
) -> Result<CheckOutcome, String> {
    let registration = checks.register(id)?;
    if check.command.trim().is_empty() {
        return Err("The check has no command".to_string());
    }
    ensure_registered_host(host.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        run_check(&check, host.as_deref().map(Connections::to), &registration.stop, WORK_STATE_LIMIT)
    })
    .await
    .map_err(|e| e.to_string())
}

/// Runs the user's check in a folder and waits for its end. `id` must be new for each run.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn run_project_check(
    checks: State<'_, ProjectChecks>,
    id: String,
    host: Option<String>,
    folder: String,
    command: String,
    env: Option<HashMap<String, String>>,
    timeout_secs: u32,
) -> Result<CheckOutcome, String> {
    let timeout = Duration::from_secs(timeout_secs.into());
    let check = Check { folder, command, env: env.unwrap_or_default(), timeout };
    run_registered(checks.inner().clone(), id, host, check).await
}

#[tauri::command]
pub fn stop_project_check(checks: State<'_, ProjectChecks>, id: String) {
    checks.stop(id);
}

#[tauri::command]
pub async fn read_work_state(host: Option<String>, folder: String) -> Result<Option<String>, String> {
    ensure_registered_host(host.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        let never_stopped = AtomicBool::new(false);
        let watch = Watch::new(WORK_STATE_LIMIT, &never_stopped);
        work_state_of(&folder, host.as_deref().map(work_state_connection), &watch).ok().flatten()
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::git_test_support::{diff_test_repo, unique_test_dir};

    fn check(folder: &Path, command: &str) -> Check {
        // The user's own shell files must not decide a test.
        let env = [("SHELL", "/bin/sh"), ("HOME", folder.to_str().unwrap()), ("GREETING", "it's $HOME")]
            .map(|(name, value)| (name.to_string(), value.to_string()));
        Check {
            folder: folder.to_str().unwrap().to_string(),
            command: command.to_string(),
            env: env.into_iter().filter(|(name, _)| !cfg!(windows) || name == "GREETING").collect(),
            timeout: Duration::from_secs(60),
        }
    }

    /// Whether the shell of a local check is there: PowerShell 7 is no part of Windows.
    fn has_shell() -> bool {
        !cfg!(windows) || Command::new("pwsh.exe").args(["-NoProfile", "-Command", "exit 0"]).output().is_ok()
    }

    fn run_here(check: &Check, stop: &AtomicBool) -> CheckOutcome {
        run_check(check, None, stop, WORK_STATE_LIMIT)
    }

    #[cfg(unix)]
    fn local_connection() -> Command {
        let mut cmd = Command::new("sh");
        cmd.arg("-s");
        cmd
    }

    #[cfg(unix)]
    fn run_as_remote(check: &Check, stop: &AtomicBool) -> CheckOutcome {
        let connections = Connections { work_state: local_connection(), check: local_connection() };
        run_check(check, Some(connections), stop, WORK_STATE_LIMIT)
    }

    type Runner = fn(&Check, &AtomicBool) -> CheckOutcome;

    fn runners() -> Vec<Runner> {
        if !has_shell() {
            return vec![];
        }
        vec![
            run_here,
            #[cfg(unix)]
            run_as_remote,
        ]
    }

    fn never_stopped() -> AtomicBool {
        AtomicBool::new(false)
    }

    #[test]
    fn reports_a_pass_with_its_output_and_the_work_state() {
        let dir = diff_test_repo("check-passed");
        for run in runners() {
            let outcome = run(&check(&dir, "echo one\necho two"), &never_stopped());
            assert_eq!((outcome.result, outcome.exit_code, outcome.message), (CheckResult::Passed, Some(0), None));
            assert_eq!((outcome.output.as_str(), outcome.total_lines), ("one\ntwo", 2));
            assert!(outcome.work_state.is_some());
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn reports_a_failure_with_its_exit_code() {
        let dir = unique_test_dir("check-failed");
        for run in runners() {
            for command in ["echo no; exit 3", "git -C absent-folder status; git --no-such-option"] {
                let outcome = run(&check(&dir, command), &never_stopped());
                assert_eq!(outcome.result, CheckResult::Failed, "{command}: {outcome:?}");
                assert_eq!(outcome.exit_code, Some(if command.starts_with("echo") { 3 } else { 129 }));
                assert_eq!(outcome.work_state, None);
            }
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_command_that_is_not_found_did_not_start() {
        let dir = unique_test_dir("check-not-found");
        for run in runners() {
            let outcome = run(&check(&dir, "atelier-no-such-program"), &never_stopped());
            assert_eq!((outcome.result, outcome.exit_code), (CheckResult::NotStarted, Some(127)), "{outcome:?}");
            assert!(outcome.message.is_some());
            assert!(outcome.output.contains("atelier-no-such-program"));
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_folder_that_is_gone_starts_nothing() {
        let dir = unique_test_dir("check-gone");
        for run in runners() {
            let outcome = run(&check(&dir.join("absent"), "echo ran"), &never_stopped());
            assert_eq!(outcome.result, CheckResult::NotStarted);
            assert_eq!((outcome.message.as_deref(), outcome.output.as_str()), (Some(FOLDER_GONE), ""));
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_check_stopped_before_it_starts_runs_nothing() {
        let dir = unique_test_dir("check-stopped-early");
        for run in runners() {
            let outcome = run(&check(&dir, "echo ran > ran.txt"), &AtomicBool::new(true));
            assert_eq!(outcome.result, CheckResult::Stopped);
            assert!(!dir.join("ran.txt").exists());
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_check_past_its_limit_is_ended() {
        let dir = unique_test_dir("check-limit");
        for run in runners() {
            let mut check = check(&dir, "echo started; sleep 60");
            // PowerShell takes its time to start.
            check.timeout = Duration::from_secs(if cfg!(windows) { 10 } else { 1 });
            let started = Instant::now();
            let outcome = run(&check, &never_stopped());
            assert_eq!((outcome.result, outcome.exit_code), (CheckResult::TimedOut, None));
            assert_eq!(outcome.output, "started");
            assert!(started.elapsed() < Duration::from_secs(30));
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn an_early_stop_wins_and_a_late_one_changes_nothing() {
        let checks = ProjectChecks::default();
        checks.stop("a".into());
        let first = checks.register("a".into()).unwrap();
        assert!(first.stop.load(Ordering::Relaxed));
        drop(first);
        checks.stop("a".into());
        let second = checks.register("a".into()).unwrap();
        assert!(!second.stop.load(Ordering::Relaxed));
        assert!(checks.register("a".into()).is_err());
        checks.stop("a".into());
        assert!(second.stop.load(Ordering::Relaxed));
    }

    #[test]
    fn closing_waits_for_the_running_checks_and_lets_no_other_start() {
        let checks = ProjectChecks::default();
        let running = checks.register("a".into()).unwrap();
        let thread = thread::spawn(move || {
            while !running.stop.load(Ordering::Relaxed) {
                thread::sleep(Duration::from_millis(5));
            }
            thread::sleep(Duration::from_millis(50));
        });
        checks.stop_all_and_wait();
        assert!(!matches!(checks.lock().by_id["a"], Run::Going(_)));
        thread.join().unwrap();
        assert!(checks.register("b".into()).unwrap().stop.load(Ordering::Relaxed));
    }

    #[test]
    fn every_command_refuses_an_unregistered_host() {
        let dir = unique_test_dir("check-refused");
        let run = |host: Option<&str>, command: &str| {
            let checks = ProjectChecks::default();
            let host = host.map(str::to_string);
            tauri::async_runtime::block_on(run_registered(checks, "a".into(), host, check(&dir, command)))
        };
        let refusal = "forge is not a registered SSH host";
        assert_eq!(run(Some("forge"), "echo ran").unwrap_err(), refusal);
        assert!(run(None, " \n").is_err());
        let read = tauri::async_runtime::block_on(read_work_state(Some("forge".into()), "/x".into()));
        assert_eq!(read.unwrap_err(), refusal);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn the_outcome_has_the_fields_the_interface_reads() {
        let outcome = CheckOutcome::without_run(CheckResult::TimedOut, None);
        assert_eq!(
            serde_json::to_value(outcome).unwrap(),
            serde_json::json!({
                "result": "timedOut", "exitCode": null, "message": null, "output": "", "totalLines": 0, "durationMs": 0,
                "workState": null
            })
        );
    }

    #[test]
    fn keeps_only_the_end_of_what_ssh_says() {
        let mut transcript = Transcript::new(Some("mark"));
        for _ in 0..1000 {
            assert!(transcript.add(Piece::Note("é debug\n".repeat(100).into_bytes())).is_continue());
        }
        assert!(transcript.add(Piece::Note(b"Connection reset\n".to_vec())).is_continue());
        assert!(transcript.notes.len() <= MAX_NOTE_BYTES);
        assert_eq!(transcript.lost_message(crate::commands::ssh::tests::exit_status(255)), "Connection reset");
    }

    #[cfg(windows)]
    #[test]
    fn a_stop_ends_the_grandchild_on_windows() {
        use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
        if !has_shell() {
            return;
        }
        let dir = unique_test_dir("check-stop-windows");
        let pid_file = dir.join("pid.txt");
        // The child reports the grandchild only once it runs.
        let child = "$p = Start-Process ping -ArgumentList '-n','600','127.0.0.1' -PassThru -WindowStyle Hidden; \
                     Set-Content part.txt $p.Id; Rename-Item part.txt pid.txt; $p.WaitForExit()";
        let command = format!("pwsh.exe -NoProfile -Command {{ {child} }}");
        let is_alive = |pid: u32| {
            let pid = Pid::from_u32(pid);
            let mut system = System::new();
            system.refresh_processes_specifics(ProcessesToUpdate::Some(&[pid]), true, ProcessRefreshKind::new());
            system.process(pid).is_some()
        };
        let wait_for = |what: &str, done: &dyn Fn() -> bool| {
            let deadline = Instant::now() + Duration::from_secs(60);
            while !done() {
                assert!(Instant::now() < deadline, "{what}");
                thread::sleep(Duration::from_millis(50));
            }
        };
        let stop = never_stopped();
        thread::scope(|scope| {
            let outcome = scope.spawn(|| {
                let check = Check { timeout: Duration::from_secs(180), ..check(&dir, &command) };
                run_here(&check, &stop)
            });
            let started = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                wait_for("the grandchild starts", &|| pid_file.exists() || outcome.is_finished());
                let pid: u32 = std::fs::read_to_string(&pid_file).unwrap().trim().parse().unwrap();
                assert!(is_alive(pid));
                pid
            }));
            // Also when it failed, or the scope would wait for the check.
            stop.store(true, Ordering::Relaxed);
            let outcome = outcome.join().unwrap();
            let pid = started.unwrap_or_else(|_| panic!("{outcome:?}"));
            assert_eq!(outcome.result, CheckResult::Stopped);
            wait_for("the grandchild ends", &|| !is_alive(pid));
        });
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    mod on_unix {
        use super::*;

        #[test]
        fn both_streams_stay_in_order_and_stdin_is_empty() {
            let dir = unique_test_dir("check-order");
            for run in runners() {
                let command = "cat; i=0; while [ $i -lt 50 ]; do echo o$i; echo e$i >&2; i=$((i+1)); done; printf end";
                let expected: String = (0..50).map(|i| format!("o{i}\ne{i}\n")).collect::<String>() + "end";
                let outcome = run(&check(&dir, command), &never_stopped());
                assert_eq!((outcome.output, outcome.total_lines), (expected, 101));
            }
            std::fs::remove_dir_all(&dir).ok();
        }

        #[test]
        fn the_command_gets_its_folder_and_env_and_nothing_of_ours() {
            let dir = std::fs::canonicalize(unique_test_dir("check it's env")).unwrap();
            for run in runners() {
                let outcome = run(&check(&dir, "pwd; echo \"$GREETING\"; env | grep -c ATELIER_CHECK"), &never_stopped());
                assert_eq!(outcome.output, format!("{}\nit's $HOME\n0", dir.display()));
            }
            std::fs::remove_dir_all(&dir).ok();
        }

        #[test]
        fn finds_what_only_the_login_shell_has_on_its_path_and_hides_what_its_files_print() {
            use std::os::unix::fs::PermissionsExt;
            let dir = unique_test_dir("check-path");
            let executable = |name: &str, body: &str| {
                std::fs::write(dir.join(name), body).unwrap();
                std::fs::set_permissions(dir.join(name), std::fs::Permissions::from_mode(0o755)).unwrap();
            };
            executable("atelier-fake-tool", "#!/bin/sh\necho found\n");
            // Called as `shell -l -i -c <line>`.
            executable(
                "fake-shell",
                "#!/bin/sh\necho welcome\nprintf noise\nPATH=\"$HOME:$PATH\" SECRET=x\nexport SECRET\ncd /\nexec /bin/sh -c \"$4\"\n",
            );
            for run in runners() {
                let mut check = check(&dir, "atelier-fake-tool; echo $SECRET; pwd");
                check.env.insert("SHELL".into(), dir.join("fake-shell").to_str().unwrap().into());
                let outcome = run(&check, &never_stopped());
                assert_eq!(outcome.output, format!("found\nx\n{}", dir.display()), "{outcome:?}");

                for (shell, code) in [("false", 1), ("true", 0)] {
                    executable("no-shell", &format!("#!/bin/sh\n{shell}\n"));
                    check.env.insert("SHELL".into(), dir.join("no-shell").to_str().unwrap().into());
                    let outcome = run(&check, &never_stopped());
                    assert_eq!((outcome.result, outcome.exit_code), (CheckResult::NotStarted, Some(code)), "{outcome:?}");
                }
            }
            std::fs::remove_dir_all(&dir).ok();
        }

        #[test]
        fn a_signal_is_a_failure() {
            let dir = unique_test_dir("check-signal");
            for run in runners() {
                let outcome = run(&check(&dir, "kill -9 $$"), &never_stopped());
                assert_eq!((outcome.result, outcome.exit_code), (CheckResult::Failed, Some(137)));
            }
            std::fs::remove_dir_all(&dir).ok();
        }

        #[test]
        fn a_program_left_in_the_background_does_not_hold_the_result() {
            let dir = unique_test_dir("check-background");
            for run in runners() {
                let started = Instant::now();
                let outcome = run(&check(&dir, "sleep 5 & echo done"), &never_stopped());
                assert_eq!((outcome.result, outcome.output.as_str()), (CheckResult::Passed, "done"));
                assert!(started.elapsed() < Duration::from_secs(4));
            }
            std::fs::remove_dir_all(&dir).ok();
        }

        #[test]
        fn a_connection_that_ends_early_is_lost_and_never_a_pass() {
            let dir = unique_test_dir("check-lost");
            for (script, message) in [
                ("echo hello; exit 0", "ssh exited with status"),
                ("echo 'Warning: x' >&2; echo 'Connection closed by 10.0.0.1' >&2; exit 255", "Connection closed by 10.0.0.1"),
            ] {
                let broken = || {
                    let mut connection = Command::new("sh");
                    connection.args(["-c", script]);
                    connection
                };
                let mark = dir.join("ran.txt");
                let check = check(&dir, "touch ran.txt");
                let connections = Connections { work_state: broken(), check: local_connection() };
                let outcome = run_check(&check, Some(connections), &never_stopped(), WORK_STATE_LIMIT);
                assert_eq!((outcome.result, outcome.exit_code), (CheckResult::Lost, None));
                assert!(outcome.message.unwrap().starts_with(message));
                assert!(!mark.exists());
                let connections = Connections { work_state: local_connection(), check: broken() };
                let outcome = run_check(&check, Some(connections), &never_stopped(), WORK_STATE_LIMIT);
                assert_eq!((outcome.result, outcome.exit_code), (CheckResult::Lost, None));
                assert!(outcome.message.unwrap().starts_with(message));
            }
            std::fs::remove_dir_all(&dir).ok();
        }

        #[test]
        fn the_remote_process_list_shows_neither_the_command_nor_the_env() {
            let check = Check { env: HashMap::from([("TOKEN".into(), "s3cret".into())]), ..check(Path::new("/x"), "run-it") };
            let Connections { work_state, check: cmd } = Connections::to("forge");
            let args = |cmd: &Command| -> Vec<String> { cmd.get_args().map(|arg| arg.to_string_lossy().into_owned()).collect() };
            assert_eq!(args(&work_state).last().map(String::as_str), Some("sh -s"));
            let args = args(&cmd);
            assert_eq!(args.last().map(String::as_str), Some("sh -s"));
            assert!(args.iter().position(|arg| arg == "BatchMode=yes") < args.iter().position(|arg| arg == "BatchMode=no"));
            let launch = posix_launch();
            assert!(!launch.contains("run-it"));
            let script = remote_check_command(&check);
            assert!(script.contains("export TOKEN='s3cret'") && script.contains(&launch));
        }

        #[test]
        fn a_name_that_is_no_variable_stays_out_of_the_remote_script() {
            let check = Check { env: HashMap::from([("A;touch x".into(), "v".into())]), ..check(Path::new("/x"), "true") };
            assert!(!remote_check_command(&check).contains("touch"));
            assert!(is_env_name("_A1") && !is_env_name("1A") && !is_env_name(""));
        }
    }

    #[cfg(target_os = "linux")]
    mod on_linux {
        use super::*;
        use crate::commands::agent_sync::tests::is_gone;

        /// A grandchild, one that left the process group, and one whose parent is gone.
        const FAMILY: &str = "sh -c 'sleep 60 & echo $! >> pids; wait' & \
                              setsid sh -c 'echo $$ >> pids; sleep 60 & echo $! >> pids; wait' & \
                              (sleep 60 & echo $! >> pids); echo $$ >> pids; wait";

        /// Like ssh: killing it takes nothing along on the other side, which only sees its stdin end.
        fn across() -> Command {
            let mut cmd = Command::new("sh");
            cmd.args(["-c", "cat | setsid sh -s"]);
            cmd
        }

        fn run_across(check: &Check, stop: &AtomicBool) -> CheckOutcome {
            run_check(check, Some(Connections { work_state: across(), check: across() }), stop, WORK_STATE_LIMIT)
        }

        fn wait_for(what: &str, mut done: impl FnMut() -> bool) {
            let deadline = Instant::now() + Duration::from_secs(10);
            while !done() {
                assert!(Instant::now() < deadline, "{what}");
                thread::sleep(Duration::from_millis(20));
            }
        }

        fn wait_for_family(dir: &Path) -> Vec<String> {
            let read = || std::fs::read_to_string(dir.join("pids")).unwrap_or_default();
            wait_for("the processes start", || read().lines().count() == 5);
            read().lines().map(str::to_string).collect()
        }

        fn assert_all_end(pids: &[String]) {
            for pid in pids {
                wait_for(&format!("{pid} ends"), || is_gone(pid));
            }
        }

        #[test]
        fn a_stop_ends_every_process_and_keeps_the_output() {
            for run in [run_here as Runner, run_across] {
                let dir = unique_test_dir("check-stop");
                let stop = AtomicBool::new(false);
                let (outcome, pids) = thread::scope(|scope| {
                    let outcome = scope.spawn(|| run(&check(&dir, &format!("echo busy; {FAMILY}")), &stop));
                    let pids = wait_for_family(&dir);
                    stop.store(true, Ordering::Relaxed);
                    (outcome.join().unwrap(), pids)
                });
                assert_eq!((outcome.result, outcome.exit_code), (CheckResult::Stopped, None));
                assert_eq!(outcome.output, "busy");
                assert_all_end(&pids);
                std::fs::remove_dir_all(&dir).ok();
            }
        }

        /// No read of this file ends within a test.
        fn repo_with_an_endless_file(tag: &str) -> std::path::PathBuf {
            let dir = diff_test_repo(tag);
            std::fs::File::create(dir.join("endless.bin")).unwrap().set_len(1 << 42).unwrap();
            dir
        }

        fn is_hashed_by_git(dir: &Path) -> bool {
            std::fs::read_dir("/proc").unwrap().flatten().any(|entry| {
                std::fs::read_link(entry.path().join("cwd")).is_ok_and(|cwd| cwd == dir)
                    && std::fs::read(entry.path().join("cmdline")).is_ok_and(|line| line.starts_with(b"git\0hash-object"))
            })
        }

        #[test]
        fn a_work_state_that_takes_too_long_is_unknown_and_the_check_runs() {
            for is_remote in [false, true] {
                let dir = repo_with_an_endless_file("check-slow-state");
                let connections = is_remote.then(|| Connections { work_state: across(), check: across() });
                // Shorter than the read: the limit of the command only starts with the command.
                let check = Check { timeout: Duration::from_secs(1), ..check(&dir, "echo ran") };
                let outcome = run_check(&check, connections, &never_stopped(), Duration::from_millis(1500));
                assert_eq!((outcome.result, outcome.output.as_str()), (CheckResult::Passed, "ran"));
                assert_eq!(outcome.work_state, None);
                wait_for("the remote read ends", || !is_hashed_by_git(&dir));
                std::fs::remove_dir_all(&dir).ok();
            }
        }

        #[test]
        fn a_stop_ends_the_read_of_the_work_state() {
            for run in [run_here as Runner, run_across] {
                let dir = repo_with_an_endless_file("check-stop-state");
                let stop = never_stopped();
                let started = Instant::now();
                let outcome = thread::scope(|scope| {
                    let outcome = scope.spawn(|| run(&check(&dir, "touch ran.txt"), &stop));
                    thread::sleep(Duration::from_millis(500));
                    assert!(!outcome.is_finished());
                    stop.store(true, Ordering::Relaxed);
                    outcome.join().unwrap()
                });
                assert_eq!(outcome.result, CheckResult::Stopped);
                assert!(started.elapsed() < WORK_STATE_LIMIT / 2);
                assert!(!dir.join("ran.txt").exists());
                wait_for("the remote read ends", || !is_hashed_by_git(&dir));
                std::fs::remove_dir_all(&dir).ok();
            }
        }

        #[test]
        fn the_remote_side_keeps_the_limit_by_itself() {
            let dir = unique_test_dir("check-remote-limit");
            let check = check(&dir, FAMILY);
            let script = remote_script(&check.folder, &remote_check_command(&check), check.timeout, "mark");
            let script = String::from_utf8(script).unwrap();
            let limit = format!("sleep {}", (check.timeout + REMOTE_OVERRUN).as_secs());
            assert!(script.contains(&limit));
            // The connection hangs: nobody closes the stdin.
            let (mut child, _rx, _stdin) =
                start_remote(local_connection(), script.replace(&limit, "sleep 2").into_bytes()).unwrap();
            assert_all_end(&wait_for_family(&dir));
            assert!(!child.wait().unwrap().success());
            std::fs::remove_dir_all(&dir).ok();
        }

        #[test]
        fn the_remote_script_leaves_no_helper_behind() {
            let dir = unique_test_dir("check-remote-helpers");
            let check = Check { timeout: Duration::from_secs(86_123), ..check(&dir, "true") };
            assert_eq!(run_as_remote(&check, &never_stopped()).result, CheckResult::Passed);
            let helper = format!("sleep\0{}\0", (check.timeout + REMOTE_OVERRUN).as_secs());
            wait_for("the helpers end", || {
                std::fs::read_dir("/proc").unwrap().flatten().all(|entry| {
                    std::fs::read(entry.path().join("cmdline")).map_or(true, |line| line != helper.as_bytes())
                })
            });
            std::fs::remove_dir_all(&dir).ok();
        }
    }
}
