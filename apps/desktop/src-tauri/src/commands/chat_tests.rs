use super::*;
use std::sync::mpsc::Receiver;

fn start_args(id: &str, cwd: &std::path::Path) -> ChatStartArgs {
    serde_json::from_value(serde_json::json!({
        "id": id, "agent": "claude", "sessionId": "00000000-0000-4000-8000-000000000001", "resume": false, "cwd": cwd,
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
fn a_session_id_is_a_plain_word_in_the_form_of_either_agent() {
    assert!(validate_session("ab-12").is_ok() && validate_session("ses_ab12").is_ok());
    for id in ["", "../x", "ses_a/b", "a;b", "ses_a_b"] {
        assert!(validate_session(id).is_err(), "{id}");
    }
}

#[test]
fn stderr_keeps_the_last_lines() {
    let lines: String = (0..30).map(|i| format!("line {i}\r\n")).collect();
    let tail = stderr_tail(format!("{lines}bash: no job control in this shell\n").as_bytes());
    assert!(tail.starts_with("line 10\n") && tail.ends_with("line 29"));
}

#[test]
fn commands_for_an_unknown_chat_are_refused() {
    let (emit, _rx) = collector();
    assert!(ChatMap::default().with_session("none", &emit, |c| Ok(c.interrupt())).is_err());
}

#[test]
fn a_failed_start_names_the_folder_or_the_program_at_fault() {
    let (emit, _rx) = collector();
    let start = |cwd: &std::path::Path| {
        ChatMap::default().start(start_args("d", cwd), Command::new("atelier-no-such-program"), emit.clone()).unwrap_err()
    };
    let missing = std::env::temp_dir().join("atelier-no-such-folder");
    let error = start(&missing);
    assert!(error.contains("does not exist") && error.contains("atelier-no-such-folder"), "{error}");
    assert!(start(&std::env::temp_dir()).starts_with("Couldn't start Claude Code in"));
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
        let body = r#"read -r init; read -r settings; read -r l; echo '{"type":"result","is_error":false}' | cat; case "$l" in *hello*) echo oops >&2; exit 3;; esac"#;
        map.start(start_args("a", &std::env::temp_dir()), script(body), emit.clone()).unwrap();
        // The script never reports the message as started, so the turn stays open.
        map.with_session("a", &emit, |c| Ok(c.send(QueuedMessage { id: "m".into(), text: "hello".into() }, Delivery::Now))).unwrap();
        let exited = until(&rx, 5, |e| matches!(e, ChatEvent::Exited { .. }));
        assert_eq!(exited, ChatEvent::Exited { code: Some(3), message: Some("oops".into()) });
        assert!(map.lock().sessions.is_empty());
    }

    // Plays the host: the same `bash -s` as ssh runs there, and the user's real
    // login shell, with a home where `claude` is a script.
    #[test]
    fn a_remote_start_hands_the_rest_of_stdin_to_claude_in_its_folder() {
        use std::os::unix::fs::PermissionsExt;
        let home = std::env::temp_dir().join(format!("atelier-remote-home-{}", std::process::id()));
        let folder = home.join("it's here");
        std::fs::create_dir_all(&folder).unwrap();
        for rc in [".bash_profile", ".zshrc", ".profile"] {
            std::fs::write(home.join(rc), "read -r stolen; echo 'Welcome!'; export PATH=\"$HOME:$PATH\"\n").unwrap();
        }
        let claude = home.join("claude");
        std::fs::write(&claude, "#!/bin/sh\nread -r init; read -r settings; read -r message\necho \"$PWD|$SECRET|$*|$message\" >&2\n").unwrap();
        std::fs::set_permissions(&claude, std::fs::Permissions::from_mode(0o755)).unwrap();

        let map = ChatMap::default();
        let (emit, rx) = collector();
        let mut args = start_args("r", std::path::Path::new("~/it's here"));
        args.remote_host = Some("host".into());
        args.env = HashMap::from([("SECRET".into(), "a 'b' $c".into()), ("bad-name; x".into(), "1".into())]);
        let mut bash = Command::new("bash");
        bash.args(["--norc", "-s"]).env("HOME", &home).env_remove("ZDOTDIR");
        map.start(args, bash, emit.clone()).unwrap();
        map.with_session("r", &emit, |c| Ok(c.send(QueuedMessage { id: "m".into(), text: "hello".into() }, Delivery::Now))).unwrap();
        let ChatEvent::Exited { message: Some(said), .. } = until(&rx, 10, |e| matches!(e, ChatEvent::Exited { .. })) else { panic!("no output") };
        let _ = std::fs::remove_dir_all(&home);
        assert!(said.contains(&format!("{}|a 'b' $c|-p --input-format stream-json", folder.display())), "{said}");
        assert!(said.contains("\"content\":\"hello\""), "{said}");
        assert!(said.contains(OFFER_BYPASS), "{said}");
    }

    #[test]
    fn a_local_start_uses_the_login_shell_of_a_terminal_pane() {
        use std::os::unix::fs::PermissionsExt;
        let home = std::env::temp_dir().join(format!("atelier-local-home-{}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join(".bash_profile"), "read -r stolen; export TOKEN=secret PATH=\"$HOME:$PATH\"\n").unwrap();
        let claude = home.join("claude");
        std::fs::write(&claude, "#!/bin/sh\nread -r init; read -r settings; read -r message\necho \"$PWD|$TOKEN|$*|$message\" >&2\n").unwrap();
        std::fs::set_permissions(&claude, std::fs::Permissions::from_mode(0o755)).unwrap();
        let map = ChatMap::default();
        let (emit, rx) = collector();
        let args = ChatStartArgs { extra_args: "--add-dir \"it's here\"".into(), ..start_args("l", &home) };
        let mut command = agent_command(&args).unwrap();
        command.env("HOME", &home).env("SHELL", "/bin/bash");
        map.start(args, command, emit.clone()).unwrap();
        map.with_session("l", &emit, |c| Ok(c.send(QueuedMessage { id: "m".into(), text: "hello".into() }, Delivery::Now))).unwrap();
        let ChatEvent::Exited { message: Some(said), .. } = until(&rx, 10, |e| matches!(e, ChatEvent::Exited { .. })) else { panic!("no output") };
        let _ = std::fs::remove_dir_all(&home);
        assert!(said.contains("|secret|-p --input-format stream-json"), "{said}");
        assert!(said.contains("--add-dir it's here") && said.contains("\"content\":\"hello\""), "{said}");
        // SAFETY: geteuid(2) takes nothing and can't fail.
        assert_eq!(said.contains(OFFER_BYPASS), unsafe { libc::geteuid() } != 0, "{said}");
    }

    #[test]
    fn an_opencode_that_cannot_serve_says_why_and_leaves_nothing_behind() {
        use std::os::unix::fs::PermissionsExt;
        let home = std::env::temp_dir().join(format!("atelier-opencode-home-{}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join(".bash_profile"), "echo 'Welcome!'; export PATH=\"$HOME:$PATH\"\n").unwrap();
        let opencode = home.join("opencode");
        std::fs::write(&opencode, "#!/bin/sh\necho \"$*|${#OPENCODE_PASSWORD}|$OPENCODE_SERVER_PASSWORD|\" >&2\n").unwrap();
        std::fs::set_permissions(&opencode, std::fs::Permissions::from_mode(0o755)).unwrap();
        let map = ChatMap::default();
        let (emit, _rx) = collector();
        let args = ChatStartArgs { agent: Agent::OpenCode, ..start_args("o", &home) };
        let mut command = agent_command(&args).unwrap();
        command.env("HOME", &home).env("SHELL", "/bin/bash").env(OLD_PASSWORD_VARIABLE, "old");
        let error = map.start(args, command, emit).unwrap_err();
        let _ = std::fs::remove_dir_all(&home);
        assert!(error.contains("needs OpenCode 2") && error.contains("serve --stdio --hostname 127.0.0.1 --port 0|64||"), "{error}");
        assert!(map.lock().sessions.is_empty());
    }

    /// Starts a program named `pi` that prints `says` once it has its four requests.
    fn start_pi(name: &str, says: &str) -> (ChatMap, Result<Vec<ChatEvent>, String>) {
        use std::os::unix::fs::PermissionsExt;
        let home = std::env::temp_dir().join(format!("atelier-pi-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join(".bash_profile"), "echo 'Welcome!'; export PATH=\"$HOME:$PATH\"\n").unwrap();
        let pi = home.join("pi");
        std::fs::write(&pi, format!("#!/bin/sh\necho \"$*\" >&2\nread a; read b; read c; read d\ncat <<'END'\n{says}\nEND\n")).unwrap();
        std::fs::set_permissions(&pi, std::fs::Permissions::from_mode(0o755)).unwrap();
        let map = ChatMap::default();
        let (emit, _rx) = collector();
        let approvals = write_approvals(&home.join("it's here")).unwrap();
        assert_eq!(std::fs::read_to_string(&approvals).unwrap(), APPROVALS);
        let args = ChatStartArgs { agent: Agent::Pi, approvals, model: Some("p/m".into()), ..start_args("p", &home) };
        let mut command = agent_command(&args).unwrap();
        command.env("HOME", &home).env("SHELL", "/bin/bash");
        let started = map.start(args, command, emit);
        let _ = std::fs::remove_dir_all(&home);
        (map, started)
    }

    const PI_MESSAGES: &str = r#"{"type":"response","command":"get_messages","data":{"messages":[{"role":"user","content":"hi"}]}}"#;

    #[test]
    fn a_pi_that_asks_for_approval_opens_with_its_conversation() {
        let ready = r#"{"type":"extension_ui_request","method":"setStatus","statusKey":"atelier","statusText":"ready"}"#;
        let (map, started) = start_pi("ready", &format!("{ready}\n{PI_MESSAGES}"));
        assert!(matches!(&started.unwrap()[..], [ChatEvent::UserMessage { text, .. }] if text == "hi"));
        map.stop_all();
    }

    #[test]
    fn a_pi_that_would_not_ask_for_approval_is_not_opened() {
        let (map, started) = start_pi("unguarded", PI_MESSAGES);
        let error = started.unwrap_err();
        assert!(error.contains("without Atelier's approval requests"), "{error}");
        assert!(error.contains("it's here/chat_pi_approvals.js --mode rpc --session-id 00000000-0000-4000-8000-000000000001 --model p/m"), "{error}");
        assert!(map.lock().sessions.is_empty());
    }

    #[test]
    fn a_conversation_is_found_in_the_config_folder_of_the_environment() {
        let config = std::env::temp_dir().join(format!("atelier-config-{}", std::process::id()));
        std::fs::create_dir_all(config.join("projects/p")).unwrap();
        let mut args = start_args("h", &config);
        args.env = HashMap::from([("CLAUDE_CONFIG_DIR".into(), config.display().to_string())]);
        assert_eq!(history(&args).unwrap(), None);
        let line = r#"{"type":"user","uuid":"u","message":{"role":"user","content":"Hi"}}"#;
        std::fs::write(config.join(format!("projects/p/{}.jsonl", args.session_id)), line).unwrap();
        let found = history(&args).unwrap();
        let _ = std::fs::remove_dir_all(&config);
        assert_eq!(found, Some(vec![ChatEvent::UserMessage { id: "u".into(), text: "Hi".into(), waiting: false }]));
    }

    #[test]
    fn a_remote_start_in_a_missing_folder_says_so() {
        let (emit, rx) = collector();
        let mut args = start_args("r", std::path::Path::new("/atelier-no-such-folder"));
        args.remote_host = Some("host".into());
        ChatMap::default().start(args, { let mut c = Command::new("bash"); c.args(["--norc", "-s"]); c }, emit).unwrap();
        let ChatEvent::Exited { message: Some(said), .. } = until(&rx, 5, |e| matches!(e, ChatEvent::Exited { .. })) else { panic!("no output") };
        assert!(said.contains("/atelier-no-such-folder"), "{said}");
    }

    #[test]
    fn a_remote_resume_waits_for_the_claude_that_lost_its_connection() {
        let id = format!("atelier-test-{}", std::process::id());
        let config = std::env::temp_dir().join(&id);
        std::fs::create_dir_all(config.join("projects/p")).unwrap();
        std::fs::write(config.join(format!("projects/p/{id}.jsonl")), "before").unwrap();
        let mut old = Command::new("sh").args(["-c", "sleep 1.5; :", "claude", "--resume", &id]).spawn().unwrap();
        let read = |id: &str| {
            let command = remote_history_command(id, config.to_str());
            Command::new("sh").args(["-c", &command]).output().unwrap()
        };
        let started = Instant::now();
        let output = read(&id);
        assert!(started.elapsed() > Duration::from_secs(1), "waits for the old process");
        let _ = old.wait();
        assert_eq!(String::from_utf8_lossy(&output.stdout), "before");
        let none = read("no-such-conversation");
        assert!(none.status.success() && none.stdout.is_empty());
        let _ = std::fs::remove_dir_all(&config);
    }

    // Plays the host, as for Claude above. The first Pi goes on after its connection is gone.
    #[test]
    fn a_remote_pi_gets_the_approvals_and_waits_for_the_one_before() {
        use std::os::unix::fs::PermissionsExt;
        let home = std::env::temp_dir().join(format!("atelier-remote-pi-{}", std::process::id()));
        std::fs::create_dir_all(home.join("work")).unwrap();
        for rc in [".bash_profile", ".zshrc", ".profile"] {
            std::fs::write(home.join(rc), "read -r stolen; echo 'Welcome!'; export PATH=\"$HOME:$PATH\"\n").unwrap();
        }
        let pi = home.join("pi");
        std::fs::write(&pi, "#!/bin/sh\ntrap '' HUP\necho \"$PWD|$*|\" >&2; cmp \"$2\" \"$HOME/expected.js\" >&2 && echo same >&2\nread -r first; echo \"$first\" >&2; sleep 1.5\n").unwrap();
        std::fs::set_permissions(&pi, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::write(home.join("expected.js"), APPROVALS).unwrap();
        let start = || {
            let (emit, _rx) = collector();
            let args = ChatStartArgs { agent: Agent::Pi, remote_host: Some("host".into()), model: Some("p/m".into()), ..start_args("r", std::path::Path::new("~/work")) };
            let mut bash = Command::new("bash");
            bash.args(["--norc", "-s"]).env("HOME", &home).env_remove("ZDOTDIR");
            ChatMap::default().start(args, bash, emit).unwrap_err()
        };
        let started = Instant::now();
        let said = thread::scope(|s| {
            let first = s.spawn(start);
            thread::sleep(Duration::from_millis(700));
            [start(), first.join().unwrap()]
        });
        let _ = std::fs::remove_dir_all(&home);
        assert!(started.elapsed() > Duration::from_secs(3), "one after the other");
        let run = format!("{}/work|--extension {}/.cache/atelier/chat_pi_approvals.js --mode rpc --session-id", home.display(), home.display());
        for said in said {
            assert!(said.contains(&run) && said.contains("--model p/m|\nsame\n{\"type\":\"get_state\"}"), "{said}");
        }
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

fn live_sh(host: Option<&str>, script: &str) -> bool {
    let output = match host {
        Some(host) => ssh_exec_batch(host, script).output(),
        None => Command::new("sh").args(["-c", script]).output(),
    };
    output.unwrap().status.success()
}

/// Spends a few short turns of the logged-in account:
/// `cargo test --lib live_claude -- --ignored --nocapture`
/// With `ATELIER_LIVE_HOST=user@host`, Claude runs on that host.
#[test]
#[ignore]
fn live_claude_answers_asks_stops_and_resumes() {
    let dir = std::env::temp_dir().join(format!("atelier-live-chat-{}", std::process::id()));
    let host = std::env::var("ATELIER_LIVE_HOST").ok();
    let sh = |script: &str| live_sh(host.as_deref(), script);
    let has = |file: &str| sh(&format!("test -e {}/{file}", dir.display()));
    assert!(sh(&format!("mkdir {}", dir.display())));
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
        extra_args: "--setting-sources local".into(), remote_host: host.clone(), ..start_args(id, &dir)
    };

    let start = |args: ChatStartArgs| {
        let command = agent_command(&args).unwrap();
        map.start(args, command, emit.clone()).unwrap();
    };
    let folder = dir.display().to_string();
    let untrusted = |trusted: &[String]| untrusted_folder(host.as_deref(), &folder, None, trusted).unwrap();
    assert_eq!(untrusted(&[]), Some(folder.clone()));
    assert_eq!(untrusted(&[folder.clone()]), None);
    start(args("live", false));
    let options = until(&rx, 60, |e| matches!(e, ChatEvent::Options { .. }));
    assert!(matches!(&options, ChatEvent::Options { models, .. } if models.len() > 2), "{options:?}");
    send("live", "Remember the word MANGO. Reply only OK.", Delivery::Now);
    println!("turn 1: {:?}", until(&rx, 60, ended));

    let set = |setting| map.with_session("live", &emit, |c| Ok(c.set(setting))).unwrap();
    let info = |wanted: &dyn Fn(&ChatEvent) -> bool| println!("{:?}", until(&rx, 10, wanted));
    set(Setting::Effort("low".into()));
    info(&|e| matches!(e, ChatEvent::Info { effort: Some(effort), .. } if effort == "low"));
    set(Setting::Model("sonnet".into()));
    info(&|e| matches!(e, ChatEvent::Info { model: Some(model), .. } if model.contains("sonnet")));
    set(Setting::Model("haiku".into()));
    info(&|e| matches!(e, ChatEvent::Info { model: Some(model), .. } if model.contains("haiku")));
    set(Setting::Mode("bypassPermissions".into()));
    info(&|e| matches!(e, ChatEvent::Info { mode: Some(mode), .. } if mode == "bypassPermissions"));
    send("live", "Run exactly this in one Bash call: `touch bypass.txt`. Then reply DONE.", Delivery::Now);
    let next = until(&rx, 60, |e| matches!(e, ChatEvent::ApprovalRequested { .. } | ChatEvent::TurnEnded { .. }));
    assert!(ended(&next) && has("bypass.txt"), "{next:?}");
    set(Setting::Mode("default".into()));
    info(&|e| matches!(e, ChatEvent::Info { mode: Some(mode), .. } if mode == "default"));

    send("live", "Run exactly this in one Bash call: `touch yes.txt`. Then reply DONE.", Delivery::Now);
    send("live", "Which word did I ask you to remember? Reply with only it.", Delivery::AfterTurn);
    let ChatEvent::ApprovalRequested { id, detail, remember, .. } = until(&rx, 60, |e| matches!(e, ChatEvent::ApprovalRequested { .. })) else { unreachable!() };
    println!("approval: {detail:?} remember={remember:?}");
    map.with_session("live", &emit, |c| c.answer(&id, Answer::Allow { remember: true })).unwrap();
    println!("turn 2: {:?}", until(&rx, 60, ended));
    assert!(has("yes.txt"));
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
    assert!(!has("no.txt"));

    send("live", "Run exactly this in one Bash call: `touch other.txt`. Then reply DONE.", Delivery::Now);
    let next = until(&rx, 60, |e| matches!(e, ChatEvent::ApprovalRequested { .. } | ChatEvent::TurnEnded { .. }));
    assert!(!ended(&next), "Claude did not ask to run the command: {next:?}");
    send("live", "Reply only BANANA.", Delivery::Now);
    map.with_session("live", &emit, |c| Ok(c.interrupt())).unwrap();
    println!("taken back: {:?}", until(&rx, 20, |e| matches!(e, ChatEvent::UserMessageReturned { .. })));
    until(&rx, 20, ended);

    let started = Instant::now();
    map.stop("live");
    println!("stopped in {:?}", started.elapsed());

    let history = history(&args("again", true)).unwrap().unwrap();
    println!("history: {} events, first {:?}", history.len(), history.first());
    start(args("again", true));
    send("again", "Which word? Reply with only it.", Delivery::Now);
    until(&rx, 60, |e| matches!(e, ChatEvent::Text { text, .. } if text.contains("MANGO")));
    map.stop_all();
    sh(&format!("rm -r {}; rm ~/.claude/projects/*/{session_id}.jsonl", dir.display()));
}

/// Spends a few short turns of OpenCode's default model, or of the one in
/// `ATELIER_LIVE_MODEL`: `cargo test --lib live_opencode -- --ignored --nocapture`
#[test]
#[ignore]
fn live_opencode_answers_asks_stops_and_resumes() {
    let dir = std::env::temp_dir().join(format!("atelier-live-opencode-{}", std::process::id()));
    std::fs::create_dir(&dir).unwrap();
    std::fs::write(dir.join("opencode.json"), r#"{"permissions":[{"action":"shell","resource":"*","effect":"ask"}]}"#).unwrap();
    let map = ChatMap::default();
    let (emit, rx) = collector();
    let session_id = format!("ses_{:032x}", std::process::id() as u128 + (1 << 100));
    let start = |id: &str| {
        let args = ChatStartArgs { agent: Agent::OpenCode, session_id: session_id.clone(), ..start_args(id, &dir) };
        let command = agent_command(&args).unwrap();
        let started = Instant::now();
        let history = map.start(args, command, emit.clone()).unwrap();
        println!("started in {:?}, history {}", started.elapsed(), history.len());
        history
    };
    let mut n = 0;
    let mut send = |id: &str, text: &str, delivery| {
        n += 1;
        let message = QueuedMessage { id: format!("00000000-0000-4000-8000-{:06}{n:06}", std::process::id() % 1_000_000), text: text.into() };
        map.with_session(id, &emit, |c| Ok(c.send(message, delivery))).unwrap();
    };
    let ended = |e: &ChatEvent| matches!(e, ChatEvent::TurnEnded { .. });
    let asked = |e: &ChatEvent| matches!(e, ChatEvent::ApprovalRequested { .. });
    let answer = |answer| {
        let ChatEvent::ApprovalRequested { id, detail, .. } = until(&rx, 60, asked) else { unreachable!() };
        println!("approval: {detail:?}");
        map.with_session("live", &emit, |c| c.answer(&id, answer)).unwrap();
    };

    assert!(start("live").is_empty());
    let options = until(&rx, 20, |e| matches!(e, ChatEvent::Options { models, .. } if !models.is_empty()));
    let ChatEvent::Options { modes, .. } = &options else { unreachable!() };
    println!("modes: {:?}", modes.iter().map(|m| &m.name).collect::<Vec<_>>());
    let set = |setting| map.with_session("live", &emit, |c| Ok(c.set(setting))).unwrap();
    if let Ok(model) = std::env::var("ATELIER_LIVE_MODEL") {
        set(Setting::Model(model.clone()));
        until(&rx, 10, |e| matches!(e, ChatEvent::Info { model: Some(m), .. } if *m == model));
    }
    set(Setting::Mode("plan".into()));
    until(&rx, 10, |e| matches!(e, ChatEvent::Info { mode: Some(m), .. } if m == "plan"));
    set(Setting::Mode("build".into()));

    send("live", "Remember the word MANGO. Run exactly this in one shell call: `touch yes.txt`. Then reply DONE.", Delivery::Now);
    send("live", "Which word did I ask you to remember? Reply with only it.", Delivery::AfterTurn);
    answer(Answer::Allow { remember: false });
    until(&rx, 60, ended);
    assert!(dir.join("yes.txt").exists());
    until(&rx, 60, |e| matches!(e, ChatEvent::Text { text, .. } if text.contains("MANGO")));
    until(&rx, 60, ended);

    send("live", "Run exactly this in one shell call: `touch no.txt`. If refused, do not retry and reply only REFUSED.", Delivery::Now);
    answer(Answer::Deny);
    assert!(matches!(until(&rx, 60, ended), ChatEvent::TurnEnded { outcome: super::super::chat_contract::TurnOutcome::Completed, .. }));
    assert!(!dir.join("no.txt").exists());

    send("live", "Run exactly this in one shell call, in the foreground: `sleep 30; touch late.txt`", Delivery::Now);
    answer(Answer::Allow { remember: false });
    thread::sleep(Duration::from_secs(1));
    send("live", "Reply only BANANA.", Delivery::Now);
    map.with_session("live", &emit, |c| Ok(c.interrupt())).unwrap();
    until(&rx, 10, |e| matches!(e, ChatEvent::UserMessageReturned { .. }));
    until(&rx, 10, ended);

    send("live", "/goal clear", Delivery::Now);
    println!("failed command: {:?}", until(&rx, 30, ended));
    send("live", "Call your question tool now: ask me Red or Blue. If it gives no answer, reply only SKIPPED.", Delivery::Now);
    let ChatEvent::QuestionRequested { id, .. } = until(&rx, 60, |e| matches!(e, ChatEvent::QuestionRequested { .. })) else { unreachable!() };
    map.with_session("live", &emit, |c| c.answer(&id, Answer::Deny)).unwrap();
    let after_skip = until(&rx, 60, ended);
    assert!(matches!(after_skip, ChatEvent::TurnEnded { outcome: super::super::chat_contract::TurnOutcome::Completed, .. }), "{after_skip:?}");
    send("live", "Start a general subagent in the background that replies HI. Say STARTED, and once it has reported, say REPORTED.", Delivery::Now);
    let reported = until(&rx, 90, |e| ended(e) || matches!(e, ChatEvent::Text { text, .. } if text.contains("REPORTED")));
    assert!(!ended(&reported), "the turn ended before the report");
    until(&rx, 60, ended);
    send("live", "/compact", Delivery::Now);
    send("live", "/compact", Delivery::Now);
    println!("two summaries: {:?}", until(&rx, 60, ended));

    let stopped = Instant::now();
    map.stop("live");
    println!("stopped in {:?}", stopped.elapsed());
    let history = start("again");
    assert!(history.iter().any(|e| matches!(e, ChatEvent::UserMessage { text, .. } if text.starts_with("Remember"))), "{history:?}");
    send("again", "Which word did I ask you to remember? Reply with only it.", Delivery::Now);
    until(&rx, 60, |e| matches!(e, ChatEvent::Text { text, .. } if text.contains("MANGO")));
    until(&rx, 60, ended);
    map.stop_all();
    assert!(!dir.join("late.txt").exists());

    // A closed terminal leaves its turn to OpenCode's background service.
    let args = ChatStartArgs { agent: Agent::OpenCode, session_id: session_id.clone(), ..start_args("service", &dir) };
    let body = r#"{"text":"Count from 1 to 2000 in words, one per line. Use no tools."}"#;
    let sent = Command::new("opencode").args(["api", "POST", &format!("/api/session/{session_id}/prompt"), "-d", body]).output().unwrap();
    assert!(sent.status.success(), "{sent:?}");
    thread::sleep(Duration::from_secs(1));
    start("service");
    assert_eq!(stop_in_service(&args), Ok(false), "the start has already stopped it");
    send("service", "Which word did I ask you to remember? Reply with only it.", Delivery::Now);
    until(&rx, 60, |e| matches!(e, ChatEvent::Text { text, .. } if text.contains("MANGO")));
    map.stop_all();
    let _ = std::fs::remove_dir_all(&dir);
}

/// Spends a few short turns of Pi's default model, or of the one in
/// `ATELIER_LIVE_MODEL`: `cargo test --lib live_pi -- --ignored --nocapture`
#[test]
#[ignore]
fn live_pi_answers_asks_stops_and_resumes() {
    let dir = std::env::temp_dir().join(format!("atelier-live-pi-{}", std::process::id()));
    let host = std::env::var("ATELIER_LIVE_HOST").ok();
    let sh = |script: &str| live_sh(host.as_deref(), script);
    let has = |file: &str| sh(&format!("test -e {}/{file}", dir.display()));
    assert!(sh(&format!("mkdir {}", dir.display())));
    let approvals = write_approvals(&std::env::temp_dir().join(format!("atelier-live-approvals-{}", std::process::id()))).unwrap();
    let map = ChatMap::default();
    let (emit, rx) = collector();
    let session_id = format!("00000000-0000-4000-8000-{:012}", std::process::id());
    let start = |id: &str| {
        let model = std::env::var("ATELIER_LIVE_MODEL").ok();
        let args = ChatStartArgs { agent: Agent::Pi, session_id: session_id.clone(), approvals: approvals.clone(), model, remote_host: host.clone(), ..start_args(id, &dir) };
        let command = agent_command(&args).unwrap();
        let started = Instant::now();
        let history = map.start(args, command, emit.clone()).unwrap();
        println!("started in {:?}, history {}", started.elapsed(), history.len());
        history
    };
    let mut n = 0;
    let mut send = |id: &str, text: &str, delivery| {
        n += 1;
        map.with_session(id, &emit, |c| Ok(c.send(QueuedMessage { id: format!("m{n}"), text: text.into() }, delivery))).unwrap();
    };
    let ended = |e: &ChatEvent| matches!(e, ChatEvent::TurnEnded { .. });
    let outcome = |wanted| {
        let end = until(&rx, 60, ended);
        assert!(matches!(&end, ChatEvent::TurnEnded { outcome, .. } if *outcome == wanted), "{end:?}");
    };
    use super::super::chat_contract::TurnOutcome::{Completed, Interrupted};
    let answer = |answer| {
        let asked = until(&rx, 60, |e| ended(e) || matches!(e, ChatEvent::ApprovalRequested { .. }));
        let ChatEvent::ApprovalRequested { id, detail, .. } = asked else { panic!("not asked: {asked:?}") };
        println!("approval: {detail:?}");
        map.with_session("live", &emit, |c| c.answer(&id, answer)).unwrap();
    };
    let set = |mode: &str| map.with_session("live", &emit, |c| Ok(c.set(Setting::Mode(mode.into())))).unwrap();

    assert!(start("live").is_empty());
    until(&rx, 5, |e| matches!(e, ChatEvent::Options { models, .. } if !models.is_empty()));
    send("live", "Say HI", Delivery::Now);
    map.with_session("live", &emit, |c| Ok(c.interrupt())).unwrap();
    outcome(Interrupted);

    send("live", "Remember the word MANGO. Run exactly this with the bash tool: `touch yes.txt`. Then reply DONE.", Delivery::Now);
    send("live", "Which word did I ask you to remember? Reply with only it.", Delivery::AfterTurn);
    answer(Answer::Allow { remember: false });
    outcome(Completed);
    assert!(has("yes.txt"));
    until(&rx, 60, |e| matches!(e, ChatEvent::Text { text, .. } if text.contains("MANGO")));
    outcome(Completed);

    send("live", "Run exactly this with the bash tool: `touch no.txt`. If refused, do not retry and reply only REFUSED.", Delivery::Now);
    answer(Answer::Deny);
    outcome(Completed);
    assert!(!has("no.txt"));

    set("acceptEdits");
    send("live", "Create the file edit.txt with the text A, with your write tool only. Then reply DONE.", Delivery::Now);
    outcome(Completed);
    assert!(has("edit.txt"));
    set("bypassPermissions");
    send("live", "Run exactly this with the bash tool: `touch free.txt`. Then reply DONE.", Delivery::Now);
    outcome(Completed);
    assert!(has("free.txt"));
    set("default");

    send("live", "Run exactly this with the bash tool: `sleep 20; touch late.txt`", Delivery::Now);
    answer(Answer::Allow { remember: false });
    thread::sleep(Duration::from_secs(1));
    send("live", "Reply only BANANA.", Delivery::Now);
    // Pi queues a message only after its extensions have seen it.
    thread::sleep(Duration::from_millis(500));
    map.with_session("live", &emit, |c| Ok(c.interrupt())).unwrap();
    until(&rx, 10, |e| matches!(e, ChatEvent::UserMessageReturned { .. }));
    outcome(Interrupted);
    send("live", "Run exactly this with the bash tool: `sleep 21; touch late.txt`", Delivery::Now);
    answer(Answer::Allow { remember: false });
    send("live", "Reply only BANANA.", Delivery::Now);
    map.with_session("live", &emit, |c| Ok(c.interrupt())).unwrap();
    outcome(Interrupted);
    send("live", "/compact", Delivery::Now);
    println!("summary: {:?}", until(&rx, 60, |e| matches!(e, ChatEvent::Notice { .. })));
    until(&rx, 60, ended);

    let stopped = Instant::now();
    map.stop("live");
    println!("stopped in {:?}", stopped.elapsed());
    let history = start("again");
    assert!(!history.is_empty());
    send("again", "Which word did I ask you to remember? Reply with only it.", Delivery::Now);
    until(&rx, 60, |e| matches!(e, ChatEvent::Text { text, .. } if text.contains("MANGO")));
    outcome(Completed);
    send("again", "/new", Delivery::Now);
    until(&rx, 20, |e| matches!(e, ChatEvent::ConversationReset));
    until(&rx, 20, |e| matches!(e, ChatEvent::ConversationStarted { id } if *id != session_id));
    map.stop_all();
    assert!(!has("late.txt"));
    sh(&format!("rm -r {}", dir.display()));
    let _ = std::fs::remove_dir_all(approvals.parent().unwrap());
}
