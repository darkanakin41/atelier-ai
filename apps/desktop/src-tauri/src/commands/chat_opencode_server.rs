//! The connection to a chat's own `opencode serve`. The server speaks HTTP on a
//! loopback port that it picks, and ends when its stdin closes.
use super::chat_agent::text_of;
use super::chat_opencode::RESPONSE;
use reqwest::blocking::Client;
use reqwest::Method;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read};
use std::process::ChildStdin;
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

pub(super) const SERVE_ARGS: [&str; 6] = ["serve", "--stdio", "--hostname", "127.0.0.1", "--port", "0"];
pub(super) const PASSWORD_VARIABLE: &str = "OPENCODE_PASSWORD";
/// The password that OpenCode 1 used, which the user's environment can still set.
pub(super) const OLD_PASSWORD_VARIABLE: &str = "OPENCODE_SERVER_PASSWORD";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
const HISTORY_MESSAGES: u32 = 200;
/// How long a turn that was stopped in another OpenCode takes to be saved.
const SAVE_WAITS: u32 = 20;

pub(super) fn new_password() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// Only an address of this machine gets the password: a shell's startup files
/// can print before the server does.
fn address_in(line: &str) -> Option<String> {
    let url = serde_json::from_str::<Value>(line).ok()?["url"].as_str()?.to_string();
    let port = url.strip_prefix("http://127.0.0.1:")?;
    port.parse::<u16>().is_ok().then_some(url)
}

/// A turn started and did not end, in any OpenCode on this machine.
fn is_running(session: &Value) -> bool {
    let time = |key: &str| session["time"][key].as_u64().unwrap_or_default();
    time("busy") > time("idle")
}

pub(super) struct Server {
    client: Client,
    url: String,
    password: String,
}

pub(super) struct Conversation {
    pub session: Value,
    /// Oldest first, empty for a new one.
    pub messages: Vec<Value>,
}

impl Server {
    /// Waits for the server to say where it listens.
    pub fn connect(stdout: impl Read + Send + 'static, password: String) -> Result<Self, String> {
        let mut lines = BufReader::new(stdout).split(b'\n').map_while(Result::ok);
        let url = lines
            .find_map(|line| address_in(&String::from_utf8_lossy(&line)))
            .ok_or("OpenCode did not start as a server. A chat needs OpenCode 2 or later.")?;
        // A full pipe would block the server.
        thread::spawn(move || lines.for_each(drop));
        // The event stream has no end, so there is no timeout for every request.
        let client = Client::builder().no_proxy().timeout(None).build().map_err(|e| e.to_string())?;
        Ok(Self { client, url, password })
    }

    fn request(&self, method: &str, path: &str, directory: Option<&str>, body: &Value) -> Result<(u16, Value), String> {
        let method = Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
        let mut request = self
            .client
            .request(method, format!("{}{path}", self.url))
            .basic_auth("opencode", Some(&self.password))
            .timeout(REQUEST_TIMEOUT);
        if let Some(directory) = directory {
            request = request.query(&[("location[directory]", directory)]);
        }
        if !body.is_null() {
            request = request.json(body);
        }
        let response = request.send().map_err(|e| e.to_string())?;
        let status = response.status().as_u16();
        let text = response.text().map_err(|e| e.to_string())?;
        Ok((status, serde_json::from_str(&text).unwrap_or_default()))
    }

    fn expect(&self, method: &str, path: &str, body: &Value) -> Result<Value, String> {
        match self.request(method, path, None, body)? {
            (200..=299, mut found) => Ok(found["data"].take()),
            (status, error) => Err(format!("OpenCode answered {status}: {}", text_of(&error, "message"))),
        }
    }

    /// Opens the conversation `id`, or starts it in `directory`. A closed terminal
    /// leaves its turn to OpenCode's background service: `stop_elsewhere` ends it
    /// there, and says whether there was one.
    pub fn open(&self, id: &str, directory: &str, stop_elsewhere: impl FnOnce() -> bool) -> Result<Conversation, String> {
        let path = format!("/api/session/{id}");
        let (status, mut found) = self.request("GET", &path, None, &Value::Null)?;
        if status == 404 {
            let session = self.expect("POST", "/api/session", &json!({ "id": id, "location": { "directory": directory } }))?;
            return Ok(Conversation { session, messages: Vec::new() });
        }
        if status != 200 {
            return Err(format!("OpenCode answered {status}: {}", text_of(&found, "message")));
        }
        let mut session = found["data"].take();
        if is_running(&session) && stop_elsewhere() {
            for _ in 0..SAVE_WAITS {
                session = self.expect("GET", &path, &Value::Null)?;
                if !is_running(&session) {
                    break;
                }
                thread::sleep(Duration::from_millis(100));
            }
        }
        let newest = self.expect("GET", &format!("{path}/message?order=desc&limit={HISTORY_MESSAGES}"), &Value::Null)?;
        let messages = newest.as_array().into_iter().flatten().rev().cloned().collect();
        Ok(Conversation { session, messages })
    }

    /// Sends each request of `requests` in turn. The result holds the server's
    /// events and its responses, and ends with the event stream. The server ends
    /// when `requests` does.
    pub fn run(self, requests: mpsc::Receiver<String>, stdin: ChildStdin) -> Result<impl Iterator<Item = String>, String> {
        let events = self
            .client
            .get(format!("{}/api/event", self.url))
            .basic_auth("opencode", Some(&self.password))
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|e| e.to_string())?;
        let stdin = Arc::new(Mutex::new(Some(stdin)));
        let close = move || drop(stdin.lock().unwrap_or_else(|e| e.into_inner()).take());
        let (output, lines) = mpsc::channel::<Option<String>>();

        let (event_output, close_at_end) = (output.clone(), close.clone());
        thread::spawn(move || {
            for line in BufReader::new(events).split(b'\n').map_while(Result::ok) {
                let line = String::from_utf8_lossy(&line);
                if let Some(event) = line.strip_prefix("data:") {
                    let _ = event_output.send(Some(event.trim().to_string()));
                }
            }
            let _ = event_output.send(None);
            close_at_end();
        });
        thread::spawn(move || {
            for line in requests {
                let request: Value = serde_json::from_str(&line).unwrap_or_default();
                let result = self.request(text_of(&request, "method"), text_of(&request, "path"), request["directory"].as_str(), &request["body"]);
                let (status, body) = result.unwrap_or_else(|e| (0, json!({ "message": e })));
                let response = json!({ "type": RESPONSE, "request": request, "status": status, "body": body });
                let _ = output.send(Some(response.to_string()));
            }
            close();
        });
        Ok(lines.into_iter().map_while(|line| line))
    }
}

#[cfg(test)]
#[path = "chat_opencode_server_tests.rs"]
mod tests;
