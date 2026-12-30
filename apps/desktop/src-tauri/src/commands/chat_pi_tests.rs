use super::super::chat_contract::Delivery;
use super::*;

const OWN: &str = "own";

fn message(id: &str, text: &str) -> QueuedMessage {
    QueuedMessage { id: id.into(), text: text.into() }
}

fn line(chat: &mut PiChat, message: Value) -> Step {
    chat.on_line(&message.to_string())
}

fn respond(chat: &mut PiChat, command: &str, id: &str, data: Value) -> Step {
    line(chat, json!({ "type": "response", "command": command, "id": id, "success": true, "data": data }))
}

fn refuse(chat: &mut PiChat, command: &str, id: &str) -> Step {
    line(chat, json!({ "type": "response", "command": command, "id": id, "success": false, "error": "No." }))
}

fn settle(chat: &mut PiChat, aborted: bool) -> Step {
    line(chat, json!({ "type": "agent_settled", "aborted": aborted }))
}

fn reads(chat: &mut PiChat, text: &str) -> Step {
    line(chat, json!({ "type": "message_start", "message": { "role": "user", "content": [{ "type": "text", "text": text }] } }))
}

fn send(chat: &mut PiChat, id: &str, text: &str) -> Step {
    chat.send(message(id, text), Delivery::Now)
}

/// With a turn that has read the message `m1`.
fn working() -> PiChat {
    let mut chat = PiChat::new(OWN, "/work");
    send(&mut chat, "m1", "go");
    respond(&mut chat, "prompt", "m1", json!({ "disposition": "started" }));
    line(&mut chat, json!({ "type": "agent_start" }));
    reads(&mut chat, "go");
    chat
}

fn call(chat: &mut PiChat, tool: &str, input: Value) -> Step {
    line(chat, json!({
        "type": "extension_ui_request", "id": "d", "method": "confirm", "title": TOOL_CALL,
        "message": json!({ "call": "c", "tool": tool, "input": input }).to_string(),
    }))
}

fn runs(chat: &mut PiChat, tool: &str, input: Value) -> bool {
    let step = call(chat, tool, input);
    chat.pending.clear();
    let allowed = step.writes == [json!({ "type": "extension_ui_response", "id": "d", "confirmed": true })];
    assert_eq!(allowed, step.events.is_empty(), "{step:?}");
    allowed
}

fn types(step: &Step) -> Vec<&str> {
    step.writes.iter().map(|w| text_of(w, "type")).collect()
}

fn ended(outcome: TurnOutcome) -> ChatEvent {
    ChatEvent::TurnEnded { outcome, message: None }
}

fn mode(chat: &mut PiChat, mode: &str) {
    chat.set(Setting::Mode(mode.into()));
}

#[test]
fn a_call_asks_with_everything_it_would_run() {
    let mut chat = working();
    let step = call(&mut chat, "bash", json!({ "command": "a\nb", "timeout": 5 }));
    assert!(step.writes.is_empty());
    let [ChatEvent::ApprovalRequested { id, tool, detail, remember, .. }] = &step.events[..] else { panic!("{step:?}") };
    assert_eq!((id.as_str(), tool.as_str(), detail.as_str()), ("d", "bash", "a\nb\ntimeout: 5"));
    assert_eq!(remember.as_deref(), Some("bash(a\nb\ntimeout: 5) (this chat, until it restarts)"));
    let step = chat.answer("d", Answer::Deny).unwrap();
    assert_eq!(step.writes, [json!({ "type": "extension_ui_response", "id": "d", "confirmed": false })]);
    assert_eq!(chat.answer("d", Answer::Allow { remember: false }).unwrap_err(), NOT_WAITING);
}

#[test]
fn a_call_that_cannot_be_read_still_asks() {
    let mut chat = working();
    let step = line(&mut chat, json!({ "type": "extension_ui_request", "id": "d", "method": "confirm", "title": TOOL_CALL, "message": "?" }));
    assert!(matches!(&step.events[..], [ChatEvent::ApprovalRequested { .. }]) && step.writes.is_empty(), "{step:?}");
}

