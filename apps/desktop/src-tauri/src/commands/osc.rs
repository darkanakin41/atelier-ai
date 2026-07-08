// Byte-level scanner for OSC (Operating System Command) escape sequences
// riding the PTY output stream. Two markers are recognized:
//
// - OSC 7  (`ESC ] 7 ; file://host/path BEL|ST`) — the shell's live working
//   directory, emitted by the wrapper prologue we inject in `agents.ts` (and
//   by shell integrations generally, e.g. VTE-based terminals).
// - OSC 777 (`ESC ] 777 ; ready BEL|ST`) — a private, unambiguous "shell is
//   ready for input" marker. We use 777 rather than the more common OSC 133
//   prompt-boundary convention because 133 is already emitted by some shells'
//   own integrations (starship, bash-preexec) for purposes we don't control;
//   a private sequence number can't collide with a real shell's own markers
//   and keeps the payload entirely ours to define.
//
// The scanner is a small state machine that persists across calls so a
// marker split across two PTY read chunks (a real possibility — reads are
// 4KB and escape sequences are a handful of bytes) is still detected: the
// partial-sequence state (and any buffered payload bytes) carries over from
// one `scan` call to the next instead of resetting.
use std::mem;

// Real OSC 7/777 payloads are well under this (a path plus a `file://host/`
// prefix). A process that opens `ESC ]` and never sends a terminator (BEL or
// ST) would otherwise grow `payload` for the life of the session — cap it and
// abandon the sequence instead, so a hostile or buggy process on the other
// end of the PTY (most reachable over SSH) can't turn this into an unbounded
// memory sink.
const MAX_OSC_PAYLOAD_LEN: usize = 4096;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OscEvent {
    Cwd(String),
    Ready,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    Normal,
    Esc,
    Osc,
    // Inside an OSC payload, just saw an ESC that might be starting the
    // `ESC \` (ST) terminator.
    OscEsc,
}

pub struct OscScanner {
    state: State,
    payload: Vec<u8>,
    is_remote: bool,
    ready_emitted: bool,
}

impl OscScanner {
    pub fn new(is_remote: bool) -> Self {
        Self {
            state: State::Normal,
            payload: Vec::new(),
            is_remote,
            ready_emitted: false,
        }
    }

    pub fn scan(&mut self, bytes: &[u8]) -> Vec<OscEvent> {
        let mut events = Vec::new();
        for &b in bytes {
            match self.state {
                State::Normal => {
                    if b == 0x1b {
                        self.state = State::Esc;
                    }
                }
                State::Esc => {
                    if b == b']' {
                        self.payload.clear();
                        self.state = State::Osc;
                    } else if b != 0x1b {
                        self.state = State::Normal;
                    }
                    // Another ESC: stay in Esc and wait for the next byte.
                }
                State::Osc => match b {
                    0x07 => {
                        self.finish_payload(&mut events);
                        self.state = State::Normal;
                    }
                    0x1b => self.state = State::OscEsc,
                    _ => self.push_payload_byte(b),
                },
                // The ESC that put us here turned out not to be a real ST in
                // every branch except `\\`, so it's discarded (not written to
                // `payload`) rather than reinserted — this is malformed input
                // (a literal ESC can't appear inside a real OSC payload), so
                // there's no "correct" reconstruction to preserve.
                State::OscEsc => match b {
                    b'\\' => {
                        // Valid ST (ESC \) terminator.
                        self.finish_payload(&mut events);
                        self.state = State::Normal;
                    }
                    0x1b => {
                        // Another ESC: still not a terminator, but this new one
                        // might be — stay in OscEsc rather than falling through
                        // to Osc, or a `ESC ESC \` run would lose the ST.
                    }
                    0x07 => {
                        self.finish_payload(&mut events);
                        self.state = State::Normal;
                    }
                    b']' => {
                        // Starts a fresh OSC sequence.
                        self.payload.clear();
                        self.state = State::Osc;
                    }
                    _ => {
                        self.push_payload_byte(b);
                        self.state = State::Osc;
                    }
                },
            }
        }
        events
    }

    // Appends a byte to the in-progress OSC payload, abandoning the sequence
    // (dropping the buffer, returning to Normal) once it exceeds
    // MAX_OSC_PAYLOAD_LEN instead of growing without bound.
    fn push_payload_byte(&mut self, b: u8) {
        if self.payload.len() >= MAX_OSC_PAYLOAD_LEN {
            self.payload.clear();
            self.state = State::Normal;
            return;
        }
        self.payload.push(b);
    }

