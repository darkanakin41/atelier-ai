//! What Atelier and any agent's chat adapter say to each other. The frontend
//! mirror is `lib/chat.ts`; an adapter (`chat_claude.rs`, `chat_opencode.rs`, `chat_pi.rs`) translates it to and
//! from its agent's own protocol.
use serde::{Deserialize, Serialize};

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct QueuedMessage {
    pub id: String,
    pub text: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct QuestionOption {
    pub label: String,
    #[serde(default)]
    pub description: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    pub question: String,
    #[serde(default)]
    pub header: String,
    #[serde(default)]
    pub multi_select: bool,
    pub options: Vec<QuestionOption>,
    /// Else the user can leave it open.
    #[serde(default = "yes")]
    pub required: bool,
    /// The user can answer in their own words.
    #[serde(default = "yes")]
    pub custom: bool,
}

fn yes() -> bool {
    true
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Choice {
    pub value: String,
    pub name: String,
    pub description: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ModelChoice {
    #[serde(flatten)]
    pub choice: Choice,
    /// The model that `value` stands for, as `Info` names it.
    pub resolved: String,
    /// Empty for a model with no effort setting.
    pub efforts: Vec<String>,
}

/// A change to the running agent, also in the middle of a turn.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", content = "value", rename_all = "camelCase")]
pub enum Setting {
    Mode(String),
    Model(String),
    Effort(String),
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum TurnOutcome {
    Completed,
    Interrupted,
    Failed,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ChatEvent {
    /// What the agent runs with now; `None` leaves the last known value.
    Info { model: Option<String>, mode: Option<String>, effort: Option<String> },
    /// What the user can change it to.
    Options { modes: Vec<Choice>, models: Vec<ModelChoice> },
    /// The agent took this setting, so it can be kept for the next start.
    SettingChanged { setting: Setting },
    /// The agent forgot the conversation, as after `/clear`.
    ConversationReset,
    /// The id under which the agent keeps the conversation that follows a reset.
    ConversationStarted { id: String },
    /// `waiting`: the agent has not read it yet (sent while it works).
    UserMessage { id: String, text: String, waiting: bool },
    UserMessageRead { id: String },
    /// A stop came before the agent read it: it is back in the queue.
    UserMessageReturned { id: String },
    /// The whole queue, on every change.
    Queue { items: Vec<QueuedMessage> },
    TurnStarted,
    TurnEnded { outcome: TurnOutcome, message: Option<String> },
    TextDelta { id: String, text: String },
    /// Replaces what the deltas of the same id built.
    Text { id: String, text: String },
    ToolStarted { id: String, tool: String, summary: String, detail: String, subagent: bool },
    ToolEnded { id: String, output: String, failed: bool },
    /// `detail` is everything the agent asked to run. It is never shortened:
    /// the user approves what they read here.
    ApprovalRequested {
        id: String,
        tool: String,
        summary: String,
        detail: String,
        subagent: bool,
        /// What "always allow" would add; `None` when that cannot be offered.
        remember: Option<String>,
    },
    QuestionRequested {
        id: String,
        /// Who asks and why, when that is not the agent itself.
        intro: Option<String>,
        questions: Vec<Question>,
    },
    RequestClosed { id: String },
    Notice { text: String },
    Exited { code: Option<i32>, message: Option<String> },
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Delivery {
    /// Reaches a running turn as soon as the agent can read it.
    Now,
    /// Waits for the running turn to end.
    AfterTurn,
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Answer {
    Allow { remember: bool },
    Deny,
    /// For each question, in order: the options picked and the user's own text.
    Answers { answers: Vec<Vec<String>> },
}

/// What an adapter wants done after an input: messages for the agent, then events for the pane.
#[derive(Default, Debug)]
pub struct Step {
    pub writes: Vec<serde_json::Value>,
    pub events: Vec<ChatEvent>,
}
