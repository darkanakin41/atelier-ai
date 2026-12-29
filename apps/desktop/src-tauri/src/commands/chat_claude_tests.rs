use super::super::chat_agent::MAX_TOOL_OUTPUT;
use super::super::chat_contract::Delivery;
use super::*;
use crate::commands::chat_contract::QuestionOption;

const TURNS: &str = include_str!("chat_fixtures/claude-turns.txt");
const QUESTION: &str = include_str!("chat_fixtures/claude-question.txt");
const SUBAGENT_PLAN: &str = include_str!("chat_fixtures/claude-subagent-plan.txt");

fn message(id: &str, text: &str) -> QueuedMessage {
    QueuedMessage { id: id.into(), text: text.into() }
}

/// Replays a recording: what the user side wrote goes in as the matching
/// command, and the adapter must write the same bytes the real CLI accepted.
fn replay(recording: &str) -> Vec<ChatEvent> {
    let mut chat = ClaudeChat::default();
    let mut events = Vec::new();
    for line in recording.lines() {
        let (direction, body) = line.split_once(' ').unwrap();
        let recorded: Value = serde_json::from_str(body).unwrap();
        let step = match (direction, text_of(&recorded, "type")) {
            ("<", _) => chat.on_line(body),
            (_, "user") => {
                let sent = message(text_of(&recorded, "uuid"), text_of(&recorded["message"], "content"));
                let step = chat.send(sent, Delivery::Now);
                assert_eq!(step.writes, [recorded]);
                step
            }
            (_, "control_request") if recorded["request"]["subtype"] == "interrupt" => chat.interrupt(),
            (_, "control_request") => Step::default(),
            _ => {
                let id = text_of(&recorded["response"], "request_id");
                let response = &recorded["response"]["response"];
                let answer = if let Some(answers) = response["updatedInput"]["answers"].as_object() {
                    Answer::Answers { answers: answers.values().map(|a| vec![a.as_str().unwrap().into()]).collect() }
                } else if response["behavior"] == "allow" {
                    Answer::Allow { remember: false }
                } else {
                    Answer::Deny
                };
                let allows = answer != Answer::Deny;
                let step = chat.answer(id, answer).unwrap();
                if allows {
                    assert_eq!(step.writes, [recorded]);
                }
                step
            }
        };
        events.extend(step.events);
    }
    assert!(chat.pending.is_empty() && !chat.outbox.working && chat.outbox.unread.is_empty());
    events
}

fn outcomes(events: &[ChatEvent]) -> Vec<TurnOutcome> {
    events.iter().filter_map(|e| match e { ChatEvent::TurnEnded { outcome, .. } => Some(*outcome), _ => None }).collect()
}

fn approvals(events: &[ChatEvent]) -> Vec<(&str, &str, bool, Option<&str>)> {
    events
        .iter()
        .filter_map(|e| match e {
            ChatEvent::ApprovalRequested { tool, detail, subagent, remember, .. } => {
                Some((tool.as_str(), detail.as_str(), *subagent, remember.as_deref()))
            }
            _ => None,
        })
        .collect()
}

#[test]
fn a_recorded_session_replays_turns_approvals_and_an_interrupt() {
    let events = replay(TURNS);
    let outcomes = outcomes(&events);
    assert_eq!(outcomes.iter().filter(|o| **o == TurnOutcome::Interrupted).count(), 1);
    assert_eq!(outcomes.last(), Some(&TurnOutcome::Completed));
    assert!(!outcomes.contains(&TurnOutcome::Failed));
    assert_eq!(approvals(&events)[0].1, "echo first > allowed.txt\necho second >> allowed.txt\necho third >> allowed.txt");
    assert!(events.iter().any(|e| matches!(e, ChatEvent::ToolEnded { failed: true, output, .. } if output.contains("denied"))));
    assert!(!events.iter().any(|e| matches!(e, ChatEvent::Notice { .. })));
}

#[test]
fn streamed_text_ends_as_the_final_text_of_the_same_id() {
    let events = replay(TURNS);
    let mut streamed: HashMap<&str, String> = HashMap::new();
    let mut finished = 0;
    for event in &events {
        match event {
            ChatEvent::TextDelta { id, text } => streamed.entry(id).or_default().push_str(text),
            ChatEvent::Text { id, text } => {
                assert_eq!(streamed.get(id.as_str()), Some(text));
                finished += 1;
            }
            _ => {}
        }
    }
    assert!(finished > 0 && finished == streamed.len());
}

