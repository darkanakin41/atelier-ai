// Split out of chat.rs (2026-09-09): chat.rs owns the chat-session process
// lifecycle (spawn/kill/pending-registry), which is a different reason to
// change than this — a debug-only, user-opted-in diagnostic aid for chat
// mode with its own path-naming, cleanup, and command-line-splicing logic.
// Kept in `commands/` rather than nested under `chat` since it's still a
// single cohesive file, not a submodule tree.

use crate::commands::id_validation::is_safe_id;
use std::path::PathBuf;
#[cfg(target_os = "windows")]
use std::process::{Command, Stdio};
#[cfg(target_os = "windows")]
use std::thread;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, RefreshKind, System};

// Debug-only, user-opted-in visible OS console tailing the turn's own
// `--debug-file` log as `claude` writes it (see inject_debug_file_arg) —
// normal chat mode has no terminal to show this in at all, so this is a
// deliberate escape hatch for diagnosing what the CLI actually did rather
// than whatever this app's own stream-json parser made of it. This app
// never writes to that file itself: `claude` is the only writer, so there's
// no synchronization or cleanup-ordering question to get wrong here — the
// window just tails whatever's there until the user closes it. One console
// per turn (keyed by generation, not session id) — simplest correct option:
// no cross-turn window-reuse bookkeeping, at the cost of a new window every
// debug turn, which is an acceptable trade for a manual, explicitly-enabled
// debug aid. Windows-only (this app only hosts the agent under pwsh.exe on
// Windows — see CLAUDE.md); a no-op everywhere else. The path is handed to
// the tail process via an env var rather than interpolated into the
// -Command string, so no argument-quoting is needed for it.
// Named (not inlined) so a typo in it is something a test can catch —
// otherwise the only way to notice a broken tail command is opening a
// debug console by hand.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const DEBUG_CONSOLE_COMMAND: &str =
    "$Host.UI.RawUI.WindowTitle = $env:ATELIER_DEBUG_TITLE; Get-Content -LiteralPath $env:ATELIER_DEBUG_LOG_PATH -Wait";

// Pure so the exact wording is testable without spawning anything.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn debug_console_title(id: &str, generation: u64) -> String {
    format!("Claude Debug — {id} (turn {generation})")
}

#[cfg(target_os = "windows")]
pub(crate) fn spawn_debug_console(id: &str, generation: u64, path: &std::path::Path) {
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
    let mut cmd = Command::new(powershell_exe());
    // -NoLogo -NoProfile match every other pwsh/powershell invocation this
    // app makes (see agents.ts's AGENTS.claude.args) — without -NoProfile
    // specifically, the user's own $PROFILE would run in a window opened
    // only to tail a log file, making its behavior depend on machine-local
    // profile state.
    cmd.args(["-NoLogo", "-NoProfile", "-NoExit", "-Command", DEBUG_CONSOLE_COMMAND])
        .env("ATELIER_DEBUG_LOG_PATH", path)
        .env("ATELIER_DEBUG_TITLE", debug_console_title(id, generation))
        .creation_flags(CREATE_NEW_CONSOLE)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Ok(mut child) = cmd.spawn() {
        thread::spawn(move || {
            let _ = child.wait();
        });
    }
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn spawn_debug_console(_id: &str, _generation: u64, _path: &std::path::Path) {}

// A bare "powershell.exe" is searched for in the app's own directory and its
// current directory before PATH — resolving the real Windows path removes
// the (low-likelihood, but free to close) chance of running a planted binary
// from a writable directory the app happens to be running from.
#[cfg(target_os = "windows")]
fn powershell_exe() -> PathBuf {
    powershell_exe_from(std::env::var("SystemRoot").ok())
}

// Split out from powershell_exe so the fallback branch (SystemRoot unset,
// vanishingly rare but real) is testable without mutating the real process
// environment — doing that in a parallel test run would be flaky, since
// env vars are process-global.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn powershell_exe_from(system_root: Option<String>) -> PathBuf {
    let system_root = system_root.unwrap_or_else(|| "C:\\Windows".to_string());
    PathBuf::from(system_root).join("System32\\WindowsPowerShell\\v1.0\\powershell.exe")
}

