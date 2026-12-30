//! Chat sessions: one live agent process per session. This
//! module owns the processes; each agent's `ChatAgent` owns what their messages mean.
use super::agent_sync::kill_tree;
use super::agents::hide_window;
#[cfg(windows)]
use super::agents::local_agent_path;
use super::chat_agent::ChatAgent;
use super::chat_claude::{history_events, ClaudeChat};
use super::chat_contract::{Answer, ChatEvent, Delivery, QueuedMessage, Setting, Step};
use super::chat_opencode::{self, OpenCodeChat};
use super::chat_opencode_server::{new_password, Server, OLD_PASSWORD_VARIABLE, PASSWORD_VARIABLE, SERVE_ARGS};
use super::chat_pi::{PiChat, APPROVALS};
use super::chat_trust::untrusted_folder;
use super::claude_config_dir::{local_projects_dir, profile_dir};
use super::id_validation::is_safe_id;
use super::pending_registry::{reap_if, start_or_reject, stop_or_mark_pending, StartOutcome};
use super::session_stats::find_transcript;
use super::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec_batch, ssh_exec_own_connection, BATCH_MODE_OPTS};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

/// Lets the user pick the mode that never asks; the session does not start in
/// it. Claude refuses to start with this flag as root.
const OFFER_BYPASS: &str = "--allow-dangerously-skip-permissions";
/// An interrupted agent ends within about 0.3 s; one that does not is killed.
const STOP_GRACE: Duration = Duration::from_secs(2);
const POLL: Duration = Duration::from_millis(25);
const STDERR_TAIL: usize = 20;
/// The newest events of a resumed conversation that are shown again.
const MAX_HISTORY: usize = 600;
/// The end of a remote transcript that is enough for them.
const REMOTE_TRANSCRIPT_BYTES: u32 = 4_000_000;
const OTHER_AGENT_WAIT_SECS: u32 = 90;
/// Ends a connection that is gone after about a minute, so the pane can say so.
const KEEP_ALIVE_OPTS: [&str; 4] = ["-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"];

/// Atelier's own folder on a host.
const REMOTE_FOLDER: &str = "\"$HOME/.cache/atelier\"";
/// The variable on a host that holds the path of the approval extension.
const REMOTE_APPROVALS: &str = "ATELIER_PI_APPROVALS";

const CLOSED_AT_START: &str = "The session was closed while it started";

static NEXT_GENERATION: AtomicU64 = AtomicU64::new(0);

type Emit = Arc<dyn Fn(&str, ChatEvent) + Send + Sync>;

struct ChatSession {
    generation: u64,
    /// Dropping it closes the agent's stdin.
    input: mpsc::Sender<String>,
    child: Arc<Mutex<Child>>,
    chat: Box<dyn ChatAgent>,
}

#[derive(Default)]
struct Inner {
    sessions: HashMap<String, ChatSession>,
    pending_kills: HashSet<String>,
}

#[derive(Default, Clone)]
pub struct ChatMap(Arc<Mutex<Inner>>);

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Agent {
    Claude,
    OpenCode,
    Pi,
}

impl Agent {
    fn label(self) -> &'static str {
        match self {
            Agent::Claude => "Claude Code",
            Agent::OpenCode => "OpenCode",
            Agent::Pi => "Pi",
        }
    }

    fn binary(self) -> &'static str {
        match self {
            Agent::Claude => "claude",
            Agent::OpenCode => "opencode",
            Agent::Pi => "pi",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatStartArgs {
    id: String,
    agent: Agent,
    /// In the agent's own form.
    session_id: String,
    resume: bool,
    cwd: String,
    model: Option<String>,
    effort: Option<String>,
    #[serde(default)]
    plan_mode: bool,
    #[serde(default)]
    extra_args: String,
    #[serde(default)]
    env: HashMap<String, String>,
    config_dir: Option<String>,
    remote_host: Option<String>,
    /// The folders on this machine or host that the user trusts for chats.
    #[serde(default)]
    trusted_folders: Vec<String>,
    /// The file of the extension that makes a local Pi ask for approval.
    #[serde(skip)]
    approvals: PathBuf,
}

#[derive(Serialize, Debug)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ChatStart {
    /// With the conversation that it resumes, empty for a new one.
    Started { history: Vec<ChatEvent> },
    /// Nothing runs: the user must trust `folder` first.
    Untrusted { folder: String },
}

