//! Pi's RPC mode: JSON lines on stdin and stdout. Pi has no approvals of its
//! own, so `chat_pi_approvals.js` runs inside it and asks here before each tool
//! call.
use super::chat_agent::{choice, result_text, text_of, tool_detail, tool_summary, ChatAgent, Outbox, NOT_WAITING};
use super::chat_contract::{Answer, ChatEvent, ModelChoice, Question, QuestionOption, QueuedMessage, Setting, Step, TurnOutcome};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};

pub(super) const APPROVALS: &str = include_str!("chat_pi_approvals.js");
/// What the extension calls its requests and its sign that it runs.
const TOOL_CALL: &str = "atelier:tool_call";
const STATUS_KEY: &str = "atelier";

const ASK: &str = "default";
const ACCEPT_EDITS: &str = "acceptEdits";
/// The frontend warns before this one.
const BYPASS: &str = "bypassPermissions";

/// These change nothing by themselves: each call that a `codemode` script makes asks too.
const HARMLESS: [&str; 6] = ["read", "grep", "find", "ls", "tool_search", "codemode"];
const EDITS: [&str; 2] = ["edit", "write"];

enum Dialog {
    /// The tool call that waits, and what "always allow" would remember.
    ToolCall { call: String, rule: String },
    Confirm,
    Text,
}

#[derive(Default)]
pub struct PiChat {
    session: String,
    folder: PathBuf,
    outbox: Outbox,
    /// The approval extension runs.
    guarded: bool,
    running: bool,
    interrupting: bool,
    /// Unread at the last stop.
    stopping: HashSet<String>,
    /// Pi forgets a stop that arrives before the turn has started. Holds until the next message.
    keep_stopped: bool,
    /// Messages that Pi has not answered yet.
    sent: HashSet<String>,
    failure: Option<String>,
    pending: HashMap<String, Dialog>,
    mode: String,
    /// The tool calls that the user allowed for the rest of this chat.
    allowed: HashSet<String>,
    /// Pi gives its messages no ids.
    messages: usize,
    models: Vec<ModelChoice>,
    /// Provider and id of each model.
    model_ids: HashMap<String, (String, String)>,
    model: Option<String>,
    efforts: Vec<String>,
}

fn model_value(model: &Value) -> Option<String> {
    Some(format!("{}/{}", model["provider"].as_str()?, model["id"].as_str()?))
}

fn tool_started(id: &str, tool: &str, input: &Value) -> ChatEvent {
    ChatEvent::ToolStarted { id: id.into(), tool: tool.into(), summary: tool_summary(input), detail: tool_detail(tool, input), subagent: false }
}

fn message_text(message: &Value) -> String {
    let blocks = message["content"].as_array().into_iter().flatten();
    let text = blocks.filter(|b| text_of(b, "type") == "text").map(|b| text_of(b, "text")).collect::<Vec<_>>().join("\n");
    message["content"].as_str().map_or(text, str::to_string)
}

fn is_command(text: &str, names: &[&str]) -> bool {
    text.strip_prefix('/').and_then(|t| t.split_whitespace().next()).is_some_and(|name| names.contains(&name))
}

/// Commands of Pi's terminal, which it does not know as messages.
fn starts_over(text: &str) -> bool {
    is_command(text, &["new", "clear"])
}

fn compacts(text: &str) -> bool {
    is_command(text, &["compact"])
}

/// Whether an edit of `path` stays in the project. Hidden files are left out:
/// they can hold hooks and settings that run code. So is a path in a form that
/// Pi reads in its own way.
fn is_plain_project_file(folder: &Path, path: &str) -> bool {
    if path.is_empty() || path.starts_with(['~', '@']) || path.contains("://") {
        return false;
    }
    let full = folder.join(path);
    let Ok(inner) = full.strip_prefix(folder) else { return false };
    let is_plain = |c: Component| matches!(c, Component::Normal(name) if !name.to_string_lossy().starts_with('.'));
    if !inner.components().all(|c| c == Component::CurDir || is_plain(c)) {
        return false;
    }
    // A link can lead out of the project.
    let Some(real) = full.ancestors().find(|p| p.symlink_metadata().is_ok()) else { return false };
    match (real.canonicalize(), folder.canonicalize()) {
        (Ok(real), Ok(folder)) => real.strip_prefix(&folder).is_ok_and(|inner| inner.components().all(is_plain)),
        _ => false,
    }
}

