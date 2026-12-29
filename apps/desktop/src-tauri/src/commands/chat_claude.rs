//! Claude Code's stream-json protocol, as spoken by one live `claude -p`
//! process. The message shapes come from the Agent SDK's types and from the
//! recorded session in `chat_fixtures/`, not from the CLI's documentation.
use super::chat_contract::{Answer, ChatEvent, Choice, Delivery, ModelChoice, Question, QueuedMessage, Setting, Step, TurnOutcome};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

const MAX_TOOL_OUTPUT: usize = 20_000;
const NOT_WAITING: &str = "This request is no longer waiting for an answer.";

/// The modes of `set_permission_mode` that a person would pick. The names are
/// the terminal UI's.
const MODES: [(&str, &str, &str); 5] = [
    ("default", "Ask first", "Asks before it edits files or runs commands"),
    ("acceptEdits", "Accept edits", "Edits files without asking, and asks for the rest"),
    ("plan", "Plan", "Reads and plans, and changes nothing until you approve the plan"),
    ("auto", "Auto", "A model decides what is safe, and asks you when it cannot tell"),
    (BYPASS, "Bypass permissions", "Never asks: runs every command and edit at once"),
];
const BYPASS: &str = "bypassPermissions";

/// What one of our own requests was for, until Claude responds to it.
enum Control {
    Initialize,
    Set(Setting),
    Settings,
    Interrupt,
}

#[derive(Default)]
pub struct ClaudeChat {
    working: bool,
    interrupting: bool,
    /// The agent has started on the turn, so a result ends it.
    turn_runs: bool,
    /// Written to the agent, which has not started on them yet.
    unread: Vec<QueuedMessage>,
    /// Unread at the last stop, which must stop them too.
    stopping: HashSet<String>,
    queue: Vec<QueuedMessage>,
    /// Requests that wait for the user, by request id.
    pending: HashMap<String, Value>,
    streaming_message: String,
    open_text: Option<String>,
    /// The session id before a reset, until a message carries the new one.
    reset_from: Option<String>,
    controls: HashMap<String, Control>,
    sent_controls: u32,
}

fn text_of<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

fn field_text(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        other => serde_json::to_string_pretty(other).unwrap_or_default(),
    }
}

/// Every field of a tool call, the main one first and bare. The description is
/// left out because it is the summary shown beside it.
fn tool_detail(tool: &str, input: &Value) -> String {
    let main = match tool {
        "Bash" => "command",
        "ExitPlanMode" => "plan",
        _ => "",
    };
    let Some(fields) = input.as_object() else { return field_text(input) };
    let mut parts: Vec<String> = fields.get(main).map(field_text).into_iter().collect();
    for (key, value) in fields.iter().filter(|(key, _)| *key != main && *key != "description") {
        let text = field_text(value);
        parts.push(if text.contains('\n') { format!("{key}:\n{text}") } else { format!("{key}: {text}") });
    }
    parts.join("\n")
}

fn tool_summary(input: &Value) -> String {
    ["description", "file_path", "pattern", "query", "url", "skill", "path"]
        .iter()
        .map(|key| text_of(input, key))
        .find(|s| !s.is_empty())
        .unwrap_or_default()
        .to_string()
}

/// What "Always allow" adds. Claude can propose a rule for the command together
/// with a mode that accepts every later edit: the mode is left out then.
fn lasting_permissions(request: &Value) -> Value {
    let is_mode = |s: &Value| text_of(s, "type") == "setMode";
    let mut suggestions = request["permission_suggestions"].as_array().cloned().unwrap_or_default();
    if !suggestions.iter().all(is_mode) {
        suggestions.retain(|s| !is_mode(s));
    }
    Value::Array(suggestions)
}