#[test]
fn an_allowed_call_is_remembered_exactly_and_a_new_conversation_forgets_it() {
    let mut chat = working();
    let ls = json!({ "command": "ls" });
    call(&mut chat, "bash", ls.clone());
    chat.answer("d", Answer::Allow { remember: true }).unwrap();
    assert!(runs(&mut chat, "bash", ls.clone()));
    assert!(!runs(&mut chat, "bash", json!({ "command": "ls; rm x" })));
    call(&mut chat, "mcp__docs__find", json!({ "q": "a" }));
    chat.answer("d", Answer::Allow { remember: true }).unwrap();
    assert!(runs(&mut chat, "mcp__docs__find", json!({ "q": "b" })));
    respond(&mut chat, "new_session", "x", json!({ "cancelled": false }));
    assert!(!runs(&mut chat, "bash", ls));
}

#[test]
fn the_mode_decides_which_calls_ask() {
    let folder = std::env::temp_dir().join(format!("atelier-pi-mode-{}", std::process::id()));
    std::fs::create_dir_all(folder.join("src")).unwrap();
    let mut chat = PiChat::new(OWN, folder.to_str().unwrap());
    let edit = json!({ "path": "src/new.rs" });
    let bash = json!({ "command": "ls" });
    assert!(runs(&mut chat, "read", json!({ "path": "/etc/hosts" })));
    assert!(!runs(&mut chat, "edit", edit.clone()) && !runs(&mut chat, "bash", bash.clone()));
    mode(&mut chat, ACCEPT_EDITS);
    assert!(runs(&mut chat, "write", edit) && !runs(&mut chat, "bash", bash.clone()));
    assert!(!runs(&mut chat, "write", json!({ "path": "../out.rs" })) && !runs(&mut chat, "write", json!({})));
    mode(&mut chat, "anything");
    assert_eq!(chat.mode, ACCEPT_EDITS);
    mode(&mut chat, BYPASS);
    assert!(runs(&mut chat, "bash", bash));
    std::fs::remove_dir_all(folder).unwrap();
}