/// The conversation so far, from Pi's messages in order.
fn history_events(messages: &Value) -> Vec<ChatEvent> {
    let mut events = Vec::new();
    for (i, message) in messages.as_array().into_iter().flatten().enumerate() {
        match text_of(message, "role") {
            "user" => events.push(ChatEvent::UserMessage { id: format!("h{i}"), text: message_text(message), waiting: false }),
            "assistant" => {
                for (j, block) in message["content"].as_array().into_iter().flatten().enumerate() {
                    match text_of(block, "type") {
                        "text" => events.push(ChatEvent::Text { id: format!("h{i}:{j}"), text: text_of(block, "text").into() }),
                        "toolCall" => events.push(tool_started(text_of(block, "id"), text_of(block, "name"), &block["arguments"])),
                        _ => {}
                    }
                }
            }
            "toolResult" => events.push(ChatEvent::ToolEnded {
                id: text_of(message, "toolCallId").into(),
                output: result_text(&message["content"]),
                failed: message["isError"] == true,
            }),
            _ => {}
        }
    }
    events
}

impl PiChat {
    pub fn new(session: &str, folder: &str) -> Self {
        Self { session: session.into(), folder: folder.into(), mode: ASK.into(), ..Self::default() }
    }

    /// Reads Pi's state and conversation. Fails when the approval extension does
    /// not run: Pi would then do everything without asking.
    pub fn open(&mut self, lines: &mut dyn Iterator<Item = String>, mut write: impl FnMut(Value)) -> Result<(Step, Vec<ChatEvent>), String> {
        for command in ["get_state", "get_available_models", "get_available_thinking_levels", "get_messages"] {
            write(json!({ "type": command }));
        }
        let mut opened = Step::default();
        for line in lines {
            let Ok(message) = serde_json::from_str::<Value>(&line) else { continue };
            if text_of(&message, "command") == "get_messages" {
                if !self.guarded {
                    return Err("Pi started without Atelier's approval requests, so the chat was not opened.".into());
                }
                opened.events.push(ChatEvent::Info { model: None, mode: Some(self.mode.clone()), effort: None });
                return Ok((opened, history_events(&message["data"]["messages"])));
            }
            let is_greeting = text_of(&message, "method") == "notify" && text_of(&message, "notifyType") == "info";
            let step = if is_greeting { Step::default() } else { self.on_line(&line) };
            // No pane shows a question yet, and Pi would wait for it.
            for (id, _) in self.pending.drain() {
                write(json!({ "type": "extension_ui_response", "id": id, "cancelled": true }));
            }
            step.writes.into_iter().for_each(&mut write);
            opened.events.extend(step.events.into_iter().filter(|e| !matches!(e, ChatEvent::QuestionRequested { .. })));
        }
        Err("Pi ended while it started.".into())
    }

    fn offer(&self, step: &mut Step) {
        let modes = vec![
            choice(ASK, "Ask first", "Asks before edits and commands"),
            choice(ACCEPT_EDITS, "Accept edits", "Edits files of the project without asking, asks for the rest"),
            choice(BYPASS, "Bypass permissions", "Never asks"),
        ];
        let mut models = self.models.clone();
        // Pi tells the levels of the current model only.
        if let Some(current) = models.iter_mut().find(|m| Some(&m.choice.value) == self.model.as_ref()) {
            current.efforts = if self.efforts.len() > 1 { self.efforts.clone() } else { Vec::new() };
        }
        step.events.push(ChatEvent::Options { modes, models });
    }

    fn finish(&mut self, step: &mut Step) {
        let failure = self.failure.take();
        for (id, dialog) in std::mem::take(&mut self.pending) {
            if !matches!(dialog, Dialog::ToolCall { .. }) {
                step.writes.push(json!({ "type": "extension_ui_response", "id": id, "cancelled": true }));
            }
            step.events.push(ChatEvent::RequestClosed { id });
        }
        if self.interrupting {
            self.outbox.take_back(|m| self.stopping.contains(&m.id) && !self.sent.contains(&m.id), step);
        }
        // Pi has yet to start on a message that was sent as the turn ended.
        if !self.outbox.unread.is_empty() || !self.outbox.working {
            step.events.extend(failure.map(|text| ChatEvent::Notice { text }));
            return;
        }
        let (outcome, message) = match failure {
            _ if std::mem::take(&mut self.interrupting) => (TurnOutcome::Interrupted, None),
            Some(message) => (TurnOutcome::Failed, Some(message)),
            None => (TurnOutcome::Completed, None),
        };
        self.outbox.end_turn(outcome, message, step);
        if outcome == TurnOutcome::Completed {
            self.write_next(step);
        }
    }

