use super::super::chat_contract::Delivery;
use super::*;

const OWN: &str = "ses_own";
const SUB: &str = "ses_sub";

fn message(id: &str, text: &str) -> QueuedMessage {
    QueuedMessage { id: id.into(), text: text.into() }
}

fn event(chat: &mut OpenCodeChat, kind: &str, mut data: Value) -> Step {
    if data["sessionID"].is_null() {
        data["sessionID"] = json!(OWN);
    }
    chat.on_line(&json!({ "type": kind, "data": data }).to_string())
}

fn respond(chat: &mut OpenCodeChat, request: &Value, status: u16, body: Value) -> Step {
    chat.on_line(&json!({ "type": RESPONSE, "request": request, "status": status, "body": body }).to_string())
}

/// With a turn that has read the message `m-1`.
fn working() -> OpenCodeChat {
    let mut chat = OpenCodeChat::new(OWN, "/work");
    chat.send(message("m-1", "go"), Delivery::Now);
    event(&mut chat, "session.execution.started", json!({}));
    event(&mut chat, "session.inbox.delivered", json!({ "inboxID": "msg_m1" }));
    chat
}

fn ask(chat: &mut OpenCodeChat, session: &str, save: Value) -> Step {
    let ids = |mut v: Value| { v["sessionID"] = json!(session); v["assistantMessageID"] = json!("msg_a"); v };
    event(chat, "session.tool.input.started", ids(json!({ "id": "c", "name": "shell" })));
    event(chat, "session.tool.called", ids(json!({ "id": "c", "input": { "command": "cd x && rm -r y", "description": "Clean" } })));
    event(chat, "permission.asked", json!({
        "id": "per_1", "sessionID": session, "action": "shell", "resources": ["rm -r y"], "save": save,
        "source": { "type": "tool", "messageID": "msg_a", "id": "c" },
    }))
}

fn paths(step: &Step) -> Vec<String> {
    step.writes.iter().map(|w| format!("{} {}", text_of(w, "method"), text_of(w, "path"))).collect()
}

fn ended(outcome: TurnOutcome) -> ChatEvent {
    ChatEvent::TurnEnded { outcome, message: None }
}

fn replay(recording: &str) -> Vec<ChatEvent> {
    let first: Value = serde_json::from_str(recording.lines().next().unwrap()).unwrap();
    let mut chat = OpenCodeChat::new(text_of(&first["data"], "sessionID"), "/work");
    recording.lines().flat_map(|line| chat.on_line(line).events).collect()
}

#[test]
fn a_recorded_session_shows_its_requests_results_and_summary() {
    let events = replay(include_str!("chat_fixtures/opencode-approvals.txt"));
    let has = |found: &dyn Fn(&ChatEvent) -> bool| events.iter().any(found);
    assert!(has(&|e| matches!(e, ChatEvent::ApprovalRequested { tool, detail, remember: Some(r), subagent: false, .. }
        if tool == "shell" && detail == "echo a > a.txt" && r == "shell(echo *) (this project)")), "{events:#?}");
    assert!(has(&|e| matches!(e, ChatEvent::ToolEnded { output, failed: true, .. } if output == DENIED)));
    assert!(has(&|e| matches!(e, ChatEvent::Text { text, .. } if text == "OKAY")), "a refusal does not end the turn");
    assert!(has(&|e| matches!(e, ChatEvent::Notice { text } if text.contains("summarized"))));
    let turns = events.iter().filter(|e| matches!(e, ChatEvent::TurnEnded { outcome: TurnOutcome::Completed, .. })).count();
    assert_eq!(turns, 3);
}