#[test]
fn a_message_sent_while_working_waits_until_the_agent_reads_it() {
    let events = replay(TURNS);
    let at = events.iter().position(|e| matches!(e, ChatEvent::UserMessage { waiting: true, .. })).unwrap();
    let ChatEvent::UserMessage { id, .. } = &events[at] else { unreachable!() };
    let read = events.iter().position(|e| *e == ChatEvent::UserMessageRead { id: id.clone() }).unwrap();
    let ended = events.iter().skip(at).position(|e| matches!(e, ChatEvent::TurnEnded { .. })).unwrap() + at;
    assert!(at < read && read < ended);
}

#[test]
fn a_recorded_question_is_answered_in_the_shape_the_cli_accepted() {
    let events = replay(QUESTION);
    let questions = events.iter().find_map(|e| match e { ChatEvent::QuestionRequested { questions, .. } => Some(questions), _ => None });
    let option = |label: &str| QuestionOption { label: label.into(), description: label.into() };
    assert_eq!(
        questions.unwrap(),
        &[Question {
            required: true,
            custom: true,
            question: "Tea or coffee?".into(),
            header: "Drink".into(),
            multi_select: false,
            options: vec![option("Tea"), option("Coffee")],
        }]
    );
    let bash = approvals(&events)[0];
    assert!(bash.3.unwrap().starts_with("Bash(echo hi *) (this project, for you)"), "{bash:?}");
}

#[test]
fn a_recorded_subagent_approval_is_marked_and_a_plan_is_shown_in_full() {
    let events = replay(SUBAGENT_PLAN);
    let approvals = approvals(&events);
    assert!(approvals.iter().any(|a| a.0 == "Bash" && a.1 == "echo sub > sub.txt" && a.2));
    let plan = approvals.iter().find(|a| a.0 == "ExitPlanMode").unwrap();
    assert!(plan.1.starts_with("Context: ") && plan.1.contains("planFilePath: "));
}

#[test]
fn every_event_serializes_for_the_frontend() {
    let event = ChatEvent::ApprovalRequested {
        id: "r".into(), tool: "Bash".into(), summary: "s".into(), detail: "d".into(), subagent: false, remember: None,
    };
    assert_eq!(
        serde_json::to_value(event).unwrap(),
        json!({ "type": "approvalRequested", "id": "r", "tool": "Bash", "summary": "s", "detail": "d", "subagent": false, "remember": null })
    );
    let ended = ChatEvent::TurnEnded { outcome: TurnOutcome::Interrupted, message: None };
    assert_eq!(serde_json::to_value(ended).unwrap(), json!({ "type": "turnEnded", "outcome": "interrupted", "message": null }));
    assert_eq!(serde_json::from_value::<Answer>(json!({ "type": "allow", "remember": true })).unwrap(), Answer::Allow { remember: true });
}