#[test]
fn only_plain_files_inside_the_project_are_edited_without_asking() {
    let root = std::env::temp_dir().join(format!("atelier-pi-paths-{}", std::process::id()));
    let folder = root.join("project");
    std::fs::create_dir_all(folder.join("src")).unwrap();
    std::fs::create_dir_all(folder.join(".git")).unwrap();
    let inside = |path: &str| is_plain_project_file(&folder, path);
    assert!(inside("src/a.rs") && inside("./b.rs") && inside("new/deep/c.rs"));
    assert!(inside(folder.join("src/a.rs").to_str().unwrap()));
    for path in ["", "../a", "src/../../a", "/etc/hosts", "~/a", "@/etc/hosts", "file:///etc/hosts", ".git/hooks/pre-commit", ".env"] {
        assert!(!inside(path), "{path}");
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink(&root, folder.join("out")).unwrap();
        symlink(folder.join(".git"), folder.join("git")).unwrap();
        symlink(root.join("missing"), folder.join("dangling")).unwrap();
        assert!(!inside("out/a") && !inside("git/config") && !inside("dangling"));
    }
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_turn_shows_its_text_tools_and_end() {
    let mut chat = working();
    line(&mut chat, json!({ "type": "message_start", "message": { "role": "assistant", "content": [] } }));
    let update = |event: Value| json!({ "type": "message_update", "assistantMessageEvent": event });
    let delta = line(&mut chat, update(json!({ "type": "text_delta", "contentIndex": 0, "delta": "H" })));
    assert_eq!(delta.events, [ChatEvent::TextDelta { id: "1:0".into(), text: "H".into() }]);
    let text = line(&mut chat, update(json!({ "type": "text_end", "contentIndex": 0, "content": "Hi" })));
    assert_eq!(text.events, [ChatEvent::Text { id: "1:0".into(), text: "Hi".into() }]);
    let started = line(&mut chat, json!({ "type": "tool_execution_start", "toolCallId": "c", "toolName": "bash", "args": { "command": "ls" } }));
    assert!(matches!(&started.events[..], [ChatEvent::ToolStarted { detail, .. }] if detail == "ls"));
    call(&mut chat, "bash", json!({ "command": "ls" }));
    let done = line(&mut chat, json!({ "type": "tool_execution_end", "toolCallId": "c", "isError": true, "result": { "content": [{ "type": "text", "text": "no" }] } }));
    assert_eq!(done.events, [
        ChatEvent::RequestClosed { id: "d".into() },
        ChatEvent::ToolEnded { id: "c".into(), output: "no".into(), failed: true },
    ]);
    assert_eq!(settle(&mut chat, false).events, [ended(TurnOutcome::Completed)]);
}

#[test]
fn a_provider_error_fails_the_turn_and_keeps_the_queue() {
    let mut chat = working();
    chat.send(message("m2", "later"), Delivery::AfterTurn);
    line(&mut chat, json!({ "type": "message_end", "message": { "role": "assistant", "stopReason": "error", "errorMessage": "overloaded" } }));
    let step = settle(&mut chat, false);
    assert_eq!(step.events, [ChatEvent::TurnEnded { outcome: TurnOutcome::Failed, message: Some("overloaded".into()) }]);
    assert!(step.writes.is_empty());
}

#[test]
fn the_queue_goes_on_after_a_completed_turn() {
    let mut chat = working();
    chat.send(message("m2", "later"), Delivery::AfterTurn);
    let step = settle(&mut chat, false);
    assert_eq!(step.writes, [json!({ "id": "m2", "type": "prompt", "message": "later", "streamingBehavior": "steer" })]);
}

#[test]
fn a_message_is_read_by_its_text_or_in_order() {
    let mut chat = working();
    send(&mut chat, "m2", "/skill:x");
    send(&mut chat, "m3", "plain");
    assert_eq!(reads(&mut chat, "plain").events, [ChatEvent::UserMessageRead { id: "m3".into() }]);
    assert_eq!(reads(&mut chat, "the skill's text").events, [ChatEvent::UserMessageRead { id: "m2".into() }]);
    assert!(reads(&mut chat, "from an extension").events.is_empty());
}

#[test]
fn a_message_sent_as_the_turn_ends_keeps_the_chat_working() {
    let mut chat = working();
    send(&mut chat, "m2", "more");
    assert!(settle(&mut chat, false).events.is_empty());
    respond(&mut chat, "prompt", "m2", json!({ "disposition": "started" }));
    line(&mut chat, json!({ "type": "agent_start" }));
    reads(&mut chat, "more");
    assert_eq!(settle(&mut chat, false).events, [ended(TurnOutcome::Completed)]);
}

#[test]
fn a_stop_takes_back_what_pi_has_not_read() {
    let mut chat = working();
    send(&mut chat, "m2", "more");
    respond(&mut chat, "prompt", "m2", json!({ "disposition": "queued" }));
    assert_eq!(types(&chat.interrupt()), ["clear_queue", "abort"]);
    let step = settle(&mut chat, true);
    assert_eq!(step.events[0], ChatEvent::UserMessageReturned { id: "m2".into() });
    assert_eq!(step.events.last(), Some(&ended(TurnOutcome::Interrupted)));
    assert!(respond(&mut chat, "abort", "", Value::Null).events.is_empty());
    assert!(chat.interrupt().writes.is_empty(), "nothing runs");
}

#[test]
fn a_stop_before_the_turn_starts_is_sent_again() {
    let mut chat = PiChat::new(OWN, "/work");
    send(&mut chat, "m1", "go");
    chat.interrupt();
    assert!(respond(&mut chat, "abort", "", Value::Null).events.is_empty(), "the message is still on its way");
    respond(&mut chat, "prompt", "m1", json!({ "disposition": "started" }));
    assert_eq!(types(&line(&mut chat, json!({ "type": "agent_start" }))), ["abort"]);
    reads(&mut chat, "go");
    assert_eq!(settle(&mut chat, true).events, [ended(TurnOutcome::Interrupted)]);
}

#[test]
fn a_message_after_a_stop_is_not_stopped() {
    let mut chat = working();
    chat.interrupt();
    send(&mut chat, "m2", "instead");
    assert!(settle(&mut chat, true).events.is_empty());
    respond(&mut chat, "prompt", "m2", json!({ "disposition": "started" }));
    assert!(line(&mut chat, json!({ "type": "agent_start" })).writes.is_empty());
    reads(&mut chat, "instead");
    assert_eq!(settle(&mut chat, false).events, [ended(TurnOutcome::Completed)]);
}

#[test]
fn a_refused_message_returns_and_a_handled_one_ends_its_turn() {
    let mut chat = PiChat::new(OWN, "/work");
    send(&mut chat, "m1", "go");
    let step = refuse(&mut chat, "prompt", "m1");
    assert_eq!(step.events[0], ChatEvent::UserMessageReturned { id: "m1".into() });
    assert_eq!(step.events.last(), Some(&ChatEvent::TurnEnded { outcome: TurnOutcome::Failed, message: Some("No.".into()) }));
    let mut chat = PiChat::new(OWN, "/work");
    send(&mut chat, "m1", "/status");
    let step = respond(&mut chat, "prompt", "m1", json!({ "disposition": "handled" }));
    assert_eq!(step.events, [ChatEvent::UserMessageRead { id: "m1".into() }, ended(TurnOutcome::Completed)]);
}

#[test]
fn commands_that_would_stop_a_turn_wait_for_its_end() {
    let mut chat = working();
    let step = send(&mut chat, "m2", "/compact the API");
    assert!(step.writes.is_empty() && matches!(&step.events[..], [ChatEvent::Queue { items }] if items.len() == 1));
    let step = chat.send_queued("m2");
    assert!(step.writes.is_empty() && matches!(&step.events[..], [ChatEvent::Notice { .. }]));
    let step = settle(&mut chat, false);
    assert_eq!(step.writes, [json!({ "id": "m2", "type": "compact", "customInstructions": "the API" })]);
    let step = refuse(&mut chat, "compact", "m2");
    assert_eq!(step.events[1..], [ChatEvent::Notice { text: "No.".into() }, ended(TurnOutcome::Completed)]);
    assert_eq!(types(&send(&mut chat, "m3", "/compaction is what?")), ["prompt"]);
}

#[test]
fn a_new_conversation_tells_its_id() {
    let mut chat = PiChat::new(OWN, "/work");
    assert_eq!(types(&send(&mut chat, "m1", "/new")), ["new_session"]);
    let step = respond(&mut chat, "new_session", "m1", json!({ "cancelled": false }));
    assert_eq!(step.events, [ChatEvent::UserMessageRead { id: "m1".into() }, ChatEvent::ConversationReset, ended(TurnOutcome::Completed)]);
    assert_eq!(types(&step), ["get_state"]);
    let state = json!({ "sessionId": "next", "model": { "provider": "p", "id": "a/b" }, "thinkingLevel": "low" });
    let step = respond(&mut chat, "get_state", "", state.clone());
    assert_eq!(step.events, [
        ChatEvent::ConversationStarted { id: "next".into() },
        ChatEvent::Info { model: Some("p/a/b".into()), mode: None, effort: Some("low".into()) },
    ]);
    assert_eq!(respond(&mut chat, "get_state", "", state).events.len(), 1);
    send(&mut chat, "m2", "/clear");
    let step = respond(&mut chat, "new_session", "m2", json!({ "cancelled": true }));
    assert!(!step.events.contains(&ChatEvent::ConversationReset));
}

#[test]
fn model_and_effort_change_when_pi_took_them() {
    let mut chat = PiChat::new(OWN, "/work");
    respond(&mut chat, "get_state", "", json!({ "sessionId": OWN, "model": { "provider": "p", "id": "a/b" } }));
    let models = json!({ "models": [{ "provider": "p", "id": "a/b", "name": "B" }, { "provider": "q", "id": "c", "name": "C" }] });
    respond(&mut chat, "get_available_models", "", models);
    let step = respond(&mut chat, "get_available_thinking_levels", "", json!({ "levels": ["off", "high"] }));
    let [ChatEvent::Options { modes, models }] = &step.events[..] else { panic!("{step:?}") };
    assert_eq!(modes.len(), 3);
    assert_eq!(models.iter().map(|m| (m.choice.value.as_str(), m.efforts.len())).collect::<Vec<_>>(), [("p/a/b", 2), ("q/c", 0)]);
    assert_eq!(chat.set(Setting::Model("p/a/b".into())).writes, [json!({ "type": "set_model", "provider": "p", "modelId": "a/b" })]);
    assert!(chat.set(Setting::Model("x/y".into())).writes.is_empty());
    let step = respond(&mut chat, "set_model", "", json!({ "provider": "q", "id": "c" }));
    assert_eq!(step.events, [ChatEvent::SettingChanged { setting: Setting::Model("q/c".into()) }]);
    assert_eq!(chat.set(Setting::Effort("high".into())).writes, [json!({ "id": "high", "type": "set_thinking_level", "level": "high" })]);
    let step = respond(&mut chat, "set_thinking_level", "high", Value::Null);
    assert_eq!(step.events, [ChatEvent::SettingChanged { setting: Setting::Effort("high".into()) }]);
    assert_eq!(refuse(&mut chat, "set_model", "").events, [ChatEvent::Notice { text: "No.".into() }]);
}

#[test]
fn the_dialogs_of_other_extensions_become_questions() {
    let mut chat = working();
    let mut ask = |method: &str, more: Value, answer: Answer| {
        let mut request = json!({ "type": "extension_ui_request", "id": "x", "method": method, "title": "Which?" });
        request.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        let step = line(&mut chat, request);
        let [ChatEvent::QuestionRequested { intro: Some(_), questions, .. }] = &step.events[..] else { panic!("{step:?}") };
        let shown = (questions[0].options.len(), questions[0].custom);
        let mut write = chat.answer("x", answer).unwrap().writes.remove(0);
        write.as_object_mut().unwrap().retain(|key, _| key != "type" && key != "id");
        (shown, write)
    };
    let said = |text: &str| Answer::Answers { answers: vec![vec![text.into()]] };
    assert_eq!(ask("confirm", json!({}), said("Yes")), ((2, false), json!({ "confirmed": true })));
    assert_eq!(ask("confirm", json!({}), said("No")), ((2, false), json!({ "confirmed": false })));
    assert_eq!(ask("select", json!({ "options": ["A", "B", "C"] }), said("B")), ((3, false), json!({ "value": "B" })));
    assert_eq!(ask("input", json!({ "placeholder": "p" }), said("me")), ((0, true), json!({ "value": "me" })));
    assert_eq!(ask("editor", json!({}), Answer::Deny), ((0, true), json!({ "cancelled": true })));
}

#[test]
fn the_end_of_a_turn_cancels_a_dialog_that_still_waits() {
    let mut chat = working();
    line(&mut chat, json!({ "type": "extension_ui_request", "id": "x", "method": "input", "title": "Name?" }));
    let step = settle(&mut chat, true);
    assert_eq!(step.writes, [json!({ "type": "extension_ui_response", "id": "x", "cancelled": true })]);
    assert_eq!(step.events[0], ChatEvent::RequestClosed { id: "x".into() });
}

#[test]
fn opening_cancels_dialogs_and_returns_the_conversation() {
    let messages = json!([
        { "role": "system", "content": "" },
        { "role": "user", "content": [{ "type": "text", "text": "hi" }] },
        { "role": "assistant", "content": [{ "type": "thinking", "thinking": "?" }, { "type": "text", "text": "yo" }, { "type": "toolCall", "id": "c", "name": "bash", "arguments": { "command": "ls" } }] },
        { "role": "toolResult", "toolCallId": "c", "content": [{ "type": "text", "text": "a" }], "isError": false },
    ]);
    let lines = [
        "Welcome!".to_string(),
        json!({ "type": "extension_ui_request", "method": "setStatus", "statusKey": STATUS_KEY }).to_string(),
        json!({ "type": "extension_ui_request", "id": "x", "method": "confirm", "title": "Trust?" }).to_string(),
        json!({ "type": "extension_ui_request", "method": "notify", "message": "hello", "notifyType": "info" }).to_string(),
        json!({ "type": "extension_ui_request", "method": "notify", "message": "careful", "notifyType": "warning" }).to_string(),
        json!({ "type": "response", "command": "get_messages", "success": true, "data": { "messages": messages } }).to_string(),
    ];
    let mut writes = Vec::new();
    let mut chat = PiChat::new(OWN, "/work");
    let (step, history) = chat.open(&mut lines.into_iter(), |w| writes.push(w)).unwrap();
    assert_eq!(writes.last(), Some(&json!({ "type": "extension_ui_response", "id": "x", "cancelled": true })));
    assert_eq!(step.events, [ChatEvent::Notice { text: "careful".into() }, ChatEvent::Info { model: None, mode: Some(ASK.into()), effort: None }]);
    assert_eq!(history.len(), 4);
    assert_eq!(history[1], ChatEvent::Text { id: "h2:1".into(), text: "yo".into() });
    assert_eq!(history[3], ChatEvent::ToolEnded { id: "c".into(), output: "a".into(), failed: false });
}
