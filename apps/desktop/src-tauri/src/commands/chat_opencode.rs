//! OpenCode 2's session API. An input line is one event of the server's stream,
//! or its response to one of this adapter's requests; a write is such a request
//! (see `chat_opencode_server.rs`). `chat_fixtures/` holds recorded sessions.
use super::chat_agent::{choice, result_text, string_of, text_of, tool_detail, tool_summary, ChatAgent, Outbox, DENIED, NOT_WAITING};
use super::chat_contract::{Answer, ChatEvent, Choice, ModelChoice, Question, QuestionOption, QueuedMessage, Setting, Step, TurnOutcome};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// The type of the lines that answer this adapter's requests.
pub(super) const RESPONSE: &str = "atelier.response";
/// OpenCode's name for a model without a variant.
const DEFAULT_VARIANT: &str = "default";

enum Reply {
    Permission { can_remember: bool },
    Form(Vec<Field>),
}

struct Field {
    key: String,
    takes_list: bool,
    required: bool,
    /// The value of each label.
    values: HashMap<String, String>,
}

struct Request {
    session: String,
    reply: Reply,
    /// What the user saw, to ask again when OpenCode did not take the answer.
    event: ChatEvent,
}

#[derive(Default)]
pub struct OpenCodeChat {
    session: String,
    directory: String,
    outbox: Outbox,
    /// Sessions with a turn: this one and its subagents. The server is this
    /// chat's own, so every other session on it belongs to a subagent.
    running: HashSet<String>,
    interrupting: bool,
    /// Unread at the last stop.
    stopping: HashSet<String>,
    /// What was on its way at the last stop would still start a turn: the report
    /// of a subagent, or a slash command. Holds until the next message.
    keep_stopped: bool,
    outcome: Option<(TurnOutcome, Option<String>)>,
    pending: HashMap<String, Request>,
    /// Answered, until OpenCode confirms it.
    answered: HashMap<String, Request>,
    /// Name and input of the tool calls that run.
    calls: HashMap<String, (String, Value)>,
    modes: Vec<Choice>,
    models: Vec<ModelChoice>,
    commands: HashSet<String>,
    model: Option<String>,
}

fn message_id(id: &str) -> String {
    format!("msg_{}", id.replace('-', ""))
}

fn call_id(message: &str, call: &str) -> String {
    format!("{message}:{call}")
}

fn model_id(model: &Value) -> Option<String> {
    Some(format!("{}/{}", model["providerID"].as_str()?, model["id"].as_str()?))
}

fn model_info(model: &Value) -> ChatEvent {
    let effort = model["variant"].as_str().unwrap_or(DEFAULT_VARIANT);
    ChatEvent::Info { model: model_id(model), mode: None, effort: Some(effort.to_string()) }
}

fn error_text(error: &Value) -> String {
    [text_of(error, "message"), text_of(error, "type"), text_of(error, "_tag"), "OpenCode reported an error without a message."]
        .into_iter()
        .find(|s| !s.is_empty())
        .unwrap_or_default()
        .to_string()
}

fn tool_started(id: String, tool: &str, input: &Value, subagent: bool) -> ChatEvent {
    ChatEvent::ToolStarted { id, tool: tool.to_string(), summary: tool_summary(input), detail: tool_detail(tool, input), subagent }
}

