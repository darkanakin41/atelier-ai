use super::*;
use std::sync::mpsc::Receiver;

fn start_args(id: &str, cwd: &std::path::Path) -> ChatStartArgs {
    serde_json::from_value(serde_json::json!({
        "id": id, "sessionId": "00000000-0000-4000-8000-000000000001", "resume": false, "cwd": cwd,
    }))
    .unwrap()
}

fn collector() -> (Emit, Receiver<ChatEvent>) {
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    (Arc::new(move |_, event| { let _ = locked(&tx).send(event); }), rx)
}

fn until(rx: &Receiver<ChatEvent>, limit: u64, found: impl Fn(&ChatEvent) -> bool) -> ChatEvent {
    let deadline = Instant::now() + Duration::from_secs(limit);
    loop {
        let event = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())).expect("event in time");
        if found(&event) {
            return event;
        }
    }
}

#[test]
fn extra_arguments_split_on_spaces_outside_quotes() {
    assert_eq!(split_args(r#" --a  "b c" --d='e f' C:\x "" "#), ["--a", "b c", "--d=e f", r"C:\x", ""]);
    assert!(split_args("  ").is_empty());
}

#[test]
fn launch_arguments_follow_the_options() {
    let mut args = start_args("c", std::path::Path::new("."));
    let plain = claude_args(&args);
    assert!(plain.ends_with(&["--session-id".into(), args.session_id.clone()]));
    assert!(!plain.iter().any(|a| a == "--permission-mode"), "the user's own default mode applies");
    args.resume = true;
    args.model = Some("opus".into());
    args.plan_mode = true;
    args.extra_args = "--add-dir x".into();
    let full = claude_args(&args).join(" ");
    assert!(full.ends_with("--model opus --permission-mode plan --add-dir x") && full.contains("--resume "));
}

#[test]
fn stderr_keeps_the_last_lines() {
    let lines: String = (0..30).map(|i| format!("line {i}\r\n")).collect();
    let tail = stderr_tail(lines.as_bytes());
    assert!(tail.starts_with("line 10\n") && tail.ends_with("line 29"));
}

#[test]
fn commands_for_an_unknown_chat_are_refused() {
    let (emit, _rx) = collector();
    assert!(ChatMap::default().with_session("none", &emit, |c| Ok(c.interrupt())).is_err());
}

#[cfg(unix)]
mod processes {
    use super::*;

    // The launch arguments land in the script's own `$0` and `$@`.
    fn script(body: &str) -> Command {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", body]);
        cmd
    }

    #[test]
    fn a_message_goes_in_and_the_reply_and_exit_come_out() {
        let map = ChatMap::default();
        let (emit, rx) = collector();
        let body = r#"read -r l; echo '{"type":"result","is_error":false}' | cat; case "$l" in *hello*) echo oops >&2; exit 3;; esac"#;
        map.start(start_args("a", &std::env::temp_dir()), script(body), emit.clone()).unwrap();
        // The script never reports the message as started, so the turn stays open.
        map.with_session("a", &emit, |c| Ok(c.send(QueuedMessage { id: "m".into(), text: "hello".into() }, Delivery::Now))).unwrap();
        let exited = until(&rx, 5, |e| matches!(e, ChatEvent::Exited { .. }));
        assert_eq!(exited, ChatEvent::Exited { code: Some(3), message: Some("oops".into()) });
        assert!(map.lock().sessions.is_empty());
    }

    #[test]
    fn a_stop_kills_what_ignores_the_end_of_its_input_and_reports_no_exit() {
        let map = ChatMap::default();
        let (emit, rx) = collector();
        map.start(start_args("b", &std::env::temp_dir()), script("sleep 60"), emit).unwrap();
        let child = map.lock().sessions["b"].child.clone();
        map.stop_all();
        assert!(locked(&child).try_wait().unwrap().is_some());
        assert!(rx.recv_timeout(Duration::from_millis(200)).is_err());
    }

    #[test]
    fn a_stop_that_arrives_first_rejects_the_start() {
        let map = ChatMap::default();
        let (emit, _rx) = collector();
        map.stop("c");
        assert!(map.start(start_args("c", &std::env::temp_dir()), script("cat"), emit).is_err());
        assert!(map.lock().sessions.is_empty());
    }
}

/// Spends a few short turns of the logged-in account:
/// `cargo test --lib live_claude -- --ignored --nocapture`
#[test]
#[ignore]
fn live_claude_answers_asks_stops_and_resumes() {
    let dir = std::env::temp_dir().join(format!("atelier-live-chat-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let claude = || Command::new(local_agent_path("claude").expect("claude installed"));
    let map = ChatMap::default();
    let (emit, rx) = collector();
    let mut n = 0;
    let mut send = |id: &str, text: &str, delivery| {
        n += 1;
        let message = QueuedMessage { id: format!("00000000-0000-4000-8000-{:06}{n:06}", std::process::id() % 1_000_000), text: text.into() };
        map.with_session(id, &emit, |c| Ok(c.send(message, delivery))).unwrap();
    };
    let ended = |e: &ChatEvent| matches!(e, ChatEvent::TurnEnded { .. });
    let session_id = format!("00000000-0000-4000-9000-{:012}", std::process::id());
    let args = |id: &str, resume| ChatStartArgs {
        session_id: session_id.clone(), resume, model: Some("haiku".into()),
        extra_args: "--setting-sources local".into(), ..start_args(id, &dir)
    };

    map.start(args("live", false), claude(), emit.clone()).unwrap();
    send("live", "Remember the word MANGO. Reply only OK.", Delivery::Now);
    println!("turn 1: {:?}", until(&rx, 60, ended));

    send("live", "Run exactly this in one Bash call: `touch yes.txt`. Then reply DONE.", Delivery::Now);
    send("live", "Which word did I ask you to remember? Reply with only it.", Delivery::AfterTurn);
    let ChatEvent::ApprovalRequested { id, detail, remember, .. } = until(&rx, 60, |e| matches!(e, ChatEvent::ApprovalRequested { .. })) else { unreachable!() };
    println!("approval: {detail:?} remember={remember:?}");
    map.with_session("live", &emit, |c| c.answer(&id, Answer::Allow { remember: true })).unwrap();
    println!("turn 2: {:?}", until(&rx, 60, ended));
    assert!(dir.join("yes.txt").exists());
    println!("queued turn: {:?}", until(&rx, 60, |e| matches!(e, ChatEvent::Text { text, .. } if text.contains("MANGO"))));
    until(&rx, 60, ended);

    send("live", "Run exactly the same Bash call again. Then reply DONE.", Delivery::Now);
    let next = until(&rx, 60, |e| matches!(e, ChatEvent::ApprovalRequested { .. } | ChatEvent::TurnEnded { .. }));
    assert!(ended(&next), "the remembered command must not ask again: {next:?}");

    send("live", "Run exactly this in one Bash call: `echo no > no.txt`. If refused, stop.", Delivery::Now);
    until(&rx, 60, |e| matches!(e, ChatEvent::ApprovalRequested { .. }));
    map.with_session("live", &emit, |c| Ok(c.interrupt())).unwrap();
    println!("closed by the stop: {:?}", until(&rx, 20, |e| matches!(e, ChatEvent::RequestClosed { .. })));
    assert!(matches!(until(&rx, 20, ended), ChatEvent::TurnEnded { outcome: super::super::chat_contract::TurnOutcome::Interrupted, .. }));
    assert!(!dir.join("no.txt").exists());

    let started = Instant::now();
    map.stop("live");
    println!("stopped in {:?}", started.elapsed());

    let transcript = find_transcript(&local_projects_dir(None), &session_id).expect("transcript");
    let history = history_events(&std::fs::read_to_string(&transcript).unwrap());
    println!("history: {} events, first {:?}", history.len(), history.first());
    map.start(args("again", true), claude(), emit.clone()).unwrap();
    send("again", "Which word? Reply with only it.", Delivery::Now);
    until(&rx, 60, |e| matches!(e, ChatEvent::Text { text, .. } if text.contains("MANGO")));
    map.stop_all();
    let _ = std::fs::remove_file(transcript);
    let _ = std::fs::remove_dir_all(dir);
}