#[derive(Serialize, Clone)]
struct ChatEventPayload {
    id: String,
    event: ChatEvent,
}

/// An account profile sets the folder, or else the workspace's own environment.
fn config_dir(args: &ChatStartArgs) -> Option<&str> {
    profile_dir(args.config_dir.as_deref()).or_else(|| profile_dir(args.env.get("CLAUDE_CONFIG_DIR").map(String::as_str)))
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// Splits like a shell does for words and quotes, with no expansion: no shell
/// runs the chat process. A backslash is literal, as in a Windows path.
fn split_args(line: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current: Option<String> = None;
    let mut quote: Option<char> = None;
    for c in line.chars() {
        match quote {
            Some(q) if c == q => quote = None,
            None if c == '"' || c == '\'' => {
                quote = Some(c);
                current.get_or_insert_default();
            }
            None if c.is_whitespace() => args.extend(current.take()),
            _ => current.get_or_insert_default().push(c),
        }
    }
    args.extend(current);
    args
}

fn claude_args(args: &ChatStartArgs) -> Vec<String> {
    let mut out: Vec<String> = [
        "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
        "--include-partial-messages", "--replay-user-messages", "--permission-prompt-tool", "stdio",
    ]
    .map(String::from)
    .into();
    out.extend([if args.resume { "--resume" } else { "--session-id" }.into(), args.session_id.clone()]);
    if let Some(model) = args.model.as_deref().map(str::trim).filter(|m| !m.is_empty()) {
        out.extend(["--model".into(), model.into()]);
    }
    if args.plan_mode {
        out.extend(["--permission-mode".into(), "plan".into()]);
    }
    out.extend(split_args(&args.extra_args));
    out
}

fn pi_args(args: &ChatStartArgs) -> Vec<String> {
    let mut out: Vec<String> = ["--mode", "rpc", "--session-id", &args.session_id].map(String::from).into();
    for (flag, value) in [("--model", &args.model), ("--thinking", &args.effort)] {
        if let Some(value) = value.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
            out.extend([flag.into(), value.into()]);
        }
    }
    out.extend(split_args(&args.extra_args));
    out
}

/// Written only when it differs: another Pi can be reading it.
fn write_approvals(folder: &Path) -> Result<PathBuf, String> {
    let path = folder.join("chat_pi_approvals.js");
    if std::fs::read(&path).ok().as_deref() != Some(APPROVALS.as_bytes()) {
        let written = std::fs::create_dir_all(folder).and_then(|()| std::fs::write(&path, APPROVALS));
        written.map_err(|e| format!("Couldn't write \"{}\": {e}", path.display()))?;
    }
    Ok(path)
}

// A terminal pane opens in the home folder instead, but there an agent would
// change files that the user did not choose.
fn start_error(args: &ChatStartArgs, error: &std::io::Error) -> String {
    let cwd = &args.cwd;
    if let Some(host) = &args.remote_host {
        format!("Couldn't start ssh to {host}: {error}")
    } else if Path::new(cwd).is_dir() {
        format!("Couldn't start {} in \"{cwd}\": {error}", args.agent.label())
    } else {
        format!("The folder of this workspace does not exist on this machine, or cannot be opened: \"{cwd}\"")
    }
}

/// Starts the agent from the interactive login shell `shell`, as in a terminal
/// pane, for its PATH and secrets. That shell's startup files get no stdin, or
/// they could take the first message.
fn login_shell_script(args: &ChatStartArgs, shell: &str) -> String {
    match args.agent {
        Agent::Claude => {
            let claude = shell_quote(&command_line("claude", &claude_args(args)));
            format!(
                "exec 3<&0 </dev/null; bypass=; [ \"$(id -u)\" = 0 ] || bypass=' {OFFER_BYPASS}'; exec {shell} -l -i -c {claude}\"$bypass <&3\""
            )
        }
        Agent::OpenCode => plain_shell_script(shell, &command_line("opencode", &SERVE_ARGS)),
        Agent::Pi => {
            let approvals = match args.remote_host {
                Some(_) => format!("\"${REMOTE_APPROVALS}\""),
                None => shell_quote(&args.approvals.to_string_lossy()),
            };
            plain_shell_script(shell, &command_line(&format!("pi --extension {approvals}"), &pi_args(args)))
        }
    }
}

fn plain_shell_script(shell: &str, command: &str) -> String {
    format!("exec 3<&0 </dev/null; exec {shell} -l -i -c {}", shell_quote(&format!("{command} <&3")))
}