/// Where a turn's `--debug-file` log lives — pure (`pid` passed in rather
/// than read via `std::process::id()` internally) so the naming is testable
/// without a real temp dir or a real process. Unique per generation, not
/// just per session id, since a new debug turn must not silently append
/// into a stale prior turn's file — AND per process id, since `generation`
/// (a plain in-memory counter) restarts at 0 every app launch while a
/// session id can be resumed across restarts: without the pid, the Nth
/// debug turn of one run and the Nth of the next could name the same file,
/// and `create_debug_log_in`'s `create_new` would then find it already
/// exists — silently disabling the console for that turn — or, if an old
/// `-NoExit` console from the previous run is still open holding that exact
/// file, permanently (found in review, 2026-09-09). Callers only reach this
/// after `id` already passed `is_safe_id` (see `create_debug_log_in`) —
/// this app's convention for an id crossing the webview→Rust boundary is to
/// REJECT one that could escape the temp dir via `..`/`/`/`\` rather than
/// silently strip it down to a shorter (possibly empty) name, same as
/// `claude_accounts.rs` and `scrollback.rs`'s own id checks.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn debug_log_path(temp_dir: &std::path::Path, id: &str, pid: u32, generation: u64) -> PathBuf {
    temp_dir.join(format!("{DEBUG_LOG_PREFIX}{id}-{pid}-{generation}{DEBUG_LOG_SUFFIX}"))
}

// Shared with sweep_stale_debug_logs_except_alive's own match below, rather
// than each hardcoding the pattern separately — a future rename of one that
// forgot the other would either break the sweep's ability to find this
// app's own logs (reintroducing unbounded accumulation) or, in the other
// direction, widen it to match files this app never wrote.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const DEBUG_LOG_PREFIX: &str = "atelier-chat-debug-";
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const DEBUG_LOG_SUFFIX: &str = ".log";

/// Pulls the pid segment back out of a name `debug_log_path` built — pure,
/// so the sweep's liveness check (see `sweep_stale_debug_logs`) is testable
/// without real files or processes. The id itself may contain hyphens (it
/// passed `is_safe_id`, which allows them), so this must split from the
/// RIGHT: the last `-`-separated segment is the generation, the one before
/// it is the pid, and everything remaining (however many hyphens it has) is
/// the id.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn extract_pid_from_debug_log_filename(name: &str) -> Option<u32> {
    let stripped = name.strip_prefix(DEBUG_LOG_PREFIX)?.strip_suffix(DEBUG_LOG_SUFFIX)?;
    let mut parts = stripped.rsplitn(3, '-');
    let _generation = parts.next()?;
    parts.next()?.parse().ok()
}

