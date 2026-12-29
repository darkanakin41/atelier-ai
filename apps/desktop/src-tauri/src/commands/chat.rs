//! Chat sessions: one live agent process per session, fed over stdin. This
//! module owns the processes; `ClaudeChat` owns what their messages mean.
use super::agent_sync::{kill_tree, lead_process_group};
use super::agents::{hide_window, local_agent_path};
use super::chat_claude::{history_events, ClaudeChat};
use super::chat_contract::{Answer, ChatEvent, Delivery, QueuedMessage, Setting, Step};
use super::claude_config_dir::local_projects_dir;
use super::pending_registry::{reap_if, start_or_reject, stop_or_mark_pending, StartOutcome};
use super::session_stats::{find_transcript, validate};
use super::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec_batch, ssh_exec_own_connection, BATCH_MODE_OPTS};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

/// An interrupted Claude ends within about 0.3 s; one that does not is killed.
/// Lets the user pick the mode that never asks; the session does not start in
/// it. Claude refuses to start with this flag as root.
const OFFER_BYPASS: &str = "--allow-dangerously-skip-permissions";
const STOP_GRACE: Duration = Duration::from_secs(2);
const POLL: Duration = Duration::from_millis(25);
const STDERR_TAIL: usize = 20;
/// The newest events of a resumed conversation that are shown again.
const MAX_HISTORY: usize = 600;
/// The end of a remote transcript that is enough for them.
const REMOTE_TRANSCRIPT_BYTES: u32 = 4_000_000;
const OTHER_CLAUDE_WAIT_SECS: u32 = 90;
/// Ends a connection that is gone after about a minute, so the pane can say so.
const KEEP_ALIVE_OPTS: [&str; 4] = ["-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"];

static NEXT_GENERATION: AtomicU64 = AtomicU64::new(0);

type Emit = Arc<dyn Fn(&str, ChatEvent) + Send + Sync>;

struct ChatSession {
    generation: u64,
    /// Dropping it closes the agent's stdin.
    input: mpsc::Sender<String>,
    child: Arc<Mutex<Child>>,
    chat: ClaudeChat,
}

#[derive(Default)]
struct Inner {
    sessions: HashMap<String, ChatSession>,
    pending_kills: HashSet<String>,
}