    fn finish_unless_running(&mut self, step: &mut Step) {
        if !self.running && self.sent.is_empty() {
            self.finish(step);
        }
    }

    fn on_response(&mut self, message: &Value, step: &mut Step) {
        let id = text_of(message, "id");
        let data = &message["data"];
        let error = (message["success"] == false).then(|| text_of(message, "error").to_string());
        let command = text_of(message, "command");
        self.sent.remove(id);
        match (command, error) {
            ("prompt", Some(error)) => {
                self.outbox.take_back(|m| m.id == id, step);
                self.failure = Some(error);
                self.finish_unless_running(step);
            }
            ("prompt", None) if data["disposition"] == "handled" => {
                self.outbox.mark_read(id, step);
                self.finish_unless_running(step);
            }
            // Its turn starts next, or it was read already.
            ("prompt", None) => {}
            ("compact", error) => {
                self.outbox.mark_read(id, step);
                let done = "Pi summarized the conversation to free up context.".to_string();
                step.events.push(ChatEvent::Notice { text: error.unwrap_or(done) });
                self.finish_unless_running(step);
            }
            ("new_session", error) => {
                self.outbox.mark_read(id, step);
                if error.is_none() && data["cancelled"] != true {
                    self.allowed.clear();
                    step.events.push(ChatEvent::ConversationReset);
                    step.writes.push(json!({ "type": "get_state" }));
                } else {
                    let refused = "An extension of Pi kept this conversation open.".to_string();
                    step.events.push(ChatEvent::Notice { text: error.unwrap_or(refused) });
                }
                self.finish_unless_running(step);
            }
            ("abort", None) => self.finish_unless_running(step),
            // An older Pi has no `clear_queue`; a stop then lets it read what waits.
            ("clear_queue", _) => {}
            (_, Some(error)) => step.events.push(ChatEvent::Notice { text: error }),
            ("get_state", None) => {
                let session = text_of(data, "sessionId");
                if !session.is_empty() && session != self.session {
                    self.session = session.to_string();
                    step.events.push(ChatEvent::ConversationStarted { id: session.to_string() });
                }
                self.model = model_value(&data["model"]).or(self.model.take());
                let effort = data["thinkingLevel"].as_str().map(str::to_string);
                step.events.push(ChatEvent::Info { model: self.model.clone(), mode: None, effort });
            }
            ("get_available_models", None) => {
                let models = data["models"].as_array().into_iter().flatten();
                let ids = |m: &Value| Some((model_value(m)?, (text_of(m, "provider").to_string(), text_of(m, "id").to_string())));
                self.model_ids = models.clone().filter_map(ids).collect();
                self.models = models
                    .filter_map(|m| {
                        let value = model_value(m)?;
                        Some(ModelChoice { choice: choice(&value, text_of(m, "name"), text_of(m, "provider")), resolved: value, efforts: Vec::new() })
                    })
                    .collect();
                self.offer(step);
            }
            ("get_available_thinking_levels", None) => {
                self.efforts = data["levels"].as_array().into_iter().flatten().filter_map(|l| l.as_str().map(str::to_string)).collect();
                self.offer(step);
            }
            ("set_model", None) => {
                if let Some(model) = model_value(data) {
                    step.events.push(ChatEvent::SettingChanged { setting: Setting::Model(model) });
                }
                step.writes.extend(["get_state", "get_available_thinking_levels"].map(|c| json!({ "type": c })));
            }
            ("set_thinking_level", None) => step.events.push(ChatEvent::SettingChanged { setting: Setting::Effort(id.to_string()) }),
            _ => {}
        }
    }

    /// What "always allow" remembers: this very call, or every call to an MCP tool.
    fn rule(tool: &str, input: &Value) -> String {
        if tool.starts_with("mcp__") {
            tool.to_string()
        } else {
            format!("{tool}({})", tool_detail(tool, input))
        }
    }

    fn may_run(&self, tool: &str, input: &Value, rule: &str) -> bool {
        HARMLESS.contains(&tool)
            || self.mode == BYPASS
            || self.allowed.contains(rule)
            || (self.mode == ACCEPT_EDITS && EDITS.contains(&tool) && is_plain_project_file(&self.folder, text_of(input, "path")))
    }