#[test]
fn a_recorded_question_and_subagent_stay_one_turn_each() {
    let events = replay(include_str!("chat_fixtures/opencode-question-subagent.txt"));
    let Some(ChatEvent::QuestionRequested { questions, .. }) = events.iter().find(|e| matches!(e, ChatEvent::QuestionRequested { .. })) else {
        panic!("{events:#?}")
    };
    assert_eq!(questions[0].question, "Which colour do you choose, Red or Blue?");
    assert_eq!(questions[0].options[1].label, "Blue");
    let closed = events.iter().filter(|e| matches!(e, ChatEvent::RequestClosed { .. })).count();
    assert_eq!(closed, 1);
    let last_turn = events.iter().rposition(|e| *e == ChatEvent::TurnStarted).unwrap();
    assert!(!events[last_turn..].iter().any(|e| matches!(e, ChatEvent::TurnEnded { .. })), "the subagent still runs");
}

#[test]
fn it_loads_the_settings_of_the_folder_and_offers_them() {
    let mut chat = OpenCodeChat::new(OWN, "/work");
    let step = chat.begin(&json!({ "id": OWN }));
    assert_eq!(paths(&step), ["GET /api/agent", "GET /api/model", "GET /api/command"]);
    assert!(step.writes.iter().all(|w| w["directory"] == "/work"));
    let [agents, models, commands] = [0, 1, 2].map(|i| step.writes[i].clone());
    assert!(respond(&mut chat, &models, 200, json!({ "data": [] })).events.is_empty(), "nothing is loaded yet");
    assert_eq!(paths(&event(&mut chat, "model.updated", json!({}))), ["GET /api/model"]);
    respond(&mut chat, &agents, 200, json!({ "data": [
        { "id": "build", "name": "Build", "mode": "primary", "hidden": false, "description": "Default" },
        { "id": "general", "name": "General", "mode": "subagent", "hidden": false },
        { "id": "title", "name": "Title", "mode": "primary", "hidden": true },
    ] }));
    let step = respond(&mut chat, &models, 200, json!({ "data": [
        { "id": "big/one", "providerID": "acme", "name": "Big", "enabled": true, "variants": [{ "id": "high" }], "settings": { "apiKey": "SECRET" } },
        { "id": "off", "providerID": "acme", "name": "Off", "enabled": false, "variants": [] },
    ] }));
    let [ChatEvent::Options { modes, models }] = &step.events[..] else { panic!("{step:?}") };
    assert_eq!(modes, &[choice("build", "Build", "Default")]);
    assert_eq!(models.len(), 1);
    assert_eq!((models[0].resolved.as_str(), &models[0].efforts[..]), ("acme/big/one", &["default".to_string(), "high".into()][..]));
    let step = respond(&mut chat, &step.writes[0], 200, json!({ "data": { "id": "big/one", "providerID": "acme" } }));
    assert_eq!(step.events, [ChatEvent::Info { model: Some("acme/big/one".into()), mode: None, effort: Some("default".into()) }]);
    respond(&mut chat, &commands, 200, json!({ "data": [{ "name": "review" }] }));

    let step = chat.set(Setting::Effort("high".into()));
    assert_eq!(step.writes[0]["body"], json!({ "model": { "providerID": "acme", "id": "big/one", "variant": "high" } }));
    assert_eq!(chat.set(Setting::Effort("default".into())).writes[0]["body"]["model"]["variant"], Value::Null);
    assert_eq!(paths(&chat.set(Setting::Mode("plan".into()))), ["POST /api/session/ses_own/agent"]);
    let refused = respond(&mut chat, &chat_write("set"), 400, json!({ "message": "No such model" }));
    assert_eq!(refused.events, [ChatEvent::Notice { text: "No such model".into() }]);

    let review = chat.send(message("m-1", "/review the branch"), Delivery::Now).writes.remove(0);
    assert_eq!((text_of(&review, "path"), &review["body"]), ("/api/session/ses_own/command", &json!({ "name": "review", "text": "the branch" })));
    assert_eq!(respond(&mut chat, &review, 204, Value::Null).events, [ChatEvent::UserMessageRead { id: "m-1".into() }]);
    let path = chat.send(message("m-2", "/tmp/x is a folder"), Delivery::Now).writes.remove(0);
    assert_eq!(path["body"]["text"], "/tmp/x is a folder");
    let compact = chat.send(message("m-3", "/compact"), Delivery::Now).writes.remove(0);
    assert_eq!((text_of(&compact, "path"), &compact["body"]["id"]), ("/api/session/ses_own/compact", &json!("msg_m3")));
}