/// Sweeps every one of THIS app's own debug logs, at app startup, EXCEPT
/// ones whose embedded pid (see `extract_pid_from_debug_log_filename`) is
/// still a live process. Three earlier designs got this wrong: two swept
/// per-turn (once unconditionally, once age-scoped by mtime), both able to
/// delete a file a still-open tail console from ANOTHER pane was actively
/// showing — mtime stops moving the moment a turn completes, but the
/// console (and the user reading it) is deliberately meant to outlive the
/// turn, so "old enough" is not a safe proxy for "abandoned". Moving the
/// sweep to run once, at startup, closed that — but a THIRD attempt then
/// assumed "nothing THIS process has created can be live yet" was enough on
/// its own, which is true per-process but not per-machine: launching a
/// second Atelier instance (a normal, unguarded thing to do — there's no
/// single-instance lock) runs this same sweep again while the FIRST
/// instance's debug turns are genuinely live, and an unscoped match would
/// delete those (found in review, 2026-09-09, across three separate
/// attempts at scoping this). Checking the pid is what actually closes the
/// dangerous direction: skipping a file bears no risk of deleting a live
/// one, since a dead pid can only be reused by an UNRELATED process, never
/// resurrect the one that actually wrote the file. It's still only a
/// probabilistic bound on retention, not a guarantee — an unrelated process
/// that happens to be alive under a recycled pid protects an abandoned file
/// until that process itself exits — but the failure mode is "cleans up
/// slightly later than ideal", never "deletes something live".
///
/// This process's OWN pid is excluded from the liveness check entirely
/// (rather than folded into `is_pid_alive`, which would trivially say "yes,
/// alive"): this sweep runs once, at startup, before this run's own
/// `chat_start` has created anything — so any file already bearing this
/// exact pid was necessarily written by a PREVIOUS process that happened to
/// be handed the same pid (routine on Windows), not by "us". Without this,
/// such a file survives the sweep, and the very next debug turn's
/// `create_new` collides with it (found in review, 2026-09-09) — exactly
/// the failure `debug_log_path`'s own doc comment says the pid was added to
/// prevent.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn sweep_stale_debug_logs(temp_dir: &std::path::Path) {
    // Builds the process table lazily, on the first file that actually
    // needs a liveness check (own_pid's short-circuit in
    // sweep_stale_debug_logs_except_alive means that's never for a file
    // bearing this process's own pid) — this sweep runs on EVERY app
    // launch, for EVERY user, whether or not the debug console has ever
    // been enabled; paying for a full process-table snapshot when the temp
    // dir has no matching files at all (the overwhelmingly common case) is
    // pure waste.
    let system = std::cell::RefCell::new(None::<System>);
    sweep_stale_debug_logs_except_alive(temp_dir, std::process::id(), |pid| {
        let mut system = system.borrow_mut();
        let system = system.get_or_insert_with(|| {
            let mut system = System::new_with_specifics(RefreshKind::new().with_processes(ProcessRefreshKind::new()));
            system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::new());
            system
        });
        system.process(Pid::from_u32(pid)).is_some()
    });
}

// Split out so a test can fake "is this pid alive" instead of depending on
// real, unpredictable process state. The outer prefix/suffix check exists so
// a file this app never wrote (or one whose pid segment fails to parse) is
// never PROTECTED by an accidental match against is_pid_alive — only ever
// used to decide whether to remove a file already known to be one of ours.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn sweep_stale_debug_logs_except_alive(temp_dir: &std::path::Path, own_pid: u32, is_pid_alive: impl Fn(u32) -> bool) {
    let Ok(entries) = std::fs::read_dir(temp_dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !(name.starts_with(DEBUG_LOG_PREFIX) && name.ends_with(DEBUG_LOG_SUFFIX)) {
            continue;
        }
        let is_live = extract_pid_from_debug_log_filename(&name).is_some_and(|pid| pid != own_pid && is_pid_alive(pid));
        if is_live {
            continue;
        }
        let _ = std::fs::remove_file(entry.path());
    }
}

