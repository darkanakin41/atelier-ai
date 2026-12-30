//! What every agent's chat adapter does the same way: it turns the user's
//! messages into turns and a queue, and tool calls into text.
use super::chat_contract::{Answer, ChatEvent, Choice, Delivery, QueuedMessage, Setting, Step, TurnOutcome};
use serde_json::Value;

pub(super) const MAX_TOOL_OUTPUT: usize = 20_000;
pub(super) const NOT_WAITING: &str = "This request is no longer waiting for an answer.";
pub(super) const DENIED: &str = "The user denied this request.";

/// The user's messages on their way to the agent.
#[derive(Default)]
pub struct Outbox {
    pub working: bool,
    /// Written to the agent, which has not started on them yet.
    pub unread: Vec<QueuedMessage>,
    /// Kept here until the turn ends.
    pub queue: Vec<QueuedMessage>,
}

impl Outbox {
    pub fn start_turn(&mut self, step: &mut Step) {
        if !self.working {
            self.working = true;
            step.events.push(ChatEvent::TurnStarted);
        }
    }

    pub fn end_turn(&mut self, outcome: TurnOutcome, message: Option<String>, step: &mut Step) {
        self.working = false;
        step.events.push(ChatEvent::TurnEnded { outcome, message });
    }

    /// False when the message was not unread.
    pub fn mark_read(&mut self, id: &str, step: &mut Step) -> bool {
        let Some(index) = self.unread.iter().position(|m| m.id == id) else { return false };
        self.unread.remove(index);
        step.events.push(ChatEvent::UserMessageRead { id: id.to_string() });
        true
    }

    /// Puts unread messages back at the start of the queue. False when there are none.
    pub fn take_back(&mut self, is_returned: impl Fn(&QueuedMessage) -> bool, step: &mut Step) -> bool {
        let (returned, unread): (Vec<_>, Vec<_>) = std::mem::take(&mut self.unread).into_iter().partition(is_returned);
        self.unread = unread;
        if returned.is_empty() {
            return false;
        }
        step.events.extend(returned.iter().map(|m| ChatEvent::UserMessageReturned { id: m.id.clone() }));
        self.queue.splice(0..0, returned);
        step.events.push(self.queue_event());
        true
    }

    fn queue_event(&self) -> ChatEvent {
        ChatEvent::Queue { items: self.queue.clone() }
    }

    fn take_queued(&mut self, id: &str, step: &mut Step) -> Option<QueuedMessage> {
        let index = self.queue.iter().position(|m| m.id == id)?;
        let message = self.queue.remove(index);
        step.events.push(self.queue_event());
        Some(message)
    }
}

/// One live agent's protocol, with no input or output of its own.
pub trait ChatAgent: Send {
    fn outbox(&mut self) -> &mut Outbox;
    /// The agent's own form of a message from the user.
    fn encode(&mut self, message: &QueuedMessage) -> Value;
    fn on_line(&mut self, line: &str) -> Step;
    fn interrupt(&mut self) -> Step;
    fn answer(&mut self, id: &str, answer: Answer) -> Result<Step, String>;
    fn set(&mut self, setting: Setting) -> Step;
    /// Whether this message must wait for the running turn to end.
    fn holds(&self, _message: &QueuedMessage) -> bool {
        false
    }

    fn write_message(&mut self, message: QueuedMessage, step: &mut Step) {
        let write = self.encode(&message);
        step.writes.push(write);
        let outbox = self.outbox();
        let QueuedMessage { id, text } = message.clone();
        outbox.unread.push(message);
        step.events.push(ChatEvent::UserMessage { id, text, waiting: outbox.working });
        outbox.start_turn(step);
    }

    /// After a turn that completed. After a stop or a failure the queue waits for the user.
    fn write_next(&mut self, step: &mut Step) {
        let next = self.outbox().queue.first().map(|m| m.id.clone());
        if let Some(message) = next.and_then(|id| self.outbox().take_queued(&id, step)) {
            self.write_message(message, step);
        }
    }

    fn send(&mut self, message: QueuedMessage, delivery: Delivery) -> Step {
        let mut step = Step::default();
        let must_wait = self.holds(&message) || delivery == Delivery::AfterTurn;
        let outbox = self.outbox();
        if outbox.working && must_wait {
            outbox.queue.push(message);
            step.events.push(outbox.queue_event());
        } else {
            self.write_message(message, &mut step);
        }
        step
    }

    fn send_queued(&mut self, id: &str) -> Step {
        let mut step = Step::default();
        let queued = self.outbox().queue.iter().find(|m| m.id == id).cloned();
        if queued.is_some_and(|m| self.holds(&m)) {
            step.events.push(ChatEvent::Notice { text: "This command runs once the turn has ended.".into() });
            return step;
        }
        if let Some(message) = self.outbox().take_queued(id, &mut step) {
            self.write_message(message, &mut step);
        }
        step
    }

    fn remove_queued(&mut self, id: &str) -> Step {
        let mut step = Step::default();
        self.outbox().take_queued(id, &mut step);
        step
    }
}

pub(super) fn choice(value: &str, name: &str, description: &str) -> Choice {
    Choice { value: value.into(), name: name.into(), description: description.into() }
}

pub(super) fn text_of<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

pub(super) fn string_of(value: &Value, key: &str) -> Option<String> {
    value[key].as_str().map(str::to_string)
}

fn field_text(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        other => serde_json::to_string_pretty(other).unwrap_or_default(),
    }
}

/// Every field of a tool call, the main one first and bare. The description is
/// left out because it is the summary shown beside it.
pub(super) fn tool_detail(tool: &str, input: &Value) -> String {
    let main = match tool {
        "Bash" | "bash" | "shell" => "command",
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

pub(super) fn tool_summary(input: &Value) -> String {
    ["description", "file_path", "pattern", "query", "url", "skill", "path"]
        .iter()
        .map(|key| text_of(input, key))
        .find(|s| !s.is_empty())
        .unwrap_or_default()
        .to_string()
}

pub(super) fn result_text(content: &Value) -> String {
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
