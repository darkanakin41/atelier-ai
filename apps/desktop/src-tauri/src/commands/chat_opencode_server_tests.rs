use super::*;

#[test]
fn only_a_loopback_address_gets_the_password() {
    assert_eq!(address_in(r#"{"url":"http://127.0.0.1:4096"}"#).as_deref(), Some("http://127.0.0.1:4096"));
    for line in ["Welcome!", r#"{"url":"http://example.com:80"}"#, r#"{"url":"http://127.0.0.1:80@example.com"}"#, r#"{"port":1}"#] {
        assert_eq!(address_in(line), None, "{line}");
    }
}

#[test]
fn a_program_that_is_no_server_says_what_a_chat_needs() {
    let error = Server::connect(&b"Usage: opencode\n"[..], String::new()).err().unwrap();
    assert!(error.contains("OpenCode 2"), "{error}");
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
