/// How many leading bytes hold complete lines. A line read mid-append comes
/// after them, and is read again from there next time.
pub(crate) fn complete_lines_len(bytes: &[u8]) -> usize {
    bytes.iter().rposition(|b| *b == b'\n').map_or(0, |newline| newline + 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stops_after_the_last_newline() {
        assert_eq!(complete_lines_len(b""), 0);
        assert_eq!(complete_lines_len(b"torn"), 0);
        assert_eq!(complete_lines_len(b"a\nb\n"), 4);
        assert_eq!(complete_lines_len("a\nb\né".as_bytes()), 4);
    }
}