    fn on_dialog(&mut self, message: &Value, step: &mut Step) {
        let id = text_of(message, "id").to_string();
        let title = text_of(message, "title");
        let method = text_of(message, "method");
        if title == TOOL_CALL {
            let asked: Value = serde_json::from_str(text_of(message, "message")).unwrap_or_default();
            let (tool, input) = (text_of(&asked, "tool"), &asked["input"]);
            let rule = Self::rule(tool, input);
            if self.may_run(tool, input, &rule) {
                step.writes.push(json!({ "type": "extension_ui_response", "id": id, "confirmed": true }));
                return;
            }
            step.events.push(ChatEvent::ApprovalRequested {
                id: id.clone(),
                tool: tool.into(),
                summary: tool_summary(input),
                detail: tool_detail(tool, input),
                subagent: false,
                remember: Some(format!("{rule} (this chat, until it restarts)")),
            });
            self.pending.insert(id, Dialog::ToolCall { call: text_of(&asked, "call").into(), rule });
            return;
        }
        let option = |label: &str| QuestionOption { label: label.into(), description: String::new() };
        let options = match method {
            "confirm" => ["Yes", "No"].map(option).into(),
            _ => message["options"].as_array().into_iter().flatten().filter_map(Value::as_str).map(option).collect::<Vec<_>>(),
        };
        let more = ["message", "placeholder", "prefill"].map(|key| text_of(message, key)).into_iter().filter(|t| !t.is_empty());
        let question = std::iter::once(title).chain(more).collect::<Vec<_>>().join("\n");
        let custom = options.is_empty();
        let question = Question { question, header: String::new(), multi_select: false, options, required: true, custom };
        let intro = Some("An extension of Pi asks this.".to_string());
        step.events.push(ChatEvent::QuestionRequested { id: id.clone(), intro, questions: vec![question] });
        self.pending.insert(id, if method == "confirm" { Dialog::Confirm } else { Dialog::Text });
    }

    fn on_message_start(&mut self, message: &Value, step: &mut Step) {
        match text_of(message, "role") {
            "assistant" => self.messages += 1,
            // Without its id. A template or a skill changes the text, but not the order.
            "user" => {
                let text = message_text(message);
                let unread = &self.outbox.unread;
                let read = unread.iter().find(|m| m.text == text).or(unread.first()).map(|m| m.id.clone());
                if let Some(id) = read {
                    self.outbox.mark_read(&id, step);
                }
            }
            _ => {}
        }
    }

    fn on_event(&mut self, kind: &str, message: &Value, step: &mut Step) {
        let call = text_of(message, "toolCallId");
        match kind {
            "agent_start" => {
                self.running = true;
                self.failure = None;
                self.outbox.start_turn(step);
                self.interrupting = self.keep_stopped;
                if self.keep_stopped {
                    step.writes.push(json!({ "type": "abort" }));
                }
            }
            "agent_settled" => {
                self.running = false;
                self.interrupting |= message["aborted"] == true;
                self.finish(step);
            }
            "message_start" => self.on_message_start(&message["message"], step),
            "message_update" => {
                let update = &message["assistantMessageEvent"];
                let id = format!("{}:{}", self.messages, update["contentIndex"]);
                match text_of(update, "type") {
                    "text_delta" => step.events.push(ChatEvent::TextDelta { id, text: text_of(update, "delta").into() }),
                    "text_end" => step.events.push(ChatEvent::Text { id, text: text_of(update, "content").into() }),
                    _ => {}
                }
            }
            "message_end" if text_of(&message["message"], "role") == "assistant" => {
                let ended = &message["message"];
                let said = Some(text_of(ended, "errorMessage")).filter(|s| !s.is_empty()).unwrap_or("Pi reported an error without a message.");
                self.failure = (text_of(ended, "stopReason") == "error").then(|| said.to_string());
            }
            "tool_execution_start" => step.events.push(tool_started(call, text_of(message, "toolName"), &message["args"])),
            "tool_execution_end" => {
                let is_closed = |d: &Dialog| matches!(d, Dialog::ToolCall { call: waiting, .. } if waiting == call);
                step.events.extend(self.pending.extract_if(|_, d| is_closed(d)).map(|(id, _)| ChatEvent::RequestClosed { id }));
                let output = result_text(&message["result"]["content"]);
                step.events.push(ChatEvent::ToolEnded { id: call.into(), output, failed: message["isError"] == true });
            }
            "thinking_level_changed" => {
                step.events.push(ChatEvent::Info { model: None, mode: None, effort: message["level"].as_str().map(str::to_string) });
            }
            "auto_retry_start" => step.events.push(ChatEvent::Notice { text: format!("Pi tries again: {}", text_of(message, "errorMessage")) }),
            "extension_error" => {
                let text = format!("An extension of Pi failed ({}): {}", text_of(message, "extensionPath"), text_of(message, "error"));
                step.events.push(ChatEvent::Notice { text });
            }
            "extension_ui_request" => match text_of(message, "method") {
                "setStatus" if text_of(message, "statusKey") == STATUS_KEY => self.guarded = true,
                "notify" => step.events.push(ChatEvent::Notice { text: text_of(message, "message").into() }),
                "select" | "confirm" | "input" | "editor" => self.on_dialog(message, step),
                _ => {}
            },
            _ => {}
        }
    }

