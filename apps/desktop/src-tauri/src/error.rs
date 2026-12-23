use crate::commands::connector_masking::mask_urls_in_message;
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct AppError {
    pub code: &'static str,
    pub message: String,
}

impl AppError {
    // Central chokepoint: every AppError, regardless of which command raised it,
    // is reported here so call sites don't each need their own Sentry call. This
    // is a deliberate coupling, not an oversight: the alternative (reporting at
    // the Tauri command boundary instead) would mean threading a report-or-not
    // call through every one of this crate's ~40 command signatures, for a
    // codebase where "raise an AppError" and "worth telling Sentry about" are,
    // bar should_report()'s explicit exemptions, in practice the same event.
    pub fn new(code: &'static str, message: impl ToString) -> Self {
        if should_report(code) {
            report(code);
        }
        Self { code, message: message.to_string() }
    }
    pub fn io(message: impl ToString) -> Self { Self::new("io_error", message) }
    // Shown to the user, and git's own output can quote a remote URL with its password.
    pub fn ssh(message: impl ToString) -> Self { Self::new("ssh_error", mask_urls_in_message(&message.to_string())) }
    pub fn parse(message: impl ToString) -> Self { Self::new("parse_error", message) }
    pub fn git(message: impl ToString) -> Self { Self::new("git_error", mask_urls_in_message(&message.to_string())) }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self { Self::io(e) }
}

impl From<git2::Error> for AppError {
    fn from(e: git2::Error) -> Self { Self::git(e.message()) }
}

// "not_found" fires on ordinary control flow (e.g. an optional CLAUDE.md or
// .atelier/config.json most repos don't have) — routine, not a fault.
fn should_report(code: &str) -> bool {
    code != "not_found" && code != "read_only"
}

// Only `code` is sent, never `message` — messages can carry SSH stderr,
// absolute filesystem paths, or other user/machine-identifying data. The
// fingerprint keys on `code` too, so events group by error kind instead of by
// the (variable) message text producing unbounded distinct issues.
fn report(code: &str) {
    sentry::with_scope(
        |scope| scope.set_fingerprint(Some(&[code])),
        || sentry::capture_message(code, sentry::Level::Error),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn should_report_excludes_not_found() {
        assert!(!should_report("not_found"));
    }

    #[test]
    fn should_report_excludes_read_only() {
        assert!(!should_report("read_only"));
    }

    #[test]
    fn should_report_includes_fault_codes() {
        assert!(should_report("io_error"));
        assert!(should_report("ssh_error"));
        assert!(should_report("parse_error"));
    }

    #[test]
    fn new_preserves_code_and_message() {
        let err = AppError::new("io_error", "boom");
        assert_eq!(err.code, "io_error");
        assert_eq!(err.message, "boom");
    }

    #[test]
    fn constructors_set_the_expected_code() {
        assert_eq!(AppError::io("x").code, "io_error");
        assert_eq!(AppError::ssh("x").code, "ssh_error");
        assert_eq!(AppError::parse("x").code, "parse_error");
        assert_eq!(AppError::git("x").code, "git_error");
    }

    #[test]
    fn git_and_ssh_messages_hide_the_credentials_of_a_remote_url() {
        let stderr = "fatal: unable to access 'https://jane:hunter2@example.com/r.git/': timed out\nhint: pathspec '#a=b' for origin/main?";
        let shown = "fatal: unable to access 'https://••••@example.com/r.git/': timed out\nhint: ";
        for err in [AppError::git(stderr), AppError::ssh(stderr)] {
            assert!(err.message.starts_with(shown), "{}", err.message);
            assert!(err.message.ends_with("for origin/main?"), "{}", err.message);
        }
        let plain = "error: 'src/a.rs' is locked? use key=value, or git@example.com:r.git";
        assert_eq!(AppError::git(plain).message, plain);
    }
}