fn command_line(program: &str, args: &[impl AsRef<str>]) -> String {
    args.iter().fold(program.to_string(), |line, arg| format!("{line} {}", shell_quote(arg.as_ref())))
}

/// What `bash -s` runs on the host. It travels over stdin, so the environment
/// never shows in the host's process list; bash reads stdin one line at a time,
/// and what follows this one is the agent's.
fn remote_script(args: &ChatStartArgs) -> String {
    let exports: String = args
        .env
        .iter()
        .filter(|(key, _)| is_env_name(key))
        .map(|(key, value)| format!("export {key}={}; ", shell_quote(value)))
        .collect();
    format!(
        "{exports}cd {} || exit $?; {}shell=$(getent passwd \"$(id -u)\" 2>/dev/null | cut -d: -f7); {}",
        remote_path_arg(&args.cwd),
        if args.agent == Agent::Pi { prepare_remote_pi(&args.session_id) } else { String::new() },
        login_shell_script(args, "\"${shell:-${SHELL:-/bin/sh}}\"")
    )
}

/// Puts the approval extension on the host. Pi hides its arguments from the
/// process list, so a file keeps the process id: this shell becomes Pi, or waits for it.
fn prepare_remote_pi(session_id: &str) -> String {
    format!(
        "{}; mkdir -p {REMOTE_FOLDER} && echo $$ > {REMOTE_FOLDER}/pi-{session_id}.pid && {REMOTE_APPROVALS}={REMOTE_FOLDER}/chat_pi_approvals.js \
         && printf %s {} > \"${REMOTE_APPROVALS}.$$\" && mv \"${REMOTE_APPROVALS}.$$\" \"${REMOTE_APPROVALS}\" || exit $?; export {REMOTE_APPROVALS}; ",
        wait_script(session_id),
        shell_quote(APPROVALS),
    )
}