/// `None` when a suggestion is of a kind this build cannot put into words.
fn describe_suggestions(suggestions: &Value) -> Option<String> {
    let described: Option<Vec<String>> = suggestions
        .as_array()?
        .iter()
        .map(|s| {
            let what = match text_of(s, "type") {
                "addRules" if text_of(s, "behavior") == "allow" => s["rules"]
                    .as_array()?
                    .iter()
                    .map(|r| match r["ruleContent"].as_str() {
                        Some(content) => format!("{}({content})", text_of(r, "toolName")),
                        None => format!("every use of {}", text_of(r, "toolName")),
                    })
                    .collect::<Vec<_>>()
                    .join(", "),
                "setMode" if text_of(s, "mode") != BYPASS => format!("{} mode", text_of(s, "mode")),
                "addDirectories" => {
                    let dirs: Vec<&str> = s["directories"].as_array()?.iter().filter_map(Value::as_str).collect();
                    format!("access to {}", dirs.join(", "))
                }
                _ => return None,
            };
            let scope = match text_of(s, "destination") {
                "session" => "this session",
                "localSettings" => "this project, for you",
                "projectSettings" => "this project, for everyone",
                "userSettings" => "all your projects",
                _ => return None,
            };
            Some(format!("{what} ({scope})"))
        })
        .collect();
    described.filter(|d| !d.is_empty()).map(|d| d.join("; "))
}

fn result_text(content: &Value) -> String {
    let text = match content {
        Value::Array(blocks) => blocks
            .iter()
            .map(|b| match text_of(b, "type") {
                "text" => text_of(b, "text").to_string(),
                other => format!("[{other}]"),
            })
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Null => String::new(),
        other => field_text(other),
    };
    match text.char_indices().nth(MAX_TOOL_OUTPUT) {
        Some((end, _)) => format!("{}\n[output shortened by Atelier]", &text[..end]),
        None => text,
    }
}

fn is_subagent(message: &Value) -> bool {
    message["parent_tool_use_id"].is_string()
}

fn blocks_of(message: &Value) -> &[Value] {
    message["message"]["content"].as_array().map(Vec::as_slice).unwrap_or_default()
}

fn assistant_events(message: &Value, mut open_text: Option<String>) -> Vec<ChatEvent> {
    let subagent = is_subagent(message);
    blocks_of(message)
        .iter()
        .enumerate()
        .filter_map(|(i, block)| match text_of(block, "type") {
            // A subagent reports to its parent, not to the user.
            "text" if !subagent => Some(ChatEvent::Text {
                id: open_text.take().unwrap_or_else(|| format!("{}:{i}", text_of(message, "uuid"))),
                text: text_of(block, "text").to_string(),
            }),
            "tool_use" => {
                let tool = text_of(block, "name");
                Some(ChatEvent::ToolStarted {
                    id: text_of(block, "id").to_string(),
                    tool: tool.to_string(),
                    summary: tool_summary(&block["input"]),
                    detail: tool_detail(tool, &block["input"]),
                    subagent,
                })
            }
            _ => None,
        })
        .collect()
}

fn tool_results(message: &Value) -> impl Iterator<Item = ChatEvent> + '_ {
    blocks_of(message).iter().filter(|b| text_of(b, "type") == "tool_result").map(|b| ChatEvent::ToolEnded {
        id: text_of(b, "tool_use_id").to_string(),
        output: result_text(&b["content"]),
        failed: b["is_error"].as_bool().unwrap_or(false),
    })
}

/// The conversation so far, from the transcript Claude Code keeps on disk:
/// `--resume` does not print it.
pub fn history_events(transcript: &str) -> Vec<ChatEvent> {
    let mut events = Vec::new();
    for line in transcript.lines() {
        let Ok(message) = serde_json::from_str::<Value>(line) else { continue };
        if message["isSidechain"] == true || message["isMeta"] == true {
            continue;
        }
        match text_of(&message, "type") {
            "assistant" => events.extend(assistant_events(&message, None)),
            "user" => {
                events.extend(tool_results(&message));
                let content = &message["message"]["content"];
                let typed = content.as_str().map(str::to_string).unwrap_or_else(|| {
                    blocks_of(&message).iter().map(|b| text_of(b, "text")).collect::<Vec<_>>().join("\n")
                });
                let typed = typed.trim();
                // Claude Code wraps slash commands and its own notes in tags.
                let internal = ["<command-", "<local-command-", "<task-notification", "[Request interrupted"];
                if !typed.is_empty() && !internal.iter().any(|tag| typed.starts_with(tag)) {
                    events.push(ChatEvent::UserMessage {
                        id: text_of(&message, "uuid").to_string(),
                        text: typed.to_string(),
                        waiting: false,
                    });
                }
            }
            _ => {}
        }
    }
    events
}

