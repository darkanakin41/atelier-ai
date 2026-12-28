use crate::commands::agent_sync::shown_line;
use std::collections::VecDeque;

const MAX_LINES: usize = 5_000;
const MAX_BYTES: usize = 1_000_000;

/// The end of what a command prints, as plain text.
#[derive(Default)]
pub(crate) struct CheckOutput {
    unfinished: Vec<u8>,
    lines: VecDeque<String>,
    /// Of `lines`, each with its line break.
    bytes: usize,
    total: usize,
}

impl CheckOutput {
    /// Adds the bytes. Stops after the first line for which `is_mark` holds: that line is left out, and what follows it is
    /// returned.
    pub(crate) fn add<'a>(&mut self, mut bytes: &'a [u8], is_mark: impl Fn(&str) -> bool) -> Option<(String, &'a [u8])> {
        while let Some(end) = bytes.iter().position(|byte| *byte == b'\n') {
            self.unfinished.extend_from_slice(&bytes[..end]);
            bytes = &bytes[end + 1..];
            let line = self.take_unfinished();
            if is_mark(&line) {
                return Some((line, bytes));
            }
            self.push(line);
        }
        self.unfinished.extend_from_slice(bytes);
        if self.unfinished.len() > 2 * MAX_BYTES {
            let mut cut = self.unfinished.len() - MAX_BYTES;
            while self.unfinished.get(cut).is_some_and(|byte| byte & 0xC0 == 0x80) {
                cut += 1;
            }
            self.unfinished.drain(..cut);
        }
        None
    }

    /// Takes back the empty line that comes from a mark's own leading line break.
    pub(crate) fn drop_empty_last_line(&mut self) {
        if self.lines.back().is_some_and(String::is_empty) {
            self.lines.pop_back();
            self.bytes -= 1;
            self.total -= 1;
        }
    }

    pub(crate) fn finish(mut self) -> (String, usize) {
        if !self.unfinished.is_empty() {
            let line = self.take_unfinished();
            self.push(line);
        }
        (Vec::from(self.lines).join("\n"), self.total)
    }

    fn take_unfinished(&mut self) -> String {
        let line = plain_text(shown_line(&String::from_utf8_lossy(&self.unfinished)));
        self.unfinished.clear();
        line
    }

    fn push(&mut self, line: String) {
        self.total += 1;
        self.bytes += line.len() + 1;
        self.lines.push_back(line);
        if self.lines.len() > MAX_LINES {
            self.drop_first_line();
        }
        // The last line break is not part of the output.
        while self.bytes - 1 > MAX_BYTES {
            let excess = self.bytes - 1 - MAX_BYTES;
            let first = &mut self.lines[0];
            if first.len() < excess {
                self.drop_first_line();
                continue;
            }
            let cut = (excess..=first.len()).find(|at| first.is_char_boundary(*at)).unwrap_or(first.len());
            first.drain(..cut);
            self.bytes -= cut;
        }
    }

    fn drop_first_line(&mut self) {
        if let Some(line) = self.lines.pop_front() {
            self.bytes -= line.len() + 1;
        }
    }
}

/// Without escape sequences and control characters.
fn plain_text(line: &str) -> String {
    let mut text = String::with_capacity(line.len());
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            if c == '\t' || !c.is_control() {
                text.push(c);
            }
            continue;
        }
        match chars.next() {
            Some('[') => {
                chars.find(|c| ('@'..='~').contains(c));
            }
            // A title or a link, up to a bell or `ESC \`.
            Some(']' | 'P' | 'X' | '^' | '_') => {
                if chars.find(|c| matches!(c, '\u{7}' | '\u{1b}')) == Some('\u{1b}') {
                    chars.next();
                }
            }
            Some(' '..='/') => {
                chars.find(|c| ('0'..='~').contains(c));
            }
            _ => {}
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    fn output_of(chunks: &[&[u8]]) -> (String, usize) {
        let mut output = CheckOutput::default();
        for chunk in chunks {
            assert!(output.add(chunk, |_| false).is_none());
        }
        output.finish()
    }

    #[test]
    fn keeps_empty_lines_and_an_unfinished_last_one() {
        assert_eq!(output_of(&[b"one\n\ntw", b"o\r\nthree"]), ("one\n\ntwo\nthree".into(), 4));
        assert_eq!(output_of(&[]), (String::new(), 0));
    }

    #[test]
    fn joins_a_character_that_arrives_in_two_parts() {
        assert_eq!(output_of(&[b"caf\xc3", b"\xa9\n"]).0, "café");
    }

    #[test]
    fn leaves_out_escape_sequences_and_overwritten_text() {
        let line = "10%\r\u{1b}[2K\u{1b}[1;32mok\u{1b}[0m\t\u{1b}]8;;https://a.b\u{1b}\\link\u{1b}]8;;\u{7} \u{1b}(Bdone\u{8}\n";
        assert_eq!(output_of(&[line.as_bytes()]).0, "ok\tlink done");
        assert_eq!(plain_text("a\u{1b}[31"), "a");
    }

    #[test]
    fn keeps_the_last_lines_and_counts_all_of_them() {
        let text: String = (1..=MAX_LINES + 3).map(|n| format!("{n}\n")).collect();
        let (output, total) = output_of(&[text.as_bytes()]);
        assert_eq!(total, MAX_LINES + 3);
        assert_eq!(output.lines().count(), MAX_LINES);
        assert!(output.starts_with("4\n5\n"));
    }

    #[test]
    fn cuts_too_many_bytes_between_two_characters() {
        let euros = "€".repeat(MAX_BYTES / 3);
        for text in [format!("first\n{euros}\nlast\n"), format!("{euros}{euros}{euros}\nlast"), format!("{euros}{euros}")] {
            let (output, total) = output_of(&[text.as_bytes()]);
            assert!(output.len() <= MAX_BYTES && output.len() > MAX_BYTES - 3, "{}", output.len());
            assert!(output.starts_with('€'));
            assert!(!output.contains('\u{fffd}'));
            assert_eq!(total, text.lines().count());
        }
    }

    #[test]
    fn a_mark_ends_the_text_before_it() {
        let mut output = CheckOutput::default();
        let (mark, rest) = output.add(b"text\n\nmark 0\nmore", |line| line.starts_with("mark")).unwrap();
        output.drop_empty_last_line();
        assert_eq!((mark.as_str(), rest), ("mark 0", b"more".as_slice()));
        assert_eq!(output.finish(), ("text".into(), 1));
    }
}