fn is_env_name(key: &str) -> bool {
    !key.starts_with(|c: char| c.is_ascii_digit()) && !key.is_empty() && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Waits for another agent on this conversation to end: a Claude whose terminal was
/// just closed, or a chat that lost its connection and goes on with its step. Two
/// would write to the same transcript.
/// shortcut: a Pi that began a new conversation is not found; upgrade if that happens in practice.
fn wait_script(session_id: &str) -> String {
    format!(
        "i=0; pi=$(cat {REMOTE_FOLDER}/pi-{session_id}.pid 2>/dev/null); \
         while pgrep -f \"[-]-(session-id|resume).{{1,4}}{session_id}\" >/dev/null 2>&1 || {{ [ -n \"$pi\" ] && ps -o args= -p \"$pi\" 2>/dev/null | grep -qw pi; }}; do \
         i=$((i+1)); [ $i -gt {OTHER_AGENT_WAIT_SECS} ] && {{ echo \"Another agent is still running on this conversation. Resume when it has ended.\" >&2; exit 1; }}; sleep 1; done"
    )
}

/// Prints the end of the conversation's transcript.
fn remote_history_command(session_id: &str, config_dir: Option<&str>) -> String {
    let home = config_dir.map_or("\"${CLAUDE_CONFIG_DIR:-$HOME/.claude}\"".to_string(), shell_quote);
    let script = format!(
        "{}; set -- {home}/projects/*/{session_id}.jsonl; [ ! -f \"$1\" ] || tail -c {REMOTE_TRANSCRIPT_BYTES} \"$1\"",
        wait_script(session_id)
    );
    format!("sh -c {}", shell_quote(&script))
}

fn check_trust(args: &ChatStartArgs) -> Result<Option<String>, String> {
    if args.remote_host.is_none() {
        std::fs::read_dir(&args.cwd).map_err(|e| start_error(args, &e))?;
    }
    untrusted_folder(args.remote_host.as_deref(), &args.cwd, config_dir(args), &args.trusted_folders)
}

/// `None` without a transcript: Claude starts a conversation only then, and
/// resumes one only otherwise.
fn history(args: &ChatStartArgs) -> Result<Option<Vec<ChatEvent>>, String> {
    // The others hand over the conversation once they run.
    if args.agent != Agent::Claude {
        return Ok(None);
    }
    let transcript = match &args.remote_host {
        Some(host) => {
            let command = remote_history_command(&args.session_id, config_dir(args));
            let output = ssh_exec_batch(host, &command).output().map_err(|e| e.to_string())?;
            check_ssh_output(&output)?;
            output.stdout
        }
        None => {
            // On Windows, closing a terminal ends its programs before it returns.
            if cfg!(unix) {
                let output = Command::new("sh").args(["-c", &wait_script(&args.session_id)]).output().map_err(|e| e.to_string())?;
                if !output.status.success() {
                    return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
                }
            }
            find_transcript(&local_projects_dir(config_dir(args)), &args.session_id)
                .and_then(|p| std::fs::read(p).ok())
                .unwrap_or_default()
        }
    };
    if transcript.is_empty() {
        return Ok(None);
    }
    Ok(Some(newest(history_events(&String::from_utf8_lossy(&transcript)))))
}

fn agent_command(args: &ChatStartArgs) -> Result<Command, String> {
    match &args.remote_host {
        Some(host) => {
            // No terminal can show ssh's question for a password here.
            let options: Vec<&str> = BATCH_MODE_OPTS.into_iter().chain(KEEP_ALIVE_OPTS).collect();
            Ok(ssh_exec_own_connection(host, "bash --norc -s", &options))
        }
        None => local_command(args),
    }
}

#[cfg(windows)]
fn local_command(args: &ChatStartArgs) -> Result<Command, String> {
    let mut cmd = Command::new(installed(args.agent)?);
    match args.agent {
        Agent::Claude => cmd.args(claude_args(args)).arg(OFFER_BYPASS),
        Agent::OpenCode => cmd.args(SERVE_ARGS),
        Agent::Pi => cmd.arg("--extension").arg(&args.approvals).args(pi_args(args)),
    };
    Ok(cmd)
}

#[cfg(windows)]
fn installed(agent: Agent) -> Result<String, String> {
    local_agent_path(agent.binary()).ok_or_else(|| format!("{} is not installed, or not on PATH.", agent.label()))
}

#[cfg(not(windows))]
fn local_command(args: &ChatStartArgs) -> Result<Command, String> {
    let mut cmd = Command::new("/bin/sh");
    cmd.args(["-c", &login_shell_script(args, "\"${SHELL:-/bin/sh}\"")]);
    Ok(cmd)
}

/// Interrupts the conversation in OpenCode's background service, which runs the
/// turns of its terminals. False when nothing ran there.
fn stop_in_service(args: &ChatStartArgs) -> Result<bool, String> {
    let api = ["api", "POST", &format!("/api/session/{}/interrupt", args.session_id)];
    #[cfg(windows)]
    let mut cmd = Command::new(installed(args.agent)?);
    #[cfg(windows)]
    cmd.args(api);
    #[cfg(not(windows))]
    let mut cmd = Command::new("/bin/sh");
    #[cfg(not(windows))]
    cmd.args(["-c", &format!("exec \"${{SHELL:-/bin/sh}}\" -l -i -c {}", shell_quote(&command_line(args.agent.binary(), &api)))]);
    cmd.current_dir(&args.cwd).envs(&args.env).stdin(Stdio::null());
    hide_window(&mut cmd);
    lead_session(&mut cmd);
    let output = cmd.output().map_err(|e| e.to_string())?;
    let said = String::from_utf8_lossy(&output.stdout);
    match [true, false].into_iter().find(|b| said.contains(&format!("\"interrupted\":{b}"))) {
        Some(was_running) => Ok(was_running),
        None => Err(format!(
            "A turn may still run in OpenCode's background service, and Atelier couldn't stop it.\n{}",
            stderr_tail(output.stderr.as_slice())
        )),
    }
}

/// Lets `kill_tree` reach what the agent started. The process also leaves the
/// terminal that Atelier can run in: an interactive shell would wait for it.
fn lead_session(_cmd: &mut Command) {
    #[cfg(unix)]
    // SAFETY: setsid(2) takes nothing and is async-signal-safe.
    unsafe {
        std::os::unix::process::CommandExt::pre_exec(_cmd, || {
            if libc::setsid() == -1 { Err(std::io::Error::last_os_error()) } else { Ok(()) }
        });
    }
}

fn wait_for_exit(child: &Mutex<Child>, limit: Option<Duration>) -> Option<ExitStatus> {
    let deadline = limit.map(|l| Instant::now() + l);
    loop {
        // Polled, so that a stop can take the lock to kill it.
        match locked(child).try_wait() {
            Ok(Some(status)) => return Some(status),
            Err(_) => return None,
            Ok(None) => {}
        }
        if deadline.is_some_and(|d| Instant::now() >= d) {
            return None;
        }
        thread::sleep(POLL);
    }
}

impl ChatSession {
    fn apply(&self, id: &str, step: Step, emit: &Emit) {
        for write in step.writes {
            let _ = self.input.send(write.to_string());
        }
        for event in step.events {
            emit(id, event);
        }
    }

    /// Closing stdin alone lets a running command go on to its end.
    fn stop(mut self) {
        for write in self.chat.interrupt().writes {
            let _ = self.input.send(write.to_string());
        }
        drop(self.input);
        if wait_for_exit(&self.child, Some(STOP_GRACE)).is_none() {
            kill_tree(&mut locked(&self.child));
            wait_for_exit(&self.child, Some(STOP_GRACE));
        }
    }
}

impl ChatMap {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        locked(&self.0)
    }

    /// Returns the conversation when the agent itself keeps it, else nothing.
    fn start(&self, args: ChatStartArgs, mut cmd: Command, emit: Emit) -> Result<Vec<ChatEvent>, String> {
        if args.remote_host.is_none() {
            cmd.current_dir(&args.cwd).envs(&args.env);
        }
        let password = match args.agent {
            Agent::OpenCode => new_password()?,
            Agent::Claude | Agent::Pi => String::new(),
        };
        if args.agent == Agent::OpenCode {
            cmd.env(PASSWORD_VARIABLE, &password).env_remove(OLD_PASSWORD_VARIABLE);
        }
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        hide_window(&mut cmd);
        lead_session(&mut cmd);
        let mut child = cmd.spawn().map_err(|e| start_error(&args, &e))?;
        let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            return Err(format!("Couldn't open the input and output of {}", args.agent.label()));
        };

        let errors = thread::spawn(move || stderr_tail(stderr));

        let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);
        let child = Arc::new(Mutex::new(child));
        let (input, written) = mpsc::channel::<String>();
        if args.remote_host.is_some() {
            let _ = input.send(remote_script(&args));
        }
        let chat: Box<dyn ChatAgent> = match args.agent {
            Agent::Claude => {
                let mut chat = ClaudeChat::default();
                for write in chat.begin(args.effort.clone()).writes {
                    let _ = input.send(write.to_string());
                }
                Box::new(chat)
            }
            Agent::OpenCode => Box::new(OpenCodeChat::new(&args.session_id, &args.cwd)),
            Agent::Pi => Box::new(PiChat::new(&args.session_id)),
        };
        let session = ChatSession { generation, input, child: child.clone(), chat };
        let outcome = {
            let mut inner = self.lock();
            let Inner { sessions, pending_kills } = &mut *inner;
            start_or_reject(sessions, pending_kills, args.id.clone(), session)
        };
        match outcome {
            StartOutcome::RejectedPendingKill(session) => {
                session.stop();
                return Err(CLOSED_AT_START.into());
            }
            StartOutcome::Displaced(previous) => {
                thread::spawn(move || previous.stop());
            }
            StartOutcome::Inserted => {}
        }

        let opened = match args.agent {
            Agent::Claude => Ok((pipe_lines(written, stdin, stdout), Vec::new())),
            Agent::OpenCode => self.open_opencode(&args, generation, written, (stdin, stdout), password, &emit),
            Agent::Pi => self.open_pi(&args, generation, pipe_lines(written, stdin, stdout), &emit),
        };
        let (lines, history) = match opened {
            Ok(opened) => opened,
            Err(error) => {
                let failed = self.lock().sessions.extract_if(|id, s| *id == args.id && s.generation == generation).next();
                if let Some((_, session)) = failed {
                    session.stop();
                }
                let said = errors.join().unwrap_or_default();
                return Err(format!("{error}\n{said}").trim().to_string());
            }
        };

        let map = self.clone();
        let id = args.id;
        thread::spawn(move || {
            for line in lines {
                let mut inner = map.lock();
                let Some(session) = inner.sessions.get_mut(&id).filter(|s| s.generation == generation) else { continue };
                let step = session.chat.on_line(&line);
                session.apply(&id, step, &emit);
            }
            let status = wait_for_exit(&child, None);
            // Absent when the pane was closed or restarted: nobody waits for this exit.
            if reap_if(&mut map.lock().sessions, &id, |s| s.generation == generation) {
                let message = errors.join().ok().filter(|text| !text.is_empty());
                emit(&id, ChatEvent::Exited { code: status.and_then(|s| s.code()), message });
            }
        });
        Ok(history)
    }

    fn open_opencode(
        &self,
        args: &ChatStartArgs,
        generation: u64,
        requests: mpsc::Receiver<String>,
        (stdin, stdout): (ChildStdin, ChildStdout),
        password: String,
        emit: &Emit,
    ) -> Result<(Lines, Vec<ChatEvent>), String> {
        let server = Server::connect(stdout, password)?;
        let conversation = server.open(&args.session_id, &args.cwd, || stop_in_service(args))?;
        let lines = server.run(requests, stdin)?;
        let mut chat = OpenCodeChat::new(&args.session_id, &args.cwd);
        let step = chat.begin(&conversation.session);
        self.take_over(args, generation, Box::new(chat), step, emit)?;
        Ok((Box::new(lines), newest(chat_opencode::history_events(&conversation.messages))))
    }

    fn open_pi(&self, args: &ChatStartArgs, generation: u64, mut lines: Lines, emit: &Emit) -> Result<(Lines, Vec<ChatEvent>), String> {
        let input = self.lock().sessions.get(&args.id).filter(|s| s.generation == generation).map(|s| s.input.clone());
        let input = input.ok_or(CLOSED_AT_START)?;
        let mut chat = PiChat::new(&args.session_id);
        let (step, history) = chat.open(&mut lines, |write| drop(input.send(write.to_string())))?;
        self.take_over(args, generation, Box::new(chat), step, emit)?;
        Ok((lines, newest(history)))
    }

    /// Puts the agent that is ready in the place of the one that only started.
    fn take_over(&self, args: &ChatStartArgs, generation: u64, chat: Box<dyn ChatAgent>, step: Step, emit: &Emit) -> Result<(), String> {
        let mut inner = self.lock();
        let session = inner.sessions.get_mut(&args.id).filter(|s| s.generation == generation).ok_or(CLOSED_AT_START)?;
        session.chat = chat;
        session.apply(&args.id, step, emit);
        Ok(())
    }

    fn with_session(
        &self,
        id: &str,
        emit: &Emit,
        act: impl FnOnce(&mut dyn ChatAgent) -> Result<Step, String>,
    ) -> Result<(), String> {
        let mut inner = self.lock();
        let session = inner.sessions.get_mut(id).ok_or("This chat is not running.")?;
        let step = act(session.chat.as_mut())?;
        session.apply(id, step, emit);
        Ok(())
    }

    fn stop(&self, id: &str) {
        let session = {
            let mut inner = self.lock();
            let Inner { sessions, pending_kills } = &mut *inner;
            stop_or_mark_pending(sessions, pending_kills, id)
        };
        if let Some(session) = session {
            session.stop();
        }
    }

    /// For the app's exit, which would otherwise leave each agent to finish its turn.
    pub fn stop_all(&self) {
        let sessions: Vec<ChatSession> = self.lock().sessions.drain().map(|(_, s)| s).collect();
        let stops: Vec<_> = sessions.into_iter().map(|s| thread::spawn(move || s.stop())).collect();
        for stop in stops {
            let _ = stop.join();
        }
    }
}