fn chat_write(purpose: &str) -> Value {
    json!({ "for": purpose, "method": "POST", "path": "/x" })
}

#[test]
fn a_message_is_read_when_delivered_and_the_queue_follows_a_completed_turn() {
    let mut chat = working();
    let step = chat.send(message("m-2", "more"), Delivery::Now);
    assert_eq!(step.writes[0]["body"], json!({ "id": "msg_m2", "text": "more", "delivery": "steer" }));
    assert_eq!(step.events, [ChatEvent::UserMessage { id: "m-2".into(), text: "more".into(), waiting: true }]);
    chat.send(message("m-3", "later"), Delivery::AfterTurn);
    assert!(event(&mut chat, "session.execution.succeeded", json!({})).events.is_empty(), "m-2 starts the next turn");
    event(&mut chat, "session.execution.started", json!({}));
    assert_eq!(event(&mut chat, "session.inbox.delivered", json!({ "inboxID": "msg_m2" })).events, [ChatEvent::UserMessageRead { id: "m-2".into() }]);
    let step = event(&mut chat, "session.execution.succeeded", json!({}));
    assert_eq!(step.events[0], ended(TurnOutcome::Completed));
    assert_eq!(step.writes[0]["body"]["text"], "later");
}

#[test]
fn a_failed_turn_or_message_says_why_and_keeps_the_text() {
    let mut chat = working();
    let failed = event(&mut chat, "session.execution.failed", json!({ "error": { "type": "provider", "message": "No credit" } }));
    assert_eq!(failed.events, [ChatEvent::TurnEnded { outcome: TurnOutcome::Failed, message: Some("No credit".into()) }]);
    let sent = chat.send(message("m-2", "again"), Delivery::Now).writes.remove(0);
    let step = respond(&mut chat, &sent, 0, json!({ "message": "connection refused" }));
    assert_eq!(step.events, [
        ChatEvent::UserMessageReturned { id: "m-2".into() },
        ChatEvent::Queue { items: vec![message("m-2", "again")] },
        ChatEvent::TurnEnded { outcome: TurnOutcome::Failed, message: Some("connection refused".into()) },
    ]);
}

#[test]
fn a_stop_takes_back_what_was_not_read() {
    let mut chat = working();
    chat.send(message("m-2", "unread"), Delivery::Now);
    let step = chat.interrupt();
    assert_eq!(paths(&step), ["DELETE /api/session/ses_own/inbox/msg_m2", "POST /api/session/ses_own/interrupt"]);
    respond(&mut chat, &step.writes[1], 200, json!({ "interrupted": true }));
    let step = event(&mut chat, "session.execution.interrupted", json!({ "reason": "user" }));
    assert_eq!(step.events, [
        ChatEvent::UserMessageReturned { id: "m-2".into() },
        ChatEvent::Queue { items: vec![message("m-2", "unread")] },
        ended(TurnOutcome::Interrupted),
    ]);
    assert!(step.writes.is_empty() && chat.interrupt().writes.is_empty());
}

#[test]
fn a_stop_before_the_turn_runs_ends_it() {
    let mut chat = OpenCodeChat::new(OWN, "/work");
    chat.send(message("m-1", "go"), Delivery::Now);
    let stop = chat.interrupt().writes.remove(1);
    let step = respond(&mut chat, &stop, 200, json!({ "interrupted": false }));
    assert_eq!(step.events.last(), Some(&ended(TurnOutcome::Interrupted)));
}