fn working() -> ClaudeChat {
    let mut chat = ClaudeChat::default();
    chat.send(message("m1", "go"), Delivery::Now);
    chat.on_line(r#"{"type":"command_lifecycle","command_uuid":"m1","state":"started"}"#);
    chat
}

const DONE: &str = r#"{"type":"result","subtype":"success","is_error":false,"result":"ok"}"#;

#[test]
fn the_queue_sends_one_message_after_each_completed_turn() {
    let mut chat = working();
    assert!(chat.send(message("m2", "two"), Delivery::AfterTurn).writes.is_empty());
    chat.send(message("m3", "three"), Delivery::AfterTurn);
    let step = chat.on_line(DONE);
    assert_eq!(step.writes.len(), 1);
    assert_eq!(step.writes[0]["uuid"], "m2");
    assert_eq!(
        step.events,
        [
            ChatEvent::TurnEnded { outcome: TurnOutcome::Completed, message: None },
            ChatEvent::Queue { items: vec![message("m3", "three")] },
            ChatEvent::UserMessage { id: "m2".into(), text: "two".into(), waiting: false },
            ChatEvent::TurnStarted,
        ]
    );
}

#[test]
fn a_stop_keeps_the_queue_for_the_user() {
    let mut chat = working();
    chat.send(message("m2", "two"), Delivery::AfterTurn);
    assert_eq!(chat.interrupt().writes[0]["request"]["subtype"], "interrupt");
    let step = chat.on_line(r#"{"type":"result","subtype":"error_during_execution","is_error":true,"errors":["x"]}"#);
    assert!(step.writes.is_empty());
    assert_eq!(step.events, [ChatEvent::TurnEnded { outcome: TurnOutcome::Interrupted, message: None }]);
    assert_eq!(chat.send_queued("m2").writes[0]["message"]["content"], "two");
    assert!(chat.outbox.queue.is_empty());
}

#[test]
fn a_queued_message_can_be_removed_and_an_idle_chat_sends_at_once() {
    let mut chat = working();
    chat.send(message("m2", "two"), Delivery::AfterTurn);
    assert_eq!(chat.remove_queued("m2").events, [ChatEvent::Queue { items: vec![] }]);
    assert!(chat.remove_queued("m2").events.is_empty() && chat.send_queued("m2").events.is_empty());
    chat.on_line(DONE);
    assert!(chat.interrupt().writes.is_empty());
    assert_eq!(chat.send(message("m3", "x"), Delivery::AfterTurn).writes.len(), 1);
}

#[test]
fn a_message_sent_as_the_turn_ends_keeps_the_chat_working() {
    let mut chat = working();
    chat.send(message("m2", "two"), Delivery::Now);
    assert!(chat.on_line(DONE).events.is_empty());
    chat.on_line(r#"{"type":"command_lifecycle","command_uuid":"m2","state":"started"}"#);
    assert_eq!(outcomes(&chat.on_line(DONE).events), [TurnOutcome::Completed]);
}

#[test]
fn a_failed_turn_says_why() {
    let step = working().on_line(r#"{"type":"result","subtype":"success","is_error":true,"result":"Please run /login"}"#);
    assert_eq!(step.events, [ChatEvent::TurnEnded { outcome: TurnOutcome::Failed, message: Some("Please run /login".into()) }]);
}

fn ask(chat: &mut ClaudeChat, request: Value) -> Step {
    chat.on_line(&json!({ "type": "control_request", "request_id": "r1", "request": request }).to_string())
}

fn respond(chat: &mut ClaudeChat, step: &Step, body: Value) -> Step {
    let mut response = body;
    response["request_id"] = step.writes[0]["request_id"].clone();
    chat.on_line(&json!({ "type": "control_response", "response": response }).to_string())
}

#[test]
fn a_start_asks_what_can_be_chosen() {
    let mut chat = ClaudeChat::default();
    let step = chat.begin(None);
    let asked: Vec<&str> = step.writes.iter().map(|w| text_of(&w["request"], "subtype")).collect();
    assert_eq!(asked, ["initialize", "get_settings"]);
    let model = json!({ "value": "haiku", "resolvedModel": "claude-haiku-5-5", "displayName": "Haiku", "description": "Fast", "supportedEffortLevels": ["low", "high"] });
    let events = respond(&mut chat, &step, json!({ "subtype": "success", "response": { "models": [model], "current_permission_mode": "plan" } })).events;
    let ChatEvent::Options { modes, models } = &events[0] else { panic!("{events:?}") };
    assert_eq!(modes.last().unwrap().value, "bypassPermissions");
    assert_eq!(
        serde_json::to_value(models).unwrap(),
        json!([{ "value": "haiku", "name": "Haiku", "description": "Fast", "resolved": "claude-haiku-5-5", "efforts": ["low", "high"] }])
    );
    assert_eq!(events[1], ChatEvent::Info { model: None, mode: Some("plan".into()), effort: None });
}

#[test]
fn a_kept_effort_is_set_again_at_the_start() {
    let step = ClaudeChat::default().begin(Some("max".into()));
    assert_eq!(step.writes[1]["request"], json!({ "subtype": "apply_flag_settings", "settings": { "effortLevel": "max" } }));
}

#[test]
fn a_new_model_reports_the_effort_in_use_with_it() {
    let mut chat = ClaudeChat::default();
    let step = chat.set(serde_json::from_value(json!({ "type": "model", "value": "sonnet" })).unwrap());
    assert_eq!(step.writes[0]["request"], json!({ "subtype": "set_model", "model": "sonnet" }));
    let step = respond(&mut chat, &step, json!({ "subtype": "success", "response": { "model": "claude-sonnet-5-6" } }));
    assert_eq!(step.writes[0]["request"]["subtype"], "get_settings");
    let events = respond(&mut chat, &step, json!({ "subtype": "success", "response": { "applied": { "model": "claude-sonnet-5-6", "effort": "high" } } })).events;
    assert_eq!(events, [ChatEvent::Info { model: Some("claude-sonnet-5-6".into()), mode: None, effort: Some("high".into()) }]);
}

#[test]
fn a_refused_mode_is_shown_and_changes_nothing() {
    let mut chat = ClaudeChat::default();
    let step = chat.set(Setting::Mode("bypassPermissions".into()));
    let events = respond(&mut chat, &step, json!({ "subtype": "error", "error": "Cannot set it" })).events;
    assert_eq!(events, [ChatEvent::Notice { text: "Cannot set it".into() }]);
}

#[test]
fn a_mode_that_claude_changes_itself_is_reported() {
    let events = ClaudeChat::default().on_line(r#"{"type":"system","subtype":"status","status":null,"permissionMode":"default"}"#).events;
    assert_eq!(events, [ChatEvent::Info { model: None, mode: Some("default".into()), effort: None }]);
}

#[test]
fn an_answer_to_a_closed_request_is_refused() {
    let mut chat = working();
    ask(&mut chat, json!({ "subtype": "can_use_tool", "tool_name": "Bash", "input": { "command": "ls" } }));
    let closed = chat.on_line(r#"{"type":"control_cancel_request","request_id":"r1"}"#);
    assert_eq!(closed.events, [ChatEvent::RequestClosed { id: "r1".into() }]);
    assert_eq!(chat.answer("r1", Answer::Allow { remember: false }).unwrap_err(), NOT_WAITING);
}

#[test]
fn an_unknown_request_is_refused_and_never_approved() {
    let step = ask(&mut working(), json!({ "subtype": "grant_everything" }));
    assert_eq!(step.writes[0]["response"]["subtype"], "error");
    assert!(matches!(&step.events[..], [ChatEvent::Notice { text }] if text.contains("grant_everything")));
}

#[test]
fn an_approval_shows_every_field_of_the_call() {
    let mut chat = working();
    let input = json!({ "command": "make", "dangerouslyDisableSandbox": true, "description": "Build" });
    let step = ask(&mut chat, json!({ "subtype": "can_use_tool", "tool_name": "Bash", "input": input }));
    assert_eq!(approvals(&step.events), [("Bash", "make\ndangerouslyDisableSandbox: true", false, None)]);
    assert!(chat.answer("r1", Answer::Allow { remember: true }).is_err());
    assert!(chat.answer("r1", Answer::Allow { remember: false }).is_ok());
}

#[test]
fn remembering_an_approval_sends_back_the_rules_that_were_shown() {
    let mut chat = working();
    let rules = json!([{ "type": "addRules", "behavior": "allow", "destination": "session", "rules": [{ "toolName": "Bash", "ruleContent": "ls *" }] }]);
    let step = ask(&mut chat, json!({ "subtype": "can_use_tool", "tool_name": "Bash", "input": {}, "permission_suggestions": rules }));
    assert_eq!(approvals(&step.events)[0].3, Some("Bash(ls *) (this session)"));
    let answer = chat.answer("r1", Answer::Allow { remember: true }).unwrap();
    assert_eq!(answer.writes[0]["response"]["response"]["updatedPermissions"], rules);
    assert_eq!(describe_suggestions(&json!([{ "type": "somethingNew", "destination": "session" }])), None);
}

#[test]
fn remembering_a_command_does_not_accept_every_edit() {
    let rule = json!({ "type": "addRules", "behavior": "allow", "destination": "session", "rules": [{ "toolName": "Bash", "ruleContent": "touch a" }] });
    let mode = json!({ "type": "setMode", "mode": "acceptEdits", "destination": "session" });
    let mut chat = working();
    let step = ask(&mut chat, json!({ "subtype": "can_use_tool", "tool_name": "Bash", "input": {}, "permission_suggestions": [rule, mode] }));
    assert_eq!(approvals(&step.events)[0].3, Some("Bash(touch a) (this session)"));
    let answer = chat.answer("r1", Answer::Allow { remember: true }).unwrap();
    assert_eq!(answer.writes[0]["response"]["response"]["updatedPermissions"], json!([rule]));
    let step = ask(&mut chat, json!({ "subtype": "can_use_tool", "tool_name": "Edit", "input": {}, "permission_suggestions": [mode] }));
    assert_eq!(approvals(&step.events)[0].3, Some("acceptEdits mode (this session)"));
}

#[test]
fn a_question_needs_one_answer_for_each_question() {
    let mut chat = working();
    let questions = json!({ "questions": [{ "question": "Which?", "options": [{ "label": "A" }] }] });
    ask(&mut chat, json!({ "subtype": "can_use_tool", "tool_name": "AskUserQuestion", "input": questions }));
    assert!(chat.answer("r1", Answer::Allow { remember: false }).is_err());
    assert!(chat.answer("r1", Answer::Answers { answers: vec![] }).is_err());
    let step = chat.answer("r1", Answer::Answers { answers: vec![vec!["A".into()]] }).unwrap();
    assert_eq!(step.writes[0]["response"]["response"]["updatedInput"]["answers"], json!({ "Which?": "A" }));
}

#[test]
fn unknown_messages_are_shown_raw_and_other_output_is_ignored() {
    let mut chat = ClaudeChat::default();
    let raw = r#"{"type":"brand_new","x":1}"#;
    assert_eq!(chat.on_line(raw).events, [ChatEvent::Notice { text: raw.into() }]);
    assert!(chat.on_line("Welcome to my shell").events.is_empty());
}

#[test]
fn long_tool_output_is_cut_on_a_character() {
    let long = "é".repeat(MAX_TOOL_OUTPUT + 5);
    let text = result_text(&Value::String(long));
    assert!(text.ends_with("[output shortened by Atelier]") && text.starts_with('é'));
    assert_eq!(result_text(&json!([{ "type": "text", "text": "a" }, { "type": "image" }])), "a\n[image]");
}

#[test]
fn history_keeps_the_conversation_and_drops_internal_lines() {
    let transcript = [
        json!({ "type": "user", "uuid": "u1", "message": { "content": "Hello" } }),
        json!({ "type": "user", "uuid": "u2", "isMeta": true, "message": { "content": "hidden" } }),
        json!({ "type": "user", "uuid": "u3", "message": { "content": "<command-name>/clear</command-name>" } }),
        json!({ "type": "assistant", "uuid": "a1", "message": { "content": [{ "type": "text", "text": "Hi" }, { "type": "tool_use", "id": "t1", "name": "Read", "input": { "file_path": "a.rs" } }] } }),
        json!({ "type": "user", "uuid": "u4", "message": { "content": [{ "type": "tool_result", "tool_use_id": "t1", "content": "body" }] } }),
        json!({ "type": "assistant", "uuid": "a2", "isSidechain": true, "message": { "content": [{ "type": "text", "text": "side" }] } }),
        json!({ "type": "summary", "summary": "x" }),
    ]
    .map(|v| v.to_string())
    .join("\n")
        + "\n{\"torn";
    assert_eq!(
        history_events(&transcript),
        [
            ChatEvent::UserMessage { id: "u1".into(), text: "Hello".into(), waiting: false },
            ChatEvent::Text { id: "a1:0".into(), text: "Hi".into() },
            ChatEvent::ToolStarted { id: "t1".into(), tool: "Read".into(), summary: "a.rs".into(), detail: "file_path: a.rs".into(), subagent: false },
            ChatEvent::ToolEnded { id: "t1".into(), output: "body".into(), failed: false },
        ]
    );
}

#[test]
fn a_stop_takes_back_what_claude_has_not_read() {
    let mut chat = working();
    chat.send(message("q", "later"), Delivery::AfterTurn);
    chat.send(message("m2", "also do X"), Delivery::Now);
    let stop = chat.interrupt();
    assert_eq!(stop.writes[0]["request"]["cancel_queued"], true);
    assert!(chat.on_line(r#"{"type":"command_lifecycle","command_uuid":"m2","state":"cancelled"}"#).events.is_empty());
    let step = respond(&mut chat, &stop, json!({ "response": { "still_queued": [], "cancelled": ["m2"] } }));
    let queue = vec![message("m2", "also do X"), message("q", "later")];
    assert_eq!(step.events, [ChatEvent::UserMessageReturned { id: "m2".into() }, ChatEvent::Queue { items: queue.clone() }]);
    let step = chat.on_line(DONE);
    assert_eq!(step.events, [ChatEvent::TurnEnded { outcome: TurnOutcome::Interrupted, message: None }]);
    assert!(step.writes.is_empty() && chat.outbox.queue == queue);
}

#[test]
fn a_stop_before_the_turn_begins_ends_it_without_a_result() {
    let mut chat = ClaudeChat::default();
    chat.send(message("m1", "go"), Delivery::Now);
    let stop = chat.interrupt();
    let step = respond(&mut chat, &stop, json!({ "response": { "cancelled": ["m1"] } }));
    assert_eq!(outcomes(&step.events), [TurnOutcome::Interrupted]);
    assert_eq!(chat.send_queued("m1").writes.len(), 1);
}

#[test]
fn a_claude_that_cancels_nothing_is_stopped_again_at_the_message() {
    let mut chat = working();
    chat.send(message("m2", "also do X"), Delivery::Now);
    let stop = chat.interrupt();
    respond(&mut chat, &stop, json!({}));
    // Sent after the stop, so the stop does not cover it.
    chat.send(message("m3", "instead"), Delivery::Now);
    assert!(chat.on_line(DONE).events.is_empty());
    let read = |id: &str| format!(r#"{{"type":"command_lifecycle","command_uuid":"{id}","state":"started"}}"#);
    assert_eq!(chat.on_line(&read("m2")).writes[0]["request"]["subtype"], "interrupt");
    chat.on_line(DONE);
    assert!(chat.on_line(&read("m3")).writes.is_empty());
    assert_eq!(outcomes(&chat.on_line(DONE).events), [TurnOutcome::Completed]);
}

#[test]
fn a_claude_without_lifecycle_messages_still_ends_its_turn() {
    let mut chat = ClaudeChat::default();
    chat.send(message("m1", "go"), Delivery::Now);
    let step = chat.on_line(r#"{"type":"user","uuid":"m1","isReplay":true,"message":{"role":"user","content":"go"}}"#);
    assert_eq!(step.events, [ChatEvent::UserMessageRead { id: "m1".into() }]);
    assert_eq!(outcomes(&chat.on_line(DONE).events), [TurnOutcome::Completed]);
}

#[test]
fn a_cleared_conversation_goes_on_under_the_id_of_the_next_messages() {
    let mut chat = working();
    let step = chat.on_line(r#"{"type":"conversation_reset","new_conversation_id":"other","session_id":"old"}"#);
    assert_eq!(step.events, [ChatEvent::ConversationReset]);
    assert!(chat.on_line(r#"{"type":"system","subtype":"x","session_id":"old"}"#).events.is_empty());
    let step = chat.on_line(r#"{"type":"system","subtype":"x","session_id":"new"}"#);
    assert_eq!(step.events, [ChatEvent::ConversationStarted { id: "new".into() }]);
    assert!(chat.on_line(r#"{"type":"system","subtype":"x","session_id":"new"}"#).events.is_empty());
}

#[test]
fn only_a_setting_that_claude_took_is_reported_as_changed() {
    let mut chat = ClaudeChat::default();
    let model = Setting::Model("opus".into());
    let ask = chat.set(model.clone());
    assert!(respond(&mut chat, &ask, json!({})).events.contains(&ChatEvent::SettingChanged { setting: model.clone() }));
    let id = chat.set(model).writes[0]["request_id"].clone();
    let refusal = json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": "no" } });
    assert_eq!(chat.on_line(&refusal.to_string()).events, [ChatEvent::Notice { text: "no".into() }]);
}

#[test]
fn the_output_of_a_local_command_is_shown() {
    let step = ClaudeChat::default().on_line(r#"{"type":"system","subtype":"local_command_output","uuid":"u","content":"5% used"}"#);
    assert_eq!(step.events, [ChatEvent::Text { id: "u".into(), text: "5% used".into() }]);
}