fn choice(value: &str, name: &str, description: &str) -> Choice {
    Choice { value: value.into(), name: name.into(), description: description.into() }
}

fn options_of(initialized: &Value) -> ChatEvent {
    let models = initialized["models"].as_array().map(Vec::as_slice).unwrap_or_default();
    ChatEvent::Options {
        modes: MODES.map(|(value, name, description)| choice(value, name, description)).into(),
        models: models
            .iter()
            .map(|m| ModelChoice {
                choice: choice(text_of(m, "value"), text_of(m, "displayName"), text_of(m, "description")),
                resolved: text_of(m, "resolvedModel").to_string(),
                efforts: m["supportedEffortLevels"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect(),
            })
            .collect(),
    }
}

fn string_of(value: &Value, key: &str) -> Option<String> {
    value[key].as_str().map(str::to_string)
}

impl ClaudeChat {
    fn control(&mut self, kind: Control, request: Value, step: &mut Step) {
        self.sent_controls += 1;
        let id = format!("atelier-control-{}", self.sent_controls);
        step.writes.push(json!({ "type": "control_request", "request_id": id, "request": request }));
        self.controls.insert(id, kind);
    }

    /// Asks what can be chosen, which Claude answers before the first message.
    pub fn begin(&mut self, effort: Option<String>) -> Step {
        let mut step = Step::default();
        self.control(Control::Initialize, json!({ "subtype": "initialize" }), &mut step);
        match effort {
            Some(effort) => step.writes.extend(self.set(Setting::Effort(effort)).writes),
            None => self.ask_settings(&mut step),
        }
        step
    }

    fn ask_settings(&mut self, step: &mut Step) {
        self.control(Control::Settings, json!({ "subtype": "get_settings" }), step);
    }

    pub fn set(&mut self, setting: Setting) -> Step {
        let mut step = Step::default();
        let request = match &setting {
            Setting::Mode(mode) => json!({ "subtype": "set_permission_mode", "mode": mode }),
            Setting::Model(model) => json!({ "subtype": "set_model", "model": model }),
            Setting::Effort(effort) => json!({ "subtype": "apply_flag_settings", "settings": { "effortLevel": effort } }),
        };
        self.control(Control::Set(setting), request, &mut step);
        step
    }

    fn on_control_response(&mut self, message: &Value, step: &mut Step) {
        let response = &message["response"];
        // Claude also repeats our answers to its own requests.
        let Some(kind) = self.controls.remove(text_of(response, "request_id")) else { return };
        if text_of(response, "subtype") == "error" {
            // An older Claude without these two still chats.
            if !matches!(kind, Control::Initialize | Control::Settings) {
                step.events.push(ChatEvent::Notice { text: text_of(response, "error").to_string() });
            }
            return;
        }
        let body = &response["response"];
        match kind {
            Control::Initialize => {
                step.events.push(options_of(body));
                step.events.push(ChatEvent::Info { model: None, mode: string_of(body, "current_permission_mode"), effort: None });
            }
            Control::Set(Setting::Mode(_)) => {
                step.events.push(ChatEvent::Info { model: None, mode: string_of(body, "mode"), effort: None });
            }
            // The model limits the effort, so the effort in use can change with it.
            Control::Set(setting) => {
                step.events.push(ChatEvent::SettingChanged { setting });
                self.ask_settings(step);
            }
            Control::Interrupt => self.on_interrupted(&body["cancelled"], step),
            Control::Settings => {
                let applied = &body["applied"];
                step.events.push(ChatEvent::Info { model: string_of(applied, "model"), mode: None, effort: string_of(applied, "effort") });
            }
        }
    }

    /// Puts back what the stop kept from Claude. Without a running turn, no
    /// result follows. An older Claude cancels nothing: `mark_read` stops it then.
    fn on_interrupted(&mut self, cancelled: &Value, step: &mut Step) {
        let is_cancelled = |m: &QueuedMessage| cancelled.as_array().is_some_and(|ids| ids.iter().any(|id| *id == *m.id));
        let (returned, unread): (Vec<_>, Vec<_>) = std::mem::take(&mut self.unread).into_iter().partition(is_cancelled);
        self.unread = unread;
        if returned.is_empty() {
            return;
        }
        for message in &returned {
            self.stopping.remove(&message.id);
            step.events.push(ChatEvent::UserMessageReturned { id: message.id.clone() });
        }
        self.queue.splice(0..0, returned);
        step.events.push(self.queue_event());
        if self.working && !self.turn_runs && self.unread.is_empty() {
            self.working = false;
            self.interrupting = false;
            step.events.push(ChatEvent::TurnEnded { outcome: TurnOutcome::Interrupted, message: None });
        }
    }

    fn mark_read(&mut self, id: &str, step: &mut Step) {
        let Some(index) = self.unread.iter().position(|m| m.id == id) else { return };
        self.unread.remove(index);
        self.turn_runs = true;
        step.events.push(ChatEvent::UserMessageRead { id: id.to_string() });
        if self.stopping.remove(id) {
            // Only this message: what was sent after the stop must still run.
            self.interrupting = true;
            self.control(Control::Interrupt, json!({ "subtype": "interrupt" }), step);
        }
    }

    fn write_message(&mut self, message: QueuedMessage, step: &mut Step) {
        let QueuedMessage { id, text } = message.clone();
        step.writes.push(json!({
            "type": "user",
            "message": { "role": "user", "content": text },
            "parent_tool_use_id": null,
            "uuid": id,
        }));
        self.unread.push(message);
        step.events.push(ChatEvent::UserMessage { id, text, waiting: self.working });
        self.start_turn(step);
    }

    fn start_turn(&mut self, step: &mut Step) {
        if !self.working {
            self.working = true;
            step.events.push(ChatEvent::TurnStarted);
        }
    }

    fn queue_event(&self) -> ChatEvent {
        ChatEvent::Queue { items: self.queue.clone() }
    }

    pub fn send(&mut self, message: QueuedMessage, delivery: Delivery) -> Step {
        let mut step = Step::default();
        if self.working && delivery == Delivery::AfterTurn {
            self.queue.push(message);
            step.events.push(self.queue_event());
        } else {
            self.write_message(message, &mut step);
        }
        step
    }

    fn take_queued(&mut self, id: &str) -> Option<QueuedMessage> {
        let index = self.queue.iter().position(|m| m.id == id)?;
        Some(self.queue.remove(index))
    }

    pub fn send_queued(&mut self, id: &str) -> Step {
        let mut step = Step::default();
        if let Some(message) = self.take_queued(id) {
            step.events.push(self.queue_event());
            self.write_message(message, &mut step);
        }
        step
    }

    pub fn remove_queued(&mut self, id: &str) -> Step {
        let mut step = Step::default();
        if self.take_queued(id).is_some() {
            step.events.push(self.queue_event());
        }
        step
    }

    pub fn interrupt(&mut self) -> Step {
        let mut step = Step::default();
        if self.working {
            self.interrupting = true;
            self.stopping = self.unread.iter().map(|m| m.id.clone()).collect();
            self.control(Control::Interrupt, json!({ "subtype": "interrupt", "cancel_queued": true }), &mut step);
        }
        step
    }

    /// Refused once the request is closed: the answer was for what the user saw then.
    pub fn answer(&mut self, id: &str, answer: Answer) -> Result<Step, String> {
        let request = self.pending.get(id).ok_or(NOT_WAITING)?;
        let input = &request["input"];
        let is_question = text_of(request, "tool_name") == "AskUserQuestion";
        let response = match answer {
            Answer::Deny => json!({ "behavior": "deny", "message": "The user denied this request." }),
            Answer::Allow { .. } if is_question => return Err("This request needs an answer to each question.".into()),
            Answer::Allow { remember } => {
                let mut response = json!({ "behavior": "allow", "updatedInput": input });
                if remember {
                    describe_suggestions(&lasting_permissions(&request))
                        .ok_or("This request cannot be remembered.")?;
                    response["updatedPermissions"] = lasting_permissions(&request);
                }
                response
            }
            Answer::Answers { answers } => {
                let questions = input["questions"].as_array().filter(|q| is_question && q.len() == answers.len());
                let questions = questions.ok_or("The answers do not match the questions.")?;
                let by_question: Map<String, Value> = questions
                    .iter()
                    .zip(answers)
                    .map(|(q, a)| (text_of(q, "question").to_string(), Value::String(a)))
                    .collect();
                let mut updated = input.clone();
                updated["answers"] = Value::Object(by_question);
                json!({ "behavior": "allow", "updatedInput": updated })
            }
        };
        self.pending.remove(id);
        Ok(Step {
            writes: vec![json!({
                "type": "control_response",
                "response": { "subtype": "success", "request_id": id, "response": response },
            })],
            events: vec![ChatEvent::RequestClosed { id: id.to_string() }],
        })
    }

    pub fn on_line(&mut self, line: &str) -> Step {
        let mut step = Step::default();
        // A shell shim can print a banner before the first message.
        let Ok(message) = serde_json::from_str::<Value>(line) else { return step };
        let session = text_of(&message, "session_id");
        if !session.is_empty() && self.reset_from.as_deref().is_some_and(|old| old != session) {
            self.reset_from = None;
            step.events.push(ChatEvent::ConversationStarted { id: session.to_string() });
        }
        match text_of(&message, "type") {
            // It announces an id too, but not the one that `--resume` accepts.
            "conversation_reset" => {
                self.reset_from = Some(session.to_string());
                self.open_text = None;
                step.events.push(ChatEvent::ConversationReset);
            }
            "system" => self.on_system(&message, &mut step),
            "command_lifecycle" => self.on_lifecycle(&message, &mut step),
            "stream_event" => self.on_stream(&message, &mut step),
            "assistant" => {
                self.start_turn(&mut step);
                self.turn_runs = true;
                let open_text = if is_subagent(&message) { None } else { self.open_text.clone() };
                step.events.extend(assistant_events(&message, open_text));
            }
            "user" => {
                // An older Claude sends no `command_lifecycle`, only this copy.
                if message["isReplay"] == true {
                    self.mark_read(text_of(&message, "uuid"), &mut step);
                }
                step.events.extend(tool_results(&message));
            }
            "result" => self.on_result(&message, &mut step),
            "control_request" => self.on_request(&message, &mut step),
            "control_cancel_request" => {
                let id = text_of(&message, "request_id");
                if self.pending.remove(id).is_some() {
                    step.events.push(ChatEvent::RequestClosed { id: id.to_string() });
                }
            }
            "control_response" => self.on_control_response(&message, &mut step),
            "rate_limit_event" | "keep_alive" | "tool_progress" => {}
            _ => step.events.push(ChatEvent::Notice { text: line.to_string() }),
        }
        step
    }

    fn on_system(&mut self, message: &Value, step: &mut Step) {
        match text_of(message, "subtype") {
            // Repeated at the start of each turn, also of one that the agent starts itself.
            "init" => {
                self.start_turn(step);
                step.events.push(ChatEvent::Info {
                    model: string_of(message, "model"),
                    mode: string_of(message, "permissionMode"),
                    effort: None,
                });
            }
            // Claude changes the mode by itself too, as after an approved plan.
            "status" if message["permissionMode"].is_string() => {
                step.events.push(ChatEvent::Info { model: None, mode: string_of(message, "permissionMode"), effort: None });
            }
            "local_command_output" => step.events.push(ChatEvent::Text {
                id: text_of(message, "uuid").to_string(),
                text: text_of(message, "content").to_string(),
            }),
            "compact_boundary" => {
                step.events.push(ChatEvent::Notice { text: "Claude summarized the conversation to free up context.".into() });
            }
            _ => {}
        }
    }

    fn on_lifecycle(&mut self, message: &Value, step: &mut Step) {
        // The answer to the stop lists what it cancelled.
        let cancelled_by_stop = text_of(message, "state") == "cancelled" && !self.stopping.is_empty();
        if text_of(message, "state") != "queued" && !cancelled_by_stop {
            self.mark_read(text_of(message, "command_uuid"), step);
        }
    }

    fn on_stream(&mut self, message: &Value, step: &mut Step) {
        if is_subagent(message) {
            return;
        }
        let event = &message["event"];
        match text_of(event, "type") {
            "message_start" => self.streaming_message = text_of(&event["message"], "id").to_string(),
            "content_block_start" => {
                self.open_text = (text_of(&event["content_block"], "type") == "text")
                    .then(|| format!("{}:{}", self.streaming_message, event["index"]));
            }
            "content_block_delta" => {
                if let (Some(id), Some(text)) = (&self.open_text, event["delta"]["text"].as_str()) {
                    step.events.push(ChatEvent::TextDelta { id: id.clone(), text: text.to_string() });
                }
            }
            "content_block_stop" => self.open_text = None,
            _ => {}
        }
    }

    fn on_result(&mut self, message: &Value, step: &mut Step) {
        self.open_text = None;
        let outcome = if self.interrupting {
            TurnOutcome::Interrupted
        } else if message["is_error"] == true {
            TurnOutcome::Failed
        } else {
            TurnOutcome::Completed
        };
        self.interrupting = false;
        self.turn_runs = false;
        let failure = (outcome == TurnOutcome::Failed).then(|| {
            let errors = message["errors"].as_array().into_iter().flatten().filter_map(Value::as_str);
            let text = message["result"].as_str().into_iter().chain(errors).collect::<Vec<_>>().join("\n");
            if text.is_empty() { text_of(message, "subtype").to_string() } else { text }
        });
        if !self.unread.is_empty() {
            // A message sent as the turn ended starts the next one.
            step.events.extend(failure.map(|text| ChatEvent::Notice { text }));
            return;
        }
        self.working = false;
        step.events.push(ChatEvent::TurnEnded { outcome, message: failure });
        // After a stop or a failure the queue waits for the user.
        if outcome == TurnOutcome::Completed && !self.queue.is_empty() {
            let next = self.queue.remove(0);
            step.events.push(self.queue_event());
            self.write_message(next, step);
        }
    }

    fn on_request(&mut self, message: &Value, step: &mut Step) {
        let id = text_of(message, "request_id").to_string();
        let request = &message["request"];
        let subtype = text_of(request, "subtype");
        let refuse = |error: String| {
            json!({
                "type": "control_response",
                "response": { "subtype": "error", "request_id": id, "error": error },
            })
        };
        if subtype != "can_use_tool" {
            step.writes.push(refuse(format!("Atelier does not support {subtype}")));
            step.events.push(ChatEvent::Notice { text: format!("Atelier refused a request it does not know: {subtype}") });
            return;
        }
        let tool = text_of(request, "tool_name");
        let input = &request["input"];
        let event = if tool == "AskUserQuestion" {
            match serde_json::from_value::<Vec<Question>>(input["questions"].clone()) {
                Ok(questions) => ChatEvent::QuestionRequested { id: id.clone(), questions },
                Err(_) => {
                    step.writes.push(refuse("Atelier could not read the questions".into()));
                    step.events.push(ChatEvent::Notice { text: "Claude asked a question that Atelier could not read.".into() });
                    return;
                }
            }
        } else {
            ChatEvent::ApprovalRequested {
                id: id.clone(),
                tool: tool.to_string(),
                summary: tool_summary(input),
                detail: tool_detail(tool, input),
                subagent: request["agent_id"].is_string(),
                remember: describe_suggestions(&lasting_permissions(request)),
            }
        };
        self.pending.insert(id.clone(), request.clone());
        step.events.push(event);
    }
}

#[cfg(test)]
#[path = "chat_claude_tests.rs"]
mod tests;