/// Called once from `lib.rs`'s `setup` — see `sweep_stale_debug_logs`'s own
/// doc comment for why "once at startup", not "before every debug turn".
#[cfg(target_os = "windows")]
pub(crate) fn sweep_stale_debug_logs_on_startup() {
    sweep_stale_debug_logs(&std::env::temp_dir());
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn sweep_stale_debug_logs_on_startup() {}

// Removes a debug log this call created but that no console will ever open
// for (the child failed to spawn, or this start was rejected by a pending
// kill) — otherwise it just sits there until the next APP-STARTUP sweep
// (see sweep_stale_debug_logs' own doc comment for why that's the only
// sweep — not conditional on the toggle, and not per-turn). Best-effort,
// same as every other removal here: `let _ =`.
pub(crate) fn cleanup_orphaned_debug_log(path: &Option<PathBuf>) {
    if let Some(path) = path {
        let _ = std::fs::remove_file(path);
    }
}

/// Splices `--debug-file <path>` into the turn's actual `claude` command
/// line — NOT a new element of `args` itself. `args` here is
/// `[...pwsh.exe flags, line]`: `line` (see agents.ts's `localPwshCommand`)
/// is a SINGLE string holding the whole `claude ...` invocation, re-parsed
/// by pwsh's `-Command`. An earlier version of this function prepended
/// `--debug-file`/the path as new elements of `args` — which lands in
/// **pwsh's own argv**, not claude's: pwsh rejects the unrecognized
/// `--debug-file` parameter and `claude` is never invoked at all (found
/// live 2026-09-09 — the SECOND occurrence of the "toggling debug breaks
/// the turn" bug class, after appending a bare `--debug` at the very end
/// swallowed the positional prompt the first time). The fix has to edit the
/// command-line STRING, not the argv array around it. `line` always starts
/// with the agent binary name followed by a space (chat mode is
/// claude-only, and `buildChatCommand`'s own flags are never empty), so
/// splicing right after that first space keeps the flag away from the
/// line's own trailing positional prompt no matter how many flags sit
/// between them — and `--debug-file` takes a MANDATORY argument (unlike
/// bare `--debug`), so it can't misparse regardless of what follows it
/// either.
pub(crate) fn inject_debug_file_arg(args: &[String], path: &std::path::Path) -> Vec<String> {
    let Some((line, rest)) = args.split_last() else {
        return args.to_vec();
    };
    let mut out = rest.to_vec();
    let quoted = quote_pwsh(&path.to_string_lossy());
    out.push(match line.find(' ') {
        Some(i) => format!("{} --debug-file {quoted}{}", &line[..i], &line[i..]),
        None => format!("{line} --debug-file {quoted}"),
    });
    out
}

/// Mirrors agents.ts's `quotePwsh` exactly (backtick, then double-quote,
/// then dollar sign) — the command-line string `inject_debug_file_arg`
/// edits is re-parsed by pwsh the same way that TS-side string is, so a
/// path containing any of these characters needs the identical escaping.
fn quote_pwsh(value: &str) -> String {
    let escaped = value.replace('`', "``").replace('"', "`\"").replace('$', "`$");
    format!("\"{escaped}\"")
}

// Windows-only end to end, not just spawn_debug_console's window: on any
// other OS there's no console to show the log in at all, so injecting
// `claude --debug-file` — whose output routinely includes auth errors, MCP
// env, and full prompt/file contents — into a temp dir for zero benefit
// would be a real exposure with nothing to show for it. (On Windows,
// std::env::temp_dir() resolves to the per-user %LOCALAPPDATA%\Temp, ACL'd
// to that user + SYSTEM + Administrators, not a world-readable /tmp — this
// still isn't nothing, since same-user tooling and backups can read it, but
// it's not the cross-user exposure a shared /tmp would be.) `File::create`
// failing (disk full, permissions) collapses into `None` too — this is a
// diagnostic aid, never a reason to fail the turn.
#[cfg(target_os = "windows")]
pub(crate) fn maybe_create_debug_log(debug_console: bool, id: &str, generation: u64) -> Option<PathBuf> {
    create_debug_log_in(&std::env::temp_dir(), debug_console, id, generation)
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn maybe_create_debug_log(_debug_console: bool, _id: &str, _generation: u64) -> Option<PathBuf> {
    None
}

// `temp_dir` pulled out as a parameter (rather than reading
// std::env::temp_dir() directly) so tests can point this at a scoped
// throwaway directory instead of the developer's real OS temp dir.
// Deliberately does NOT sweep anything here — see sweep_stale_debug_logs'
// own doc comment for why that only ever happens once, at app startup.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn create_debug_log_in(temp_dir: &std::path::Path, debug_console: bool, id: &str, generation: u64) -> Option<PathBuf> {
    if !debug_console || !is_safe_id(id) {
        return None;
    }
    let pid = std::process::id();
    let path = debug_log_path(temp_dir, id, pid, generation);
    // create_new (not create/truncate): refuses to open a path that already
    // exists, rather than silently truncating a pre-existing file (or
    // following a pre-planted symlink) at this fully predictable name.
    if std::fs::File::options().write(true).create_new(true).open(&path).is_ok() {
        return Some(path);
    }
    // The {id, pid, generation} name is EXPECTED to be unique, but "expected"
    // isn't "guaranteed": the startup sweep's own removal of a same-named
    // leftover from an earlier run can itself fail (best-effort, and an old
    // `-NoExit` console can still hold that exact file open with no
    // FILE_SHARE_DELETE). Retrying once with a disambiguated id — instead of
    // silently giving up the console for this turn — costs nothing and turns
    // a rare, hard-to-reproduce collision into a non-issue. Appended to
    // `id` (not a new trailing segment) so the filename SHAPE
    // extract_pid_from_debug_log_filename parses stays exactly
    // `{id}-{pid}-{generation}` regardless of how many hyphens `id` already
    // has.
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let disambiguated_id = format!("{id}-{nanos}");
    let retry_path = debug_log_path(temp_dir, &disambiguated_id, pid, generation);
    std::fs::File::options().write(true).create_new(true).open(&retry_path).ok()?;
    Some(retry_path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_log_path_is_unique_per_generation_not_just_per_session_id() {
        let dir = std::path::Path::new("/tmp");
        let first = debug_log_path(dir, "sess-1", 100, 1);
        let second = debug_log_path(dir, "sess-1", 100, 2);
        assert_ne!(first, second, "a new debug turn must not append into a stale prior turn's log");
    }

    #[test]
    fn debug_log_path_differs_per_session_id() {
        let dir = std::path::Path::new("/tmp");
        assert_ne!(debug_log_path(dir, "sess-1", 100, 1), debug_log_path(dir, "sess-2", 100, 1));
    }

    #[test]
    fn debug_log_path_differs_per_process_id() {
        // The bug this closes: `generation` restarts at 0 every app launch,
        // so without the pid, the same {id, generation} pair could name the
        // same file across two different runs — found in review,
        // 2026-09-09.
        let dir = std::path::Path::new("/tmp");
        assert_ne!(debug_log_path(dir, "sess-1", 100, 1), debug_log_path(dir, "sess-1", 200, 1));
    }

    // debug_log_path's id-safety guarantee now comes from is_safe_id
    // (id_validation.rs, tested there) via create_debug_log_in's own guard
    // clause, not a local sanitizer — see debug_log_path's own doc comment.

    // The real shape chat_start receives (see agents.ts's localPwshCommand):
    // pwsh flags, then ONE trailing string holding the whole `claude ...`
    // invocation. An earlier version of inject_debug_file_arg prepended new
    // ARGV elements instead of editing this string, which silently landed
    // in pwsh's own argv rather than claude's — found live 2026-09-09.
    #[test]
    fn inject_debug_file_arg_edits_the_last_elements_command_line_leaving_pwsh_flags_untouched() {
        let args = vec![
            "-NoLogo".to_string(),
            "-NoProfile".to_string(),
            "-Command".to_string(),
            "claude -p --verbose \"the prompt\"".to_string(),
        ];
        let result = inject_debug_file_arg(&args, std::path::Path::new("/tmp/atelier-debug.log"));
        assert_eq!(&result[..3], &args[..3], "pwsh's own flags must be untouched");
        assert_eq!(result[3], "claude --debug-file \"/tmp/atelier-debug.log\" -p --verbose \"the prompt\"");
    }

    #[test]
    fn inject_debug_file_arg_keeps_the_trailing_positional_prompt_intact_and_last() {
        let args = vec!["-Command".to_string(), "claude -p --verbose \"hello world\"".to_string()];
        let result = inject_debug_file_arg(&args, std::path::Path::new("/tmp/x.log"));
        assert!(
            result.last().unwrap().ends_with("\"hello world\""),
            "got: {:?}",
            result.last()
        );
    }

    #[test]
    fn inject_debug_file_arg_handles_a_command_line_with_no_flags_after_the_binary_name() {
        let args = vec!["-Command".to_string(), "claude".to_string()];
        let result = inject_debug_file_arg(&args, std::path::Path::new("/tmp/x.log"));
        assert_eq!(result[1], "claude --debug-file \"/tmp/x.log\"");
    }

    #[test]
    fn inject_debug_file_arg_handles_an_empty_args_slice() {
        assert_eq!(inject_debug_file_arg(&[], std::path::Path::new("/tmp/x.log")), Vec::<String>::new());
    }

    #[test]
    fn quote_pwsh_escapes_backtick_double_quote_and_dollar_sign() {
        assert_eq!(quote_pwsh("a`b\"c$d"), "\"a``b`\"c`$d\"");
    }

    #[test]
    fn debug_console_command_targets_the_right_env_vars_and_flags() {
        // A typo here would only ever surface by opening a real debug
        // console — this at least catches a broken/renamed reference.
        assert!(DEBUG_CONSOLE_COMMAND.contains("Get-Content"));
        assert!(DEBUG_CONSOLE_COMMAND.contains("-LiteralPath"));
        assert!(DEBUG_CONSOLE_COMMAND.contains("-Wait"));
        assert!(DEBUG_CONSOLE_COMMAND.contains("$env:ATELIER_DEBUG_LOG_PATH"));
        assert!(DEBUG_CONSOLE_COMMAND.contains("$env:ATELIER_DEBUG_TITLE"));
    }

    #[test]
    fn debug_console_title_names_the_session_and_turn() {
        assert_eq!(debug_console_title("sess-1", 7), "Claude Debug — sess-1 (turn 7)");
    }

    fn sweep_test_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("atelier-chat-debug-sweep-test-{label}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn cleanup_orphaned_debug_log_removes_the_file_when_a_path_was_given() {
        let dir = sweep_test_dir("cleanup-some");
        let path = dir.join("atelier-chat-debug-sess-1-100-0.log");
        std::fs::write(&path, "x").unwrap();

        cleanup_orphaned_debug_log(&Some(path.clone()));

        assert!(!path.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cleanup_orphaned_debug_log_is_a_no_op_when_no_path_was_given() {
        // debug_console was off (or the id was unsafe) for this turn, so
        // there's nothing to clean up — must not panic on None.
        cleanup_orphaned_debug_log(&None);
    }

    #[test]
    fn extract_pid_from_debug_log_filename_parses_the_pid_segment() {
        assert_eq!(extract_pid_from_debug_log_filename("atelier-chat-debug-sess-1-100-0.log"), Some(100));
    }

    #[test]
    fn extract_pid_from_debug_log_filename_handles_a_hyphenated_id() {
        // The id itself may contain hyphens (is_safe_id allows them) — the
        // pid must still be read from the second-to-last segment, not
        // wherever the first hyphen happens to be.
        assert_eq!(extract_pid_from_debug_log_filename("atelier-chat-debug-my-session-id-4242-7.log"), Some(4242));
    }

    #[test]
    fn extract_pid_from_debug_log_filename_is_none_for_a_non_matching_name() {
        assert_eq!(extract_pid_from_debug_log_filename("some-other-app.log"), None);
        assert_eq!(extract_pid_from_debug_log_filename("atelier-chat-debug-not-enough-parts.log"), None);
    }

    #[test]
    fn extract_pid_from_debug_log_filename_is_none_when_the_pid_segment_is_not_numeric() {
        // A malformed pid segment must fall through to deletion (the
        // is_some_and short-circuit in sweep_stale_debug_logs_except_alive
        // treats None the same as "not alive"), not accidentally protect
        // the file forever.
        assert_eq!(extract_pid_from_debug_log_filename("atelier-chat-debug-sess-1-abc-0.log"), None);
    }

    #[test]
    fn sweep_stale_debug_logs_except_alive_removes_files_matching_this_apps_own_naming_pattern() {
        let dir = sweep_test_dir("pattern");
        let ours = dir.join("atelier-chat-debug-sess-1-100-0.log");
        let unrelated = dir.join("some-other-app.log");
        std::fs::write(&ours, "x").unwrap();
        std::fs::write(&unrelated, "x").unwrap();

        sweep_stale_debug_logs_except_alive(&dir, 999, |_pid| false);

        assert!(!ours.exists(), "this app's own log from a dead process should be swept");
        assert!(unrelated.exists(), "an unrelated file must not be touched");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sweep_stale_debug_logs_except_alive_leaves_a_file_whose_pid_is_still_alive() {
        // The bug this closes: launching a second Atelier instance is a
        // normal, unguarded thing to do (no single-instance lock), and its
        // own startup sweep must not delete a debug log the FIRST
        // instance's still-running turn owns (found in review, 2026-09-09,
        // across three separate scoping attempts).
        let dir = sweep_test_dir("alive");
        let live = dir.join("atelier-chat-debug-sess-2-777-0.log");
        std::fs::write(&live, "x").unwrap();

        sweep_stale_debug_logs_except_alive(&dir, 999, |pid| pid == 777);

        assert!(live.exists(), "a file whose pid is still alive must not be swept");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sweep_stale_debug_logs_except_alive_removes_a_file_whose_pid_segment_is_unparseable() {
        let dir = sweep_test_dir("unparseable-pid");
        let malformed = dir.join("atelier-chat-debug-sess-1-abc-0.log");
        std::fs::write(&malformed, "x").unwrap();

        sweep_stale_debug_logs_except_alive(&dir, 999, |_pid| true);

        assert!(!malformed.exists(), "a malformed pid segment must not immortalize the file");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sweep_stale_debug_logs_except_alive_removes_a_file_bearing_this_processs_own_pid() {
        // The bug this closes: this sweep runs once at startup, before this
        // run's own chat_start could have created anything — so a file
        // already bearing this exact pid was necessarily written by a
        // DIFFERENT, earlier process that happened to be handed the same
        // pid (routine on Windows), not by "us". Folding own_pid into
        // is_pid_alive (which would say "yes, alive") left such a file
        // protected forever, and the very next debug turn's create_new
        // then collided with it (found in review, 2026-09-09).
        let dir = sweep_test_dir("own-pid");
        let stale_from_a_prior_process_with_our_pid = dir.join(format!("atelier-chat-debug-sess-3-{}-0.log", std::process::id()));
        std::fs::write(&stale_from_a_prior_process_with_our_pid, "x").unwrap();

        // is_pid_alive would say "true" for every pid if it were consulted —
        // proving the exclusion is what's doing the work, not the closure.
        sweep_stale_debug_logs_except_alive(&dir, std::process::id(), |_pid| true);

        assert!(!stale_from_a_prior_process_with_our_pid.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn powershell_exe_from_uses_the_given_system_root() {
        let path = powershell_exe_from(Some("D:\\Windows".to_string()));
        assert_eq!(path, PathBuf::from("D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"));
    }

    #[test]
    fn powershell_exe_from_falls_back_to_c_windows_when_system_root_is_unset() {
        let path = powershell_exe_from(None);
        assert_eq!(path, PathBuf::from("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"));
    }

    // Exercised via create_debug_log_in directly (not the thin
    // maybe_create_debug_log wrapper) with a SCOPED throwaway dir rather
    // than the real std::env::temp_dir(), so a run of this test suite never
    // touches anything outside its own directory.

    #[test]
    fn create_debug_log_in_is_none_when_debug_console_is_off() {
        let dir = sweep_test_dir("mcdl-off");
        assert_eq!(create_debug_log_in(&dir, false, "sess-mcdl-1", 1), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn create_debug_log_in_is_none_for_an_unsafe_id_even_with_debug_console_on() {
        // Rejects (per is_safe_id), never silently strips down to a
        // shorter/empty name — see debug_log_path's own doc comment.
        let dir = sweep_test_dir("mcdl-unsafe");
        assert_eq!(create_debug_log_in(&dir, true, "../../etc/passwd", 1), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn create_debug_log_in_creates_the_file_and_returns_its_path_when_enabled_with_a_safe_id() {
        let dir = sweep_test_dir("mcdl-ok");
        let id = "sess-mcdl-2";
        let path = create_debug_log_in(&dir, true, id, 42).expect("expected Some(path)");
        assert!(path.exists(), "the log file should already exist so Get-Content -Wait doesn't error");
        assert!(path.to_string_lossy().contains(id));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn create_debug_log_in_retries_with_a_disambiguated_name_when_the_expected_path_already_exists() {
        // create_new refuses the FIRST path outright (TOCTOU/symlink
        // hardening) rather than silently truncating it — but a collision at
        // the {id, pid, generation} name is possible in practice (e.g. the
        // startup sweep's own removal of a same-named leftover failing
        // because an old console still held it open), so this must not just
        // give up the console for the turn (found in review, 2026-09-09).
        let dir = sweep_test_dir("mcdl-exists");
        let id = "sess-mcdl-3";
        let expected_first_path = debug_log_path(&dir, id, std::process::id(), 5);
        std::fs::write(&expected_first_path, "pre-existing").unwrap();

        let path = create_debug_log_in(&dir, true, id, 5).expect("expected a retried Some(path), not None");

        assert_ne!(path, expected_first_path, "must not reuse (or claim to reuse) the colliding path");
        assert!(path.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