#[test]
fn a_turn_lasts_until_its_subagents_end_and_a_stop_ends_them_too() {
    let mut chat = working();
    event(&mut chat, "session.execution.started", json!({ "sessionID": SUB }));
    assert!(event(&mut chat, "session.text.ended", json!({ "sessionID": SUB, "text": "for the parent" })).events.is_empty());
    assert!(event(&mut chat, "session.execution.succeeded", json!({})).events.is_empty());
    assert!(matches!(&ask(&mut chat, SUB, json!([])).events[..], [ChatEvent::ApprovalRequested { subagent: true, .. }]));
    let step = chat.interrupt();
    assert_eq!(paths(&step), ["POST /api/session/ses_own/interrupt", "POST /api/session/ses_sub/interrupt"]);
    assert!(respond(&mut chat, &step.writes[0], 200, json!({ "interrupted": false })).events.is_empty());
    let step = event(&mut chat, "session.execution.interrupted", json!({ "sessionID": SUB }));
    assert_eq!(step.events, [ChatEvent::RequestClosed { id: "per_1".into() }, ended(TurnOutcome::Interrupted)]);

    let report = event(&mut chat, "session.execution.started", json!({}));
    assert_eq!(paths(&report), ["POST /api/session/ses_own/interrupt"], "the subagent's report starts no new turn");
    assert!(report.events.is_empty());
    assert!(event(&mut chat, "session.execution.interrupted", json!({})).events.is_empty());
    chat.send(message("m-2", "go on"), Delivery::Now);
    assert!(event(&mut chat, "session.execution.started", json!({})).writes.is_empty());
}

#[test]
fn a_request_shows_the_whole_command_and_takes_one_answer() {
    let mut chat = working();
    let step = ask(&mut chat, OWN, json!(["rm *", "rm *"]));
    assert_eq!(step.events, [ChatEvent::ApprovalRequested {
        id: "per_1".into(), tool: "shell".into(), summary: "Clean".into(), detail: "cd x && rm -r y".into(),
        subagent: false, remember: Some("shell(rm *) (this project)".into()),
    }]);
    let step = chat.answer("per_1", Answer::Allow { remember: true }).unwrap();
    assert_eq!(paths(&step), ["POST /api/session/ses_own/permission/per_1/reply"]);
    assert_eq!(step.writes[0]["body"], json!({ "decision": "always" }));
    assert_eq!(step.events, [ChatEvent::RequestClosed { id: "per_1".into() }]);
    assert!(chat.answer("per_1", Answer::Deny).is_err());
    assert!(event(&mut chat, "permission.replied", json!({ "requestID": "per_1" })).events.is_empty());
}

#[test]
fn a_refusal_lets_the_turn_go_on_and_a_lost_answer_asks_again() {
    let mut chat = working();
    ask(&mut chat, OWN, json!(null));
    assert!(chat.answer("per_1", Answer::Allow { remember: true }).is_err(), "nothing to remember");
    let denied = chat.answer("per_1", Answer::Deny).unwrap().writes.remove(0);
    assert_eq!(denied["body"], json!({ "decision": "reject", "message": DENIED }));
    let step = respond(&mut chat, &denied, 0, json!({ "message": "timeout" }));
    assert!(matches!(&step.events[..], [ChatEvent::Notice { .. }, ChatEvent::ApprovalRequested { .. }]));
    let allowed = chat.answer("per_1", Answer::Allow { remember: false }).unwrap().writes.remove(0);
    assert!(respond(&mut chat, &allowed, 404, json!({})).events.is_empty(), "closed meanwhile");
}