    fn finish_payload(&mut self, events: &mut Vec<OscEvent>) {
        let payload = mem::take(&mut self.payload);
        if let Ok(text) = String::from_utf8(payload) {
            if let Some(rest) = text.strip_prefix("7;") {
                if let Some(cwd) = parse_osc7(rest, self.is_remote) {
                    events.push(OscEvent::Cwd(cwd));
                }
            } else if text.starts_with("777;ready") && !self.ready_emitted {
                self.ready_emitted = true;
                events.push(OscEvent::Ready);
            }
        }
    }
}

// Parses an OSC 7 payload of the form `file://host/path`. `is_remote`
// disambiguates hosts we can't resolve locally: a POSIX shell over SSH
// commonly stamps its own hostname into OSC 7 even for an ordinary local
// path, so remote sessions treat the host as informational and keep the
// path as-is. A local (Windows) session instead uses the path shape itself:
// a leading `/<drive-letter>:` is a local drive path (strip the slash,
// normalize to backslashes); anything else with a non-empty host is a UNC
// path (`\\host\path`).
fn parse_osc7(payload: &str, is_remote: bool) -> Option<String> {
    let rest = payload.strip_prefix("file://")?;
    let (host, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, ""),
    };
    if path.is_empty() {
        return None;
    }
    let host = percent_decode(host);
    let path = percent_decode(path);

    let is_drive_path = {
        let bytes = path.as_bytes();
        bytes.len() >= 3
            && bytes[0] == b'/'
            && bytes[1].is_ascii_alphabetic()
            && bytes[2] == b':'
    };

    if is_drive_path {
        return Some(path[1..].replace('/', "\\"));
    }

    if is_remote || host.is_empty() || host.eq_ignore_ascii_case("localhost") {
        return Some(path);
    }

    Some(format!("\\\\{}{}", host, path.replace('/', "\\")))
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(byte) = u8::from_str_radix(hex, 16) {
                    out.push(byte);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn osc(payload: &str) -> Vec<u8> {
        let mut out = vec![0x1b, b']'];
        out.extend_from_slice(payload.as_bytes());
        out.push(0x07);
        out
    }

    #[test]
    fn detects_osc7_posix_path_in_one_chunk() {
        let mut scanner = OscScanner::new(true);
        let events = scanner.scan(&osc("7;file://myhost/home/user/project"));
        assert_eq!(events, vec![OscEvent::Cwd("/home/user/project".to_string())]);
    }

    #[test]
    fn detects_osc7_windows_drive_path() {
        let mut scanner = OscScanner::new(false);
        let events = scanner.scan(&osc("7;file://DESKTOP-ABC/C:/Users/foo/project"));
        assert_eq!(events, vec![OscEvent::Cwd("C:\\Users\\foo\\project".to_string())]);
    }

    #[test]
    fn detects_osc7_unc_path_when_local_and_no_drive_letter() {
        let mut scanner = OscScanner::new(false);
        let events = scanner.scan(&osc("7;file://fileserver/share/dir"));
        assert_eq!(events, vec![OscEvent::Cwd("\\\\fileserver\\share\\dir".to_string())]);
    }

    #[test]
    fn detects_osc7_empty_host_local_path() {
        let mut scanner = OscScanner::new(false);
        let events = scanner.scan(&osc("7;file:///C:/Users/foo"));
        assert_eq!(events, vec![OscEvent::Cwd("C:\\Users\\foo".to_string())]);
    }

    #[test]
    fn decodes_percent_encoded_spaces() {
        let mut scanner = OscScanner::new(true);
        let events = scanner.scan(&osc("7;file://host/home/user/my%20project"));
        assert_eq!(events, vec![OscEvent::Cwd("/home/user/my project".to_string())]);
    }

    #[test]
    fn detects_osc777_ready_marker() {
        let mut scanner = OscScanner::new(false);
        let events = scanner.scan(&osc("777;ready"));
        assert_eq!(events, vec![OscEvent::Ready]);
    }

    #[test]
    fn ready_marker_fires_only_once() {
        let mut scanner = OscScanner::new(false);
        let first = scanner.scan(&osc("777;ready"));
        let second = scanner.scan(&osc("777;ready"));
        assert_eq!(first, vec![OscEvent::Ready]);
        assert_eq!(second, vec![]);
    }

    #[test]
    fn marker_split_across_two_chunks_mid_payload() {
        let mut scanner = OscScanner::new(false);
        let full = osc("777;ready");
        let (a, b) = full.split_at(5);
        let mut events = scanner.scan(a);
        events.extend(scanner.scan(b));
        assert_eq!(events, vec![OscEvent::Ready]);
    }

    #[test]
    fn marker_split_mid_escape_introducer() {
        // Split right between ESC and ']'.
        let mut scanner = OscScanner::new(false);
        let full = osc("777;ready");
        let (a, b) = full.split_at(1);
        let mut events = scanner.scan(a);
        events.extend(scanner.scan(b));
        assert_eq!(events, vec![OscEvent::Ready]);
    }

    #[test]
    fn marker_split_at_terminator_st_form() {
        // ST terminator (ESC \) split between the ESC and the backslash.
        let mut scanner = OscScanner::new(true);
        let mut full = vec![0x1b, b']'];
        full.extend_from_slice(b"7;file://host/tmp");
        full.push(0x1b);
        full.push(b'\\');
        let (a, b) = full.split_at(full.len() - 1);
        let mut events = scanner.scan(a);
        events.extend(scanner.scan(b));
        assert_eq!(events, vec![OscEvent::Cwd("/tmp".to_string())]);
    }

    #[test]
    fn marker_split_across_three_chunks() {
        let mut scanner = OscScanner::new(true);
        let full = osc("7;file://host/var/log");
        let mut events = Vec::new();
        for chunk in full.chunks(3) {
            events.extend(scanner.scan(chunk));
        }
        assert_eq!(events, vec![OscEvent::Cwd("/var/log".to_string())]);
    }

    #[test]
    fn non_osc_bytes_pass_through_without_events() {
        let mut scanner = OscScanner::new(false);
        let events = scanner.scan(b"hello world\r\n\x1b[31mred\x1b[0m");
        assert_eq!(events, vec![]);
    }

    #[test]
    fn unrelated_osc_sequence_is_ignored() {
        let mut scanner = OscScanner::new(false);
        // OSC 0 (set window title) — not one of ours.
        let events = scanner.scan(&osc("0;my title"));
        assert_eq!(events, vec![]);
    }

    #[test]
    fn scanner_recovers_after_a_bogus_st_and_resumes_scanning() {
        let mut scanner = OscScanner::new(false);
        // ESC ESC ] is not a valid ST but must not wedge the state machine —
        // a later, well-formed marker should still be found.
        let mut bytes = vec![0x1b, 0x1b];
        bytes.extend_from_slice(&osc("777;ready"));
        let events = scanner.scan(&bytes);
        assert_eq!(events, vec![OscEvent::Ready]);
    }

    #[test]
    fn cwd_updates_across_multiple_markers() {
        let mut scanner = OscScanner::new(true);
        let mut events = scanner.scan(&osc("7;file://host/a"));
        events.extend(scanner.scan(&osc("7;file://host/b")));
        assert_eq!(
            events,
            vec![
                OscEvent::Cwd("/a".to_string()),
                OscEvent::Cwd("/b".to_string())
            ]
        );
    }

    #[test]
    fn a_runaway_unterminated_osc_sequence_is_abandoned_not_buffered_forever() {
        let mut scanner = OscScanner::new(false);
        let mut bytes = vec![0x1b, b']'];
        // No BEL/ST ever arrives — well past MAX_OSC_PAYLOAD_LEN.
        bytes.extend(std::iter::repeat(b'x').take(MAX_OSC_PAYLOAD_LEN + 1000));
        let events = scanner.scan(&bytes);
        assert_eq!(events, vec![]);
        assert!(scanner.payload.len() < MAX_OSC_PAYLOAD_LEN);

        // The scanner recovered to Normal and can still detect a marker after.
        let events = scanner.scan(&osc("777;ready"));
        assert_eq!(events, vec![OscEvent::Ready]);
    }

    #[test]
    fn double_esc_before_st_terminator_still_closes_the_sequence() {
        // ESC ] 7;file://host/tmp ESC ESC \ — a redundant ESC right before the
        // real ST terminator must not desync the recovery path.
        let mut scanner = OscScanner::new(true);
        let mut bytes = vec![0x1b, b']'];
        bytes.extend_from_slice(b"7;file://host/tmp");
        bytes.push(0x1b);
        bytes.push(0x1b);
        bytes.push(b'\\');
        let events = scanner.scan(&bytes);
        assert_eq!(events, vec![OscEvent::Cwd("/tmp".to_string())]);
    }

    #[test]
    fn unc_payload_shape_emitted_by_the_real_pwsh_prologue_parses_correctly() {
        // PWSH_OSC_PROLOGUE (apps/desktop/src/lib/agents.ts) emits a UNC cwd as
        // `file://server/share/dir` (no COMPUTERNAME prefix) — this is the same
        // shape as the synthetic UNC test above, confirming the parser matches
        // what the real emitter sends after the agents.ts UNC fix.
        let mut scanner = OscScanner::new(false);
        let events = scanner.scan(&osc("7;file://buildserver/releases/v2"));
        assert_eq!(
            events,
            vec![OscEvent::Cwd("\\\\buildserver\\releases\\v2".to_string())]
        );
    }
}