    /// Pi would stop its turn for these.
    fn must_wait(&self, text: &str) -> bool {
        self.outbox.working && (compacts(text) || starts_over(text))
    }
}

impl ChatAgent for PiChat {
    fn outbox(&mut self) -> &mut Outbox {
        &mut self.outbox
    }

    fn encode(&mut self, message: &QueuedMessage) -> Value {
        let QueuedMessage { id, text } = message;
        self.keep_stopped = false;
        self.sent.insert(id.clone());
        if starts_over(text) {
            json!({ "id": id, "type": "new_session" })
        } else if compacts(text) {
            let focus = text.trim_start_matches("/compact").trim();
            json!({ "id": id, "type": "compact", "customInstructions": (!focus.is_empty()).then_some(focus) })
        } else {
            json!({ "id": id, "type": "prompt", "message": text, "streamingBehavior": "steer" })
        }
    }

    fn holds(&self, message: &QueuedMessage) -> bool {
        self.must_wait(&message.text)
    }

    fn on_line(&mut self, line: &str) -> Step {
        let mut step = Step::default();
        let Ok(message) = serde_json::from_str::<Value>(line) else { return step };
        match text_of(&message, "type") {
            "response" => self.on_response(&message, &mut step),
            kind => self.on_event(kind, &message, &mut step),
        }
        step
    }

    fn interrupt(&mut self) -> Step {
        let mut step = Step::default();
        if !self.outbox.working {
            return step;
        }
        self.interrupting = true;
        self.stopping = self.outbox.unread.iter().map(|m| m.id.clone()).collect();
        self.keep_stopped = !self.stopping.is_empty();
        // A stop alone would go on with the messages that wait.
        step.writes.extend(["clear_queue", "abort"].map(|command| json!({ "type": command })));
        step
    }

    fn answer(&mut self, id: &str, answer: Answer) -> Result<Step, String> {
        let reply = match (self.pending.get(id).ok_or(NOT_WAITING)?, answer) {
            (Dialog::ToolCall { rule, .. }, Answer::Allow { remember }) => {
                if remember {
                    self.allowed.insert(rule.clone());
                }
                json!({ "confirmed": true })
            }
            (Dialog::ToolCall { .. }, Answer::Deny) => json!({ "confirmed": false }),
            (_, Answer::Deny) => json!({ "cancelled": true }),
            (dialog, Answer::Answers { answers }) if answers.len() == 1 && !matches!(dialog, Dialog::ToolCall { .. }) => {
                let said = answers[0].join(", ");
                if matches!(dialog, Dialog::Confirm) { json!({ "confirmed": said == "Yes" }) } else { json!({ "value": said }) }
            }
            _ => return Err("The answers do not match the questions.".into()),
        };
        self.pending.remove(id);
        let mut write = json!({ "type": "extension_ui_response", "id": id });
        write.as_object_mut().into_iter().for_each(|w| w.extend(reply.as_object().cloned().unwrap_or_default()));
        Ok(Step { writes: vec![write], events: vec![ChatEvent::RequestClosed { id: id.into() }] })
    }

    fn set(&mut self, setting: Setting) -> Step {
        let mut step = Step::default();
        match setting {
            Setting::Mode(mode) if [ASK, ACCEPT_EDITS, BYPASS].contains(&mode.as_str()) => {
                self.mode = mode.clone();
                step.events.push(ChatEvent::Info { model: None, mode: Some(mode), effort: None });
            }
            Setting::Mode(_) => {}
            Setting::Model(model) => {
                if let Some((provider, id)) = self.model_ids.get(&model) {
                    step.writes.push(json!({ "type": "set_model", "provider": provider, "modelId": id }));
                }
            }
            Setting::Effort(level) => step.writes.push(json!({ "id": level, "type": "set_thinking_level", "level": level })),
        }
        step
    }
}

#[cfg(test)]
#[path = "chat_pi_tests.rs"]
mod tests;