type Lines = Box<dyn Iterator<Item = String> + Send>;

/// For an agent that speaks over stdin and stdout.
fn pipe_lines(written: mpsc::Receiver<String>, mut stdin: ChildStdin, stdout: ChildStdout) -> Lines {
    thread::spawn(move || {
        for line in written {
            if writeln!(stdin, "{line}").and_then(|()| stdin.flush()).is_err() {
                break;
            }
        }
    });
    Box::new(BufReader::new(stdout).split(b'\n').map_while(Result::ok).map(|line| String::from_utf8_lossy(&line).into_owned()))
}

fn newest(mut events: Vec<ChatEvent>) -> Vec<ChatEvent> {
    events.drain(..events.len().saturating_sub(MAX_HISTORY));
    events
}

fn stderr_tail(stderr: impl Read) -> String {
    let mut tail = VecDeque::new();
    for line in BufReader::new(stderr).split(b'\n').map_while(Result::ok) {
        let line = String::from_utf8_lossy(&line).trim_end().to_string();
        // Every interactive bash without a terminal says these.
        if line.contains("cannot set terminal process group") || line.ends_with("no job control in this shell") {
            continue;
        }
        if tail.len() == STDERR_TAIL {
            tail.pop_front();
        }
        tail.push_back(line);
    }
    Vec::from(tail).join("\n").trim().to_string()
}