/// The conversation so far, from the server's messages in order.
pub(super) fn history_events(messages: &[Value]) -> Vec<ChatEvent> {
    let mut events = Vec::new();
    for message in messages {
        let id = text_of(message, "id");
        match text_of(message, "type") {
            "user" => events.push(ChatEvent::UserMessage { id: id.into(), text: text_of(message, "text").into(), waiting: false }),
            "assistant" => {
                for (i, part) in message["content"].as_array().into_iter().flatten().enumerate() {
                    match text_of(part, "type") {
                        "text" => events.push(ChatEvent::Text { id: format!("{id}:{i}"), text: text_of(part, "text").into() }),
                        "tool" => {
                            let call = call_id(id, text_of(part, "id"));
                            let state = &part["state"];
                            events.push(tool_started(call.clone(), text_of(part, "name"), &state["input"], false));
                            match text_of(state, "status") {
                                "completed" => events.push(ChatEvent::ToolEnded { id: call, output: result_text(&state["content"]), failed: false }),
                                "error" => events.push(ChatEvent::ToolEnded { id: call, output: error_text(&state["error"]), failed: true }),
                                _ => {}
                            }
                        }
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    events
}

impl OpenCodeChat {
    pub fn new(session: &str, directory: &str) -> Self {
        Self { session: session.into(), directory: directory.into(), ..Self::default() }
    }

    /// `session` is the server's description of the conversation.
    pub fn begin(&mut self, session: &Value) -> Step {
        let mut step = Step::default();
        if session["model"].is_object() {
            self.on_model(&session["model"], &mut step);
        }
        step.events.push(ChatEvent::Info { model: None, mode: string_of(session, "agent"), effort: None });
        // The server loads the folder on the first of these, and says when it is done.
        step.writes.extend(["agent", "model", "command"].map(|what| self.load(what, what)));
        step
    }

    fn load(&self, purpose: &str, what: &str) -> Value {
        let query = json!({ "location[directory]": self.directory });
        json!({ "for": purpose, "method": "GET", "path": format!("/api/{what}"), "query": query, "apart": true })
    }

    /// Asks whether anything still runs or waits, for when no event may tell. The
    /// inbox comes first: a message leaves it only for a turn that runs.
    fn check_idle(&self, step: &mut Step) {
        if self.outbox.working && self.running.is_empty() && self.outbox.unread.is_empty() {
            step.writes.push(json!({ "for": "inbox", "method": "GET", "path": format!("/api/session/{}/inbox", self.session) }));
        }
    }

    fn cancel_form(session: &str, id: &str, purpose: &str, reason: &str) -> Value {
        // Without a reason, OpenCode would also stop the turn.
        let path = format!("/api/session/{session}/form/{id}");
        json!({ "for": purpose, "id": id, "method": "DELETE", "path": path, "query": { "message": reason } })
    }

    fn post(&self, purpose: &str, action: &str, body: Value) -> Value {
        json!({ "for": purpose, "method": "POST", "path": format!("/api/session/{}/{action}", self.session), "body": body })
    }

    fn on_model(&mut self, model: &Value, step: &mut Step) {
        self.model = model_id(model);
        step.events.push(model_info(model));
    }

    fn on_response(&mut self, message: &Value, step: &mut Step) {
        let request = &message["request"];
        let body = &message["body"];
        let failed = !(200..300).contains(&message["status"].as_u64().unwrap_or_default());
        let id = text_of(request, "id");
        match text_of(request, "for") {
            "message" | "slashCommand" if failed => {
                let was_unread = self.outbox.take_back(|m| m.id == id, step);
                if was_unread && self.outbox.working && self.running.is_empty() && self.outbox.unread.is_empty() {
                    self.outbox.end_turn(TurnOutcome::Failed, Some(error_text(body)), step);
                } else {
                    step.events.push(ChatEvent::Notice { text: error_text(body) });
                }
            }
            // Its message has an id of the server's own, so nothing else says that it was read.
            "slashCommand" => {
                self.outbox.mark_read(id, step);
                self.check_idle(step);
            }
            // OpenCode merges a second summary into the one that waits.
            "message" if body["data"]["id"].as_str().is_some_and(|kept| kept != message_id(id)) => {
                self.outbox.mark_read(id, step);
                self.check_idle(step);
            }
            "inbox" if body["data"].as_array().is_some_and(Vec::is_empty) => {
                step.writes.push(json!({ "for": "active", "method": "GET", "path": "/api/session/active" }));
            }
            "active" if body["data"].as_object().is_some_and(serde_json::Map::is_empty) => {
                if self.outbox.working && self.running.is_empty() && self.outbox.unread.is_empty() {
                    self.finish(step);
                }
            }
            "answer" => {
                let Some(asked) = self.answered.remove(id) else { return };
                // OpenCode no longer waits for it.
                let is_closed = message["status"] == 404 || message["status"] == 409;
                if failed && !is_closed {
                    step.events.push(ChatEvent::Notice { text: format!("OpenCode did not take the answer: {}", error_text(body)) });
                    step.events.push(asked.event.clone());
                    self.pending.insert(id.to_string(), asked);
                }
            }
            // Nothing ran yet, so no event ends the turn.
            "interrupt" if body["interrupted"] == false && self.running.is_empty() && self.outbox.working => self.finish(step),
            _ if failed => step.events.push(ChatEvent::Notice { text: error_text(body) }),
            "agent" => {
                let agents = body["data"].as_array().into_iter().flatten();
                self.modes = agents
                    .filter(|a| text_of(a, "mode") != "subagent" && a["hidden"] != true)
                    .map(|a| choice(text_of(a, "id"), text_of(a, "name"), text_of(a, "description")))
                    .collect();
                self.offer(step);
            }
            "model" => {
                let models = body["data"].as_array().into_iter().flatten();
                self.models = models
                    .filter(|m| m["enabled"] == true)
                    .filter_map(|m| {
                        let id = model_id(m)?;
                        let variants = m["variants"].as_array().into_iter().flatten().filter_map(|v| string_of(v, "id"));
                        let mut efforts: Vec<String> = variants.collect();
                        if !efforts.is_empty() {
                            efforts.insert(0, DEFAULT_VARIANT.into());
                        }
                        Some(ModelChoice { choice: choice(&id, text_of(m, "name"), text_of(m, "providerID")), resolved: id, efforts })
                    })
                    .collect();
                self.offer(step);
                if self.model.is_none() && !self.models.is_empty() {
                    step.writes.push(self.load("defaultModel", "model/default"));
                }
            }
            "defaultModel" if self.model.is_none() && body["data"].is_object() => self.on_model(&body["data"], step),
            "command" => {
                self.commands = body["data"].as_array().into_iter().flatten().filter_map(|c| string_of(c, "name")).collect();
            }
            _ => {}
        }
    }

    fn offer(&self, step: &mut Step) {
        if !self.modes.is_empty() {
            step.events.push(ChatEvent::Options { modes: self.modes.clone(), models: self.models.clone() });
        }
    }

    fn on_ended(&mut self, session: &str, outcome: TurnOutcome, message: Option<String>, step: &mut Step) {
        self.running.remove(session);
        // A stop closes a request without an event of its own.
        self.answered.retain(|_, r| r.session != session);
        let closed: Vec<String> = self.pending.iter().filter(|(_, r)| r.session == session).map(|(id, _)| id.clone()).collect();
        for id in closed {
            self.close_request(&id, step);
        }
        if session == self.session {
            self.outcome = Some((outcome, message));
        }
        if !self.running.is_empty() || !self.outbox.working {
            return;
        }
        if session == self.session || self.interrupting {
            self.finish(step);
        } else {
            // The report of a subagent starts another turn of its parent.
            self.check_idle(step);
        }
    }

    /// Nothing runs any more, unless a message sent as the turn ended starts the next one.
    fn finish(&mut self, step: &mut Step) {
        let (mut outcome, mut message) = self.outcome.take().unwrap_or((TurnOutcome::Completed, None));
        if std::mem::take(&mut self.interrupting) {
            (outcome, message) = (TurnOutcome::Interrupted, None);
        }
        let stopping = std::mem::take(&mut self.stopping);
        self.outbox.take_back(|m| stopping.contains(&m.id), step);
        if !self.outbox.unread.is_empty() {
            step.events.extend(message.map(|text| ChatEvent::Notice { text }));
            return;
        }
        self.outbox.end_turn(outcome, message, step);
        if outcome == TurnOutcome::Completed {
            self.write_next(step);
        }
    }

    fn close_request(&mut self, id: &str, step: &mut Step) {
        if self.pending.remove(id).is_some() {
            step.events.push(ChatEvent::RequestClosed { id: id.to_string() });
        }
    }

    fn ask(&mut self, id: &str, session: &str, reply: Reply, event: ChatEvent, step: &mut Step) {
        step.events.push(event.clone());
        self.pending.insert(id.to_string(), Request { session: session.to_string(), reply, event });
    }

    fn on_permission(&mut self, session: &str, data: &Value, step: &mut Step) {
        let id = text_of(data, "id");
        let action = text_of(data, "action");
        let list = |key: &str| -> Vec<&str> { data[key].as_array().into_iter().flatten().filter_map(Value::as_str).collect() };
        let resources = list("resources");
        let source = &data["source"];
        let call = self.calls.get(&call_id(text_of(source, "messageID"), text_of(source, "id")));
        // OpenCode names pieces of a command only; the user must see all of it.
        let full = call.map(|(tool, input)| tool_detail(tool, input)).unwrap_or_default();
        let is_in_full = call.is_some_and(|(tool, _)| tool == action) && resources.iter().all(|r| full.contains(r));
        let asked = format!("{action}: {}", resources.join("\n"));
        let parts = [text_of(data, "message"), if is_in_full { "" } else { &asked }, &full];
        let mut saved: Vec<&str> = list("save");
        saved.dedup();
        let remember = (!saved.is_empty()).then(|| {
            let rules = saved.iter().map(|r| if *r == "*" { format!("every use of {action}") } else { format!("{action}({r})") });
            format!("{} (this project)", rules.collect::<Vec<_>>().join(", "))
        });
        let event = ChatEvent::ApprovalRequested {
            id: id.to_string(),
            tool: action.to_string(),
            summary: call.map(|(_, input)| tool_summary(input)).unwrap_or_default(),
            detail: parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join("\n\n"),
            subagent: session != self.session,
            remember: remember.clone(),
        };
        self.ask(id, session, Reply::Permission { can_remember: remember.is_some() }, event, step);
    }

    fn on_form(&mut self, form: &Value, step: &mut Step) {
        let id = text_of(form, "id");
        let session = text_of(form, "sessionID");
        let is_own_question = text_of(&form["metadata"], "kind") == "question";
        let mut questions = Vec::new();
        let mut fields = Vec::new();
        for field in form["fields"].as_array().into_iter().flatten() {
            let multi = text_of(field, "type") == "multiselect";
            if !(multi || text_of(field, "type") == "string") || field["when"].is_array() {
                step.writes.push(Self::cancel_form(session, id, "cancel", "The user's app cannot show this form."));
                step.events.push(ChatEvent::Notice {
                    text: format!("OpenCode asked for something that a chat cannot show yet, so Atelier cancelled it: {}", text_of(form, "title")),
                });
                return;
            }
            let options: Vec<&Value> = field["options"].as_array().into_iter().flatten().collect();
            let required = is_own_question || field["required"] == true;
            let (title, description) = (text_of(field, "title"), text_of(field, "description"));
            questions.push(Question {
                question: [description, title, text_of(field, "key")].into_iter().find(|s| !s.is_empty()).unwrap_or_default().into(),
                header: title.into(),
                multi_select: multi,
                required,
                custom: options.is_empty() || field["custom"] != false,
                options: options.iter().map(|o| QuestionOption { label: text_of(o, "label").into(), description: text_of(o, "description").into() }).collect(),
            });
            let values = options.iter().map(|o| (text_of(o, "label").to_string(), text_of(o, "value").to_string())).collect();
            fields.push(Field { key: text_of(field, "key").to_string(), takes_list: multi, required, values });
        }
        // An MCP server can ask too, and the user must know that it is not OpenCode.
        let intro = [text_of(form, "title"), text_of(&form["metadata"], "message")].into_iter().filter(|s| !s.is_empty());
        let intro = (!is_own_question).then(|| intro.collect::<Vec<_>>().join("\n"));
        self.ask(id, session, Reply::Form(fields), ChatEvent::QuestionRequested { id: id.to_string(), intro, questions }, step);
    }

    fn on_event(&mut self, kind: &str, data: &Value, step: &mut Step) {
        let session = text_of(data, "sessionID");
        let own = session == self.session;
        let message = text_of(data, "assistantMessageID");
        let call = call_id(message, text_of(data, "id"));
        match kind {
            "agent.updated" => step.writes.push(self.load("agent", "agent")),
            "model.updated" => step.writes.push(self.load("model", "model")),
            "command.updated" => step.writes.push(self.load("command", "command")),
            "session.execution.started" => {
                if own && self.keep_stopped && self.outbox.unread.is_empty() {
                    step.writes.push(self.post("interrupt", "interrupt", Value::Null));
                    return;
                }
                self.running.insert(session.to_string());
                self.outbox.start_turn(step);
            }
            "session.execution.succeeded" => self.on_ended(session, TurnOutcome::Completed, None, step),
            "session.execution.interrupted" => self.on_ended(session, TurnOutcome::Interrupted, None, step),
            "session.execution.failed" => self.on_ended(session, TurnOutcome::Failed, Some(error_text(&data["error"])), step),
            "session.inbox.delivered" if own => {
                let inbox = text_of(data, "inboxID");
                if let Some(id) = self.outbox.unread.iter().find(|m| message_id(&m.id) == inbox).map(|m| m.id.clone()) {
                    self.outbox.mark_read(&id, step);
                }
            }
            "session.agent.selected" if own => {
                step.events.push(ChatEvent::Info { model: None, mode: string_of(data, "agent"), effort: None });
            }
            "session.model.selected" if own => self.on_model(&data["model"], step),
            "session.step.started" if own => {
                step.events.push(ChatEvent::Info { model: None, mode: string_of(data, "agent"), effort: None });
                self.on_model(&data["model"], step);
            }
            // A subagent reports to its parent, not to the user.
            "session.text.delta" if own => {
                step.events.push(ChatEvent::TextDelta { id: format!("{message}:{}", data["ordinal"]), text: text_of(data, "delta").into() });
            }
            "session.text.ended" if own => {
                step.events.push(ChatEvent::Text { id: format!("{message}:{}", data["ordinal"]), text: text_of(data, "text").into() });
            }
            "session.tool.input.started" => {
                self.calls.insert(call, (text_of(data, "name").to_string(), Value::Null));
            }
            "session.tool.called" => {
                let Some((tool, input)) = self.calls.get_mut(&call) else { return };
                *input = data["input"].clone();
                step.events.push(tool_started(call, tool, input, !own));
            }
            "session.tool.success" => {
                self.calls.remove(&call);
                step.events.push(ChatEvent::ToolEnded { id: call, output: result_text(&data["content"]), failed: false });
            }
            "session.tool.failed" => {
                self.calls.remove(&call);
                step.events.push(ChatEvent::ToolEnded { id: call, output: error_text(&data["error"]), failed: true });
            }
            "session.retry.scheduled" if own => {
                step.events.push(ChatEvent::Notice { text: format!("OpenCode tries again: {}", error_text(&data["error"])) });
            }
            "session.compaction.ended" if own => {
                step.events.push(ChatEvent::Notice { text: "OpenCode summarized the conversation to free up context.".into() });
            }
            "permission.asked" => self.on_permission(session, data, step),
            "permission.replied" => self.close_request(text_of(data, "requestID"), step),
            "form.created" => self.on_form(&data["form"], step),
            "form.replied" | "form.cancelled" => self.close_request(text_of(data, "id"), step),
            _ => {}
        }
    }
}

impl ChatAgent for OpenCodeChat {
    fn outbox(&mut self) -> &mut Outbox {
        &mut self.outbox
    }

    fn encode(&mut self, message: &QueuedMessage) -> Value {
        let QueuedMessage { id, text } = message;
        self.keep_stopped = false;
        let (name, rest) = text.strip_prefix('/').map(|t| t.split_once(char::is_whitespace).unwrap_or((t, ""))).unwrap_or_default();
        let mut write = if name == "compact" {
            self.post("message", "compact", json!({ "id": message_id(id) }))
        } else if self.commands.contains(name) {
            let mut write = self.post("slashCommand", "command", json!({ "name": name, "text": rest.trim() }));
            write["apart"] = json!(true);
            write
        } else {
            self.post("message", "prompt", json!({ "id": message_id(id), "text": text, "delivery": "steer" }))
        };
        write["id"] = json!(id);
        write
    }

    fn on_line(&mut self, line: &str) -> Step {
        let mut step = Step::default();
        let Ok(message) = serde_json::from_str::<Value>(line) else { return step };
        match text_of(&message, "type") {
            RESPONSE => self.on_response(&message, &mut step),
            kind => self.on_event(kind, &message["data"], &mut step),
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
        // OpenCode keeps an unread message through a stop, and reads it in the next turn.
        for message in &self.outbox.unread {
            let path = format!("/api/session/{}/inbox/{}", self.session, message_id(&message.id));
            step.writes.push(json!({ "for": "cancel", "method": "DELETE", "path": path }));
        }
        step.writes.push(self.post("interrupt", "interrupt", Value::Null));
        for subagent in self.running.iter().filter(|s| **s != self.session) {
            self.keep_stopped = true;
            step.writes.push(json!({ "for": "interruptSubagent", "method": "POST", "path": format!("/api/session/{subagent}/interrupt") }));
        }
        step
    }

    fn answer(&mut self, id: &str, answer: Answer) -> Result<Step, String> {
        let request = self.pending.get(id).ok_or(NOT_WAITING)?;
        let post = |action: &str, body: Value| {
            let path = format!("/api/session/{}/{action}/{id}/reply", request.session);
            json!({ "for": "answer", "id": id, "method": "POST", "path": path, "body": body })
        };
        let write = match (&request.reply, answer) {
            // Without a message, a refusal would also stop the turn.
            (Reply::Permission { .. }, Answer::Deny) => post("permission", json!({ "decision": "reject", "message": DENIED })),
            (Reply::Permission { can_remember: false }, Answer::Allow { remember: true }) => return Err("This request cannot be remembered.".into()),
            (Reply::Permission { .. }, Answer::Allow { remember }) => {
                post("permission", json!({ "decision": if remember { "always" } else { "once" } }))
            }
            (Reply::Form(_), Answer::Deny) => Self::cancel_form(&request.session, id, "answer", "The user skipped this question."),
            (Reply::Form(fields), Answer::Answers { answers }) if fields.len() == answers.len() => {
                let given = fields.iter().zip(answers).filter(|(field, picked)| field.required || !picked.is_empty());
                let values = given.map(|(field, picked)| {
                    let picked: Vec<String> = picked.into_iter().map(|p| field.values.get(&p).cloned().unwrap_or(p)).collect();
                    (field.key.clone(), if field.takes_list { json!(picked) } else { json!(picked.join(", ")) })
                });
                post("form", json!({ "answer": values.collect::<serde_json::Map<_, _>>() }))
            }
            _ => return Err("The answers do not match the questions.".into()),
        };
        let mut step = Step { writes: vec![write], events: vec![] };
        if let Some(request) = self.pending.remove(id) {
            self.answered.insert(id.to_string(), request);
        }
        step.events.push(ChatEvent::RequestClosed { id: id.to_string() });
        Ok(step)
    }

    // The conversation keeps these on the server, so a restart needs none of them.
    fn set(&mut self, setting: Setting) -> Step {
        let (action, body) = match setting {
            Setting::Mode(agent) => ("agent", json!({ "agent": agent })),
            Setting::Model(_) | Setting::Effort(_) => {
                let (model, effort) = match setting {
                    Setting::Effort(effort) => (self.model.clone().unwrap_or_default(), Some(effort)),
                    Setting::Model(model) | Setting::Mode(model) => (model, None),
                };
                let (provider, id) = model.split_once('/').unwrap_or_default();
                let mut model = json!({ "providerID": provider, "id": id });
                if let Some(effort) = effort.filter(|e| e != DEFAULT_VARIANT) {
                    model["variant"] = json!(effort);
                }
                ("model", json!({ "model": model }))
            }
        };
        Step { writes: vec![self.post("set", action, body)], events: vec![] }
    }
}

#[cfg(test)]
#[path = "chat_opencode_tests.rs"]
mod tests;