#[test]
fn a_request_about_something_else_than_the_call_says_what() {
    let mut chat = working();
    let ids = |mut v: Value| { v["assistantMessageID"] = json!("msg_a"); v };
    event(&mut chat, "session.tool.input.started", ids(json!({ "id": "c", "name": "read" })));
    event(&mut chat, "session.tool.called", ids(json!({ "id": "c", "input": { "path": "/etc/hostname" } })));
    let step = event(&mut chat, "permission.asked", json!({
        "id": "p", "action": "external_directory", "resources": ["/etc/*"], "save": ["*"], "message": "Outside the project",
        "source": { "messageID": "msg_a", "id": "c" },
    }));
    let [ChatEvent::ApprovalRequested { detail, remember, .. }] = &step.events[..] else { panic!("{step:?}") };
    assert_eq!(detail, "Outside the project\n\nexternal_directory: /etc/*\n\npath: /etc/hostname");
    assert_eq!(remember.as_deref(), Some("every use of external_directory (this project)"));
    let step = event(&mut chat, "permission.asked", json!({ "id": "q", "action": "mcp", "resources": ["tool"] }));
    assert!(matches!(&step.events[..], [ChatEvent::ApprovalRequested { detail, .. }] if detail == "mcp: tool"));
}

#[test]
fn a_question_takes_values_lists_and_own_words() {
    let mut chat = working();
    let options = json!([{ "value": "r", "label": "Red" }, { "value": "b", "label": "Blue, dark" }]);
    let form = |id: &str, fields: Value| json!({ "form": { "id": id, "sessionID": OWN, "title": "T", "fields": fields } });
    event(&mut chat, "form.created", form("frm_1", json!([
        { "key": "q0", "title": "One", "type": "string", "options": options },
        { "key": "q1", "description": "Many?", "type": "multiselect", "options": options },
    ])));
    assert!(chat.answer("frm_1", Answer::Allow { remember: false }).is_err());
    assert!(chat.answer("frm_1", Answer::Answers { answers: vec![vec!["Red".into()]] }).is_err());
    let answers = vec![vec!["Red".into()], vec!["Blue, dark".into(), "teal".into()]];
    let step = chat.answer("frm_1", Answer::Answers { answers }).unwrap();
    assert_eq!(step.writes[0]["body"], json!({ "answer": { "q0": "r", "q1": ["b", "teal"] } }));
    event(&mut chat, "form.created", form("frm_2", json!([{ "key": "q0", "type": "string" }])));
    assert_eq!(paths(&chat.answer("frm_2", Answer::Deny).unwrap()), ["DELETE /api/session/ses_own/form/frm_2"]);

    let step = event(&mut chat, "form.created", form("frm_3", json!([{ "key": "u", "type": "external", "url": "https://x" }])));
    assert_eq!(paths(&step), ["DELETE /api/session/ses_own/form/frm_3"]);
    assert!(matches!(&step.events[..], [ChatEvent::Notice { .. }]));
}

#[test]
fn a_saved_conversation_becomes_events() {
    let events = history_events(&[
        json!({ "type": "user", "id": "msg_1", "text": "Hi" }),
        json!({ "type": "synthetic", "id": "msg_2", "text": "internal" }),
        json!({ "type": "assistant", "id": "msg_3", "content": [
            { "type": "reasoning", "text": "hm" }, { "type": "text", "text": "Hello" },
            { "type": "tool", "id": "c1", "name": "shell", "state": { "status": "completed", "input": { "command": "ls" }, "content": [{ "type": "text", "text": "a" }] } },
            { "type": "tool", "id": "c2", "name": "shell", "state": { "status": "error", "input": { "command": "x" }, "error": { "message": "No" } } },
        ] }),
    ]);
    assert_eq!(events[0], ChatEvent::UserMessage { id: "msg_1".into(), text: "Hi".into(), waiting: false });
    assert_eq!(events[1], ChatEvent::Text { id: "msg_3:1".into(), text: "Hello".into() });
    assert!(matches!(&events[2], ChatEvent::ToolStarted { detail, .. } if detail == "ls"));
    assert_eq!(events[3], ChatEvent::ToolEnded { id: "msg_3:c1".into(), output: "a".into(), failed: false });
    assert_eq!(events[5], ChatEvent::ToolEnded { id: "msg_3:c2".into(), output: "No".into(), failed: true });
    assert_eq!(events.len(), 6);
}