#[derive(Default, Clone)]
pub struct ChatMap(Arc<Mutex<Inner>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatStartArgs {
    id: String,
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
}

#[derive(Serialize, Clone)]
struct ChatEventPayload {
    id: String,
    event: ChatEvent,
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

// A terminal pane opens in the home folder instead, but there an agent would
// change files that the user did not choose.
fn start_error(args: &ChatStartArgs, error: &std::io::Error) -> String {
    let cwd = &args.cwd;
    if let Some(host) = &args.remote_host {
        format!("Couldn't start ssh to {host}: {error}")
    } else if Path::new(cwd).is_dir() {
        format!("Couldn't start Claude Code in \"{cwd}\": {error}")
    } else {
        format!("The folder of this workspace does not exist on this machine, or cannot be opened: \"{cwd}\"")
    }
}

/// What `bash -s` runs on the host. It travels over stdin, so the environment
/// never shows in the host's process list; bash reads stdin one line at a time,
/// and what follows this one is Claude's. Claude starts from the user's
/// interactive login shell, as in a terminal pane, for its PATH and secrets. That
/// shell's startup files get no stdin, or they could take the first message.
fn remote_script(args: &ChatStartArgs) -> String {
    let exports: String = args
        .env
        .iter()
        .filter(|(key, _)| is_env_name(key))
        .map(|(key, value)| format!("export {key}={}; ", shell_quote(value)))
        .collect();
    let line: Vec<String> = claude_args(args).iter().map(|a| shell_quote(a)).collect();
    let claude = shell_quote(&format!("claude {}", line.join(" ")));
    format!(
        "{exports}cd {} || exit $?; exec 3<&0 </dev/null; bypass=; [ \"$(id -u)\" = 0 ] || bypass=' {OFFER_BYPASS}'; shell=$(getent passwd \"$(id -u)\" 2>/dev/null | cut -d: -f7); exec \"${{shell:-${{SHELL:-/bin/sh}}}}\" -l -i -c {claude}\"$bypass <&3\"",
        remote_path_arg(&args.cwd)
    )
}

fn is_env_name(key: &str) -> bool {
    !key.starts_with(|c: char| c.is_ascii_digit()) && !key.is_empty() && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Prints the end of the conversation's transcript.
/// Waits for another Claude on this conversation to end: one whose terminal was
/// just closed, or one that lost its connection and goes on with its step. Two
/// would write to the same transcript.
fn wait_script(session_id: &str) -> String {
    format!(
        "i=0; while pgrep -f \"[-]-(session-id|resume).{{1,4}}{session_id}\" >/dev/null 2>&1; do \
         i=$((i+1)); [ $i -gt {OTHER_CLAUDE_WAIT_SECS} ] && {{ echo \"Another Claude is still running on this conversation. Resume when it has ended.\" >&2; exit 1; }}; sleep 1; done"
    )
}

fn remote_history_command(session_id: &str, config_dir: Option<&str>) -> String {
    let home = config_dir.map_or("\"${CLAUDE_CONFIG_DIR:-$HOME/.claude}\"".to_string(), shell_quote);
    let script = format!(
        "{}; set -- {home}/projects/*/{session_id}.jsonl; [ ! -f \"$1\" ] || tail -c {REMOTE_TRANSCRIPT_BYTES} \"$1\"",
        wait_script(session_id)
    );
    format!("sh -c {}", shell_quote(&script))
}

fn history(args: &ChatStartArgs) -> Result<Vec<ChatEvent>, String> {
    let transcript = match &args.remote_host {
        Some(host) => {
            let command = remote_history_command(&args.session_id, args.config_dir.as_deref());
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
            find_transcript(&local_projects_dir(args.config_dir.as_deref()), &args.session_id)
                .and_then(|p| std::fs::read(p).ok())
                .unwrap_or_default()
        }
    };
    let mut events = history_events(&String::from_utf8_lossy(&transcript));
    events.drain(..events.len().saturating_sub(MAX_HISTORY));
    Ok(events)
}

fn agent_command(args: &ChatStartArgs) -> Result<Command, String> {
    match &args.remote_host {
        Some(host) => {
            // No terminal can show ssh's question for a password here.
            let options: Vec<&str> = BATCH_MODE_OPTS.into_iter().chain(KEEP_ALIVE_OPTS).collect();
            Ok(ssh_exec_own_connection(host, "bash --norc -s", &options))
        }
        None => local_agent_path("claude")
            .map(Command::new)
            .ok_or_else(|| "Claude Code is not installed, or not on PATH.".to_string()),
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

    fn start(&self, args: ChatStartArgs, mut cmd: Command, emit: Emit) -> Result<(), String> {
        if args.remote_host.is_none() {
            cmd.args(claude_args(&args)).arg(OFFER_BYPASS).current_dir(&args.cwd).envs(&args.env);
        }
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        hide_window(&mut cmd);
        lead_process_group(&mut cmd);
        let mut child = cmd.spawn().map_err(|e| start_error(&args, &e))?;
        let (Some(mut stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            return Err("Couldn't open Claude Code's input and output".into());
        };

        let (input, lines) = mpsc::channel::<String>();
        if args.remote_host.is_some() {
            let _ = input.send(remote_script(&args));
        }
        thread::spawn(move || {
            for line in lines {
                if writeln!(stdin, "{line}").and_then(|()| stdin.flush()).is_err() {
                    break;
                }
            }
        });
        let errors = thread::spawn(move || stderr_tail(stderr));

        let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);
        let child = Arc::new(Mutex::new(child));
        let mut chat = ClaudeChat::default();
        for write in chat.begin(args.effort.clone()).writes {
            let _ = input.send(write.to_string());
        }
        let session = ChatSession { generation, input, child: child.clone(), chat };
        let outcome = {
            let mut inner = self.lock();
            let Inner { sessions, pending_kills } = &mut *inner;
            start_or_reject(sessions, pending_kills, args.id.clone(), session)
        };
        match outcome {
            StartOutcome::RejectedPendingKill(session) => {
                session.stop();
                return Err("The session was closed while it started".into());
            }
            StartOutcome::Displaced(previous) => {
                thread::spawn(move || previous.stop());
            }
            StartOutcome::Inserted => {}
        }

        let map = self.clone();
        let id = args.id;
        thread::spawn(move || {
            for line in BufReader::new(stdout).split(b'\n').map_while(Result::ok) {
                let mut inner = map.lock();
                let Some(session) = inner.sessions.get_mut(&id).filter(|s| s.generation == generation) else { continue };
                let step = session.chat.on_line(&String::from_utf8_lossy(&line));
                session.apply(&id, step, &emit);
            }
            let status = wait_for_exit(&child, None);
            // Absent when the pane was closed or restarted: nobody waits for this exit.
            if reap_if(&mut map.lock().sessions, &id, |s| s.generation == generation) {
                let message = errors.join().ok().filter(|text| !text.is_empty());
                emit(&id, ChatEvent::Exited { code: status.and_then(|s| s.code()), message });
            }
        });
        Ok(())
    }

    fn with_session(
        &self,
        id: &str,
        emit: &Emit,
        act: impl FnOnce(&mut ClaudeChat) -> Result<Step, String>,
    ) -> Result<(), String> {
        let mut inner = self.lock();
        let session = inner.sessions.get_mut(id).ok_or("This chat is not running.")?;
        let step = act(&mut session.chat)?;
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

/// Starts the agent and returns the conversation it resumes, empty for a new one.
#[tauri::command]
pub async fn chat_start(app: AppHandle, args: ChatStartArgs) -> Result<Vec<ChatEvent>, String> {
    let map = app.state::<ChatMap>().inner().clone();
    let emit = emitter(&app);
    tauri::async_runtime::spawn_blocking(move || {
        validate(&args.session_id)?;
        let command = agent_command(&args)?;
        let history = if args.resume { history(&args)? } else { Vec::new() };
        map.start(args, command, emit)?;
        Ok(history)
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

#[cfg(test)]
#[path = "chat_tests.rs"]
mod tests;
