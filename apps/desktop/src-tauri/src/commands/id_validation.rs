/// A safe charset for an id crossing the webview→Rust boundary that gets
/// used to build a filesystem (or remote shell) path — alphanumerics plus
/// hyphen rules out `/`, `\`, `..`, and absolute-path prefixes. Shared by
/// every command that validates an id this way (`chat.rs`,
/// `claude_accounts.rs`, `scrollback.rs`) rather than each reimplementing
/// the same charset check — they'd previously drifted to three near-
/// identical private functions.
pub(crate) fn is_safe_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_a_uuid() {
        assert!(is_safe_id("550e8400-e29b-41d4-a716-446655440000"));
    }

    #[test]
    fn rejects_empty_traversal_and_separators() {
        assert!(!is_safe_id(""));
        assert!(!is_safe_id(".."));
        assert!(!is_safe_id("a/../b"));
        assert!(!is_safe_id("a/b"));
        assert!(!is_safe_id("a\\b"));
        assert!(!is_safe_id("/etc/passwd"));
        assert!(!is_safe_id("C:\\Windows"));
        assert!(!is_safe_id("a.bin"));
        assert!(!is_safe_id("a b"));
    }
}
