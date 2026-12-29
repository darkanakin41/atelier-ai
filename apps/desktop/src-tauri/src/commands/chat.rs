//! Chat sessions: one live agent process per session, fed over stdin. This
//! module owns the processes; `ClaudeChat` owns what their messages mean.
use super::agent_sync::{kill_tree, lead_process_group};
use super::agents::{hide_window, local_agent_path};
use super::chat_claude::{history_events, ClaudeChat};
use super::chat_contract::{Answer, ChatEvent, Delivery, QueuedMessage, Step};
use super::claude_config_dir::local_projects_dir;
use super::pending_registry::{reap_if, start_or_reject, stop_or_mark_pending, StartOutcome};
use super::session_stats::find_transcript;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

/// An interrupted Claude ends within about 0.3 s; one that does not is killed.
const STOP_GRACE: Duration = Duration::from_secs(2);
const POLL: Duration = Duration::from_millis(25);
const STDERR_TAIL: usize = 20;
/// The newest events of a resumed conversation that are shown again.
const MAX_HISTORY: usize = 600;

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
    #[serde(default)]
    plan_mode: bool,
    #[serde(default)]
    extra_args: String,
    #[serde(default)]
    env: HashMap<String, String>,
    config_dir: Option<String>,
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
        cmd.args(claude_args(&args))
            .current_dir(&args.cwd)
            .envs(&args.env)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        hide_window(&mut cmd);
        lead_process_group(&mut cmd);
        let mut child = cmd.spawn().map_err(|e| format!("Couldn't start Claude Code: {e}"))?;
        let (Some(mut stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            return Err("Couldn't open Claude Code's input and output".into());
        };

        let (input, lines) = mpsc::channel::<String>();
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
        let session = ChatSession { generation, input, child: child.clone(), chat: ClaudeChat::default() };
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
        if tail.len() == STDERR_TAIL {
            tail.pop_front();
        }
        tail.push_back(String::from_utf8_lossy(&line).trim_end().to_string());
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
        let path = local_agent_path("claude").ok_or("Claude Code is not installed, or not on PATH.")?;
        let mut history = Vec::new();
        if args.resume {
            let transcript = find_transcript(&local_projects_dir(args.config_dir.as_deref()), &args.session_id);
            history = transcript.and_then(|p| std::fs::read(p).ok()).map(|b| history_events(&String::from_utf8_lossy(&b))).unwrap_or_default();
            history.drain(..history.len().saturating_sub(MAX_HISTORY));
        }
        map.start(args, Command::new(path), emit)?;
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

/// Resolves once the process is gone, so that a terminal can resume its conversation.
#[tauri::command]
pub async fn chat_stop(map: State<'_, ChatMap>, id: String) -> Result<(), String> {
    let map = map.inner().clone();
    tauri::async_runtime::spawn_blocking(move || map.stop(&id)).await.map_err(|e| e.to_string())
}

#[cfg(test)]
#[path = "chat_tests.rs"]
mod tests;