fn emitter(app: &AppHandle) -> Emit {
    let app = app.clone();
    Arc::new(move |id, event| {
        let _ = app.emit("chat-event", ChatEventPayload { id: id.to_string(), event });
    })
}

/// It becomes part of a script and of a path. An OpenCode id has a `_`.
fn validate_session(id: &str) -> Result<(), String> {
    if is_safe_id(&id.replacen('_', "", 1)) { Ok(()) } else { Err("invalid session id".into()) }
}

/// Starts the agent, in a folder that the user trusts only.
#[tauri::command]
pub async fn chat_start(app: AppHandle, mut args: ChatStartArgs) -> Result<ChatStart, String> {
    let map = app.state::<ChatMap>().inner().clone();
    let emit = emitter(&app);
    tauri::async_runtime::spawn_blocking(move || {
        validate_session(&args.session_id)?;
        if args.agent == Agent::OpenCode && args.remote_host.is_some() {
            return Err(format!("A chat with {} runs on this machine only, for now. Open this session in a terminal.", args.agent.label()));
        }
        if args.agent == Agent::Pi && args.remote_host.is_none() {
            args.approvals = write_approvals(&app.path().app_data_dir().map_err(|e| e.to_string())?)?;
        }
        // The pane does not know yet of a conversation whose first turn still ran.
        let (untrusted, history) = thread::scope(|s| {
            let history = s.spawn(|| history(&args));
            (check_trust(&args), history.join())
        });
        if let Some(folder) = untrusted? {
            return Ok(ChatStart::Untrusted { folder });
        }
        let history = history.map_err(|_| "Couldn't read the conversation")??;
        args.resume |= history.is_some();
        let command = agent_command(&args)?;
        let kept = map.start(args, command, emit)?;
        Ok(ChatStart::Started { history: history.unwrap_or(kept) })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn chat_send(app: AppHandle, map: State<'_, ChatMap>, id: String, message_id: String, text: String, delivery: Delivery) -> Result<(), String> {
    map.with_session(&id, &emitter(&app), |chat| Ok(chat.send(QueuedMessage { id: message_id, text }, delivery)))
}

#[tauri::command]
pub fn chat_send_queued(app: AppHandle, map: State<'_, ChatMap>, id: String, message_id: String) -> Result<(), String> {
    map.with_session(&id, &emitter(&app), |chat| Ok(chat.send_queued(&message_id)))
}

#[tauri::command]
pub fn chat_remove_queued(app: AppHandle, map: State<'_, ChatMap>, id: String, message_id: String) -> Result<(), String> {
    map.with_session(&id, &emitter(&app), |chat| Ok(chat.remove_queued(&message_id)))
}

#[tauri::command]
pub fn chat_interrupt(app: AppHandle, map: State<'_, ChatMap>, id: String) -> Result<(), String> {
    map.with_session(&id, &emitter(&app), |chat| Ok(chat.interrupt()))
}

#[tauri::command]
pub fn chat_answer(app: AppHandle, map: State<'_, ChatMap>, id: String, request_id: String, answer: Answer) -> Result<(), String> {
    map.with_session(&id, &emitter(&app), |chat| chat.answer(&request_id, answer))
}

#[tauri::command]
pub fn chat_set(app: AppHandle, map: State<'_, ChatMap>, id: String, setting: Setting) -> Result<(), String> {
    map.with_session(&id, &emitter(&app), |chat| Ok(chat.set(setting)))
}

/// Resolves once the process is gone, so that a terminal can resume its conversation.
#[tauri::command]
pub async fn chat_stop(map: State<'_, ChatMap>, id: String) -> Result<(), String> {
    let map = map.inner().clone();
    tauri::async_runtime::spawn_blocking(move || map.stop(&id)).await.map_err(|e| e.to_string())
}

/// Resolves once no agent runs on the conversation: one that lost its connection
/// goes on with its step on the host.
#[tauri::command]
pub async fn chat_wait(host: String, session_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_session(&session_id)?;
        let output = ssh_exec_batch(&host, &format!("sh -c {}", shell_quote(&wait_script(&session_id)))).output().map_err(|e| e.to_string())?;
        check_ssh_output(&output).map(|_| ())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "chat_tests.rs"]
mod tests;
