use super::*;

#[test]
fn only_a_loopback_address_gets_the_password() {
    assert_eq!(address_in(r#"{"url":"http://127.0.0.1:4096"}"#).as_deref(), Some("http://127.0.0.1:4096"));
    let after_a_prompt = "\u{1b}[5 q{\"url\":\"http://127.0.0.1:4096\"}\u{1b}[0m";
    assert_eq!(address_in(after_a_prompt).as_deref(), Some("http://127.0.0.1:4096"));
    for line in ["Welcome!", r#"{"url":"http://example.com:80"}"#, r#"{"url":"http://127.0.0.1:80@example.com"}"#, r#"{"port":1}"#] {
        assert_eq!(address_in(line), None, "{line}");
    }
}

#[test]
fn a_program_that_is_no_server_says_what_a_chat_needs() {
    let error = Server::connect(&b"Usage: opencode\n"[..], String::new()).err().unwrap();
    assert!(error.contains("OpenCode 2"), "{error}");
}

/// Answers `/slow` only after another request, which so must not wait for it.
#[test]
fn a_slow_request_does_not_hold_up_a_stop() {
    use std::io::Write;
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    thread::spawn(move || {
        let mut slow = None;
        let mut events = Vec::new();
        for stream in listener.incoming().map_while(Result::ok) {
            let mut lines = BufReader::new(stream.try_clone().unwrap()).lines().map_while(Result::ok);
            let first = lines.next().unwrap_or_default();
            lines.take_while(|l| !l.is_empty()).for_each(drop);
            let ok = |mut s: std::net::TcpStream| s.write_all(b"HTTP/1.1 200 OK\r\nconnection: close\r\ncontent-length: 2\r\n\r\n{}").unwrap();
            if first.contains("/api/event") {
                let mut stream = stream;
                stream.write_all(b"HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n").unwrap();
                events.push(stream);
            } else if first.contains("/slow") {
                slow = Some(stream);
            } else {
                ok(stream);
                slow.take().into_iter().for_each(ok);
            }
        }
    });
    let mut child = std::process::Command::new(std::env::current_exe().unwrap())
        .arg("--list")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();
    let server = Server::connect(std::io::Cursor::new(format!("{{\"url\":\"{url}\"}}\n")), "p".into()).unwrap();
    let (requests, written) = mpsc::channel();
    let mut lines = server.run(written, child.stdin.take().unwrap()).unwrap();
    requests.send(json!({ "method": "POST", "path": "/slow", "apart": true }).to_string()).unwrap();
    thread::sleep(Duration::from_millis(200));
    requests.send(json!({ "method": "POST", "path": "/stop" }).to_string()).unwrap();
    // In turn, the stop would never go out, and neither would get an answer.
    let answered = [lines.next().unwrap(), lines.next().unwrap()].map(|l| l.contains("\"status\":200"));
    let _ = child.wait();
    assert_eq!(answered, [true, true]);
}

#[test]
fn passwords_are_long_and_differ() {
    let password = new_password().unwrap();
    assert_eq!(password.len(), 64);
    assert_ne!(password, new_password().unwrap());
}

#[test]
fn a_turn_without_an_end_is_running() {
    assert!(is_running(&json!({ "time": { "busy": 5 } })) && is_running(&json!({ "time": { "busy": 5, "idle": 4 } })));
    assert!(!is_running(&json!({ "time": { "busy": 5, "idle": 6 } })) && !is_running(&json!({ "time": {} })));
}
