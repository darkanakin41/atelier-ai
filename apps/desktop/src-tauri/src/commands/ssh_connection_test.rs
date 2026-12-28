use crate::commands::agent_sync::kill_tree;
use crate::commands::ssh::{
    follows_ssh_config, is_valid_port, is_valid_ssh_hostname, is_valid_ssh_user, read_ssh_hosts, shell_quote,
    ssh_exec_with_host_options, validate_identity_file, HostOptions, SshHost, BATCH_MODE_OPTS, NO_SHARING_OPTS,
};
use serde::Serialize;
use std::io::Read;
use std::process::{Command, ExitStatus, Output, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

const SSH_OK_MARKER: &str = "__ATELIER_SSH_OK__";
const AGENT_MARKER: &str = "__ATELIER_AGENT__";

/// Bounds the whole probe, not just the TCP connect (`ConnectTimeout`): a
/// remote rc file that blocks would otherwise hang the login-shell step.
const PROBE_TIMEOUT: Duration = Duration::from_secs(15);
const PROBE_POLL_INTERVAL: Duration = Duration::from_millis(50);

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "status", content = "detail", rename_all = "lowercase")]
pub enum CheckOutcome {
    Pass(String),
    Fail(String),
    Skipped,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct SshConnectionTest {
    identity: Option<CheckOutcome>,
    connection: CheckOutcome,
    agent: CheckOutcome,
}

pub(crate) struct ProbeOutput {
    pub(crate) status: ExitStatus,
    pub(crate) stdout: String,
    pub(crate) stderr: String,
    pub(crate) timed_out: bool,
}

/// The agent binary is interpolated into a remote shell command, so it's
/// limited to the characters a CLI name actually uses.
pub(crate) fn is_valid_binary_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// Echoes a marker once authenticated, then resolves the agent binary through
/// the user's interactive login shell — the same `"$SHELL" -l -i -c` remote
/// panes launch the agent with, so a PATH set up in `~/.zshrc` (nvm, …) counts.
/// The agent line is marker-prefixed because rc files may print their own output.
fn probe_command(agent_binary: &str) -> String {
    let inner = format!(
        "printf '\\n{AGENT_MARKER}%s\\n' \"$(command -v {})\"",
        shell_quote(agent_binary)
    );
    format!(
        "echo {SSH_OK_MARKER}; \"$SHELL\" -l -i -c {} </dev/null 2>/dev/null",
        shell_quote(&inner)
    )
}

/// A fresh, non-interactive connection: `BatchMode=yes` fails fast instead of
/// prompting, and ControlMaster is disabled so neither Atelier's own
/// multiplexed sockets nor a user-config master can mask an auth problem.
/// Host keys follow the same `accept-new` as panes, so a first test trusts a
/// new key exactly as opening a pane would; `-v` makes ssh log that key's
/// fingerprint so the result can show it for the user to verify.
fn probe_ssh_command(host: &str, options: &HostOptions, agent_binary: &str) -> Command {
    ssh_exec_with_host_options(
        host,
        &probe_command(agent_binary),
        &[["-v"].as_slice(), &BATCH_MODE_OPTS, &NO_SHARING_OPTS].concat(),
        options,
    )
}

/// Reads until the end of the pipe, or until `stop` once nothing more is
/// waiting. Killing the child doesn't always end the pipe: over a shared ssh
/// connection the ControlMaster process holds it as long as the remote command
/// runs.
#[cfg(unix)]
fn read_pipe(mut pipe: impl Read + std::os::fd::AsRawFd, stop: &AtomicBool) -> Vec<u8> {
    let mut output = Vec::new();
    let mut chunk = [0; 8192];
    let mut reads_after_stop = 0;
    while reads_after_stop < 16 {
        let mut waited = libc::pollfd { fd: pipe.as_raw_fd(), events: libc::POLLIN, revents: 0 };
        // SAFETY: `waited` is one valid pollfd, and `pipe` keeps its descriptor open.
        let ready = unsafe { libc::poll(&mut waited, 1, 50) } > 0;
        if stop.load(Ordering::Relaxed) {
            if !ready {
                break;
            }
            reads_after_stop += 1;
        }
        if ready {
            match pipe.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => output.extend(&chunk[..n]),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(_) => break,
            }
        }
    }
    output
}

#[cfg(not(unix))]
fn read_pipe(mut pipe: impl Read, _stop: &AtomicBool) -> Vec<u8> {
    let mut output = Vec::new();
    let _ = pipe.read_to_end(&mut output);
    output
}

/// On timeout the child is killed but whatever it printed is kept: a hang
/// after the SSH_OK marker means auth worked and the remote rc files stalled.
pub(crate) fn run_with_timeout(cmd: Command, timeout: Duration) -> Result<ProbeOutput, String> {
    let (output, timed_out) = output_with_timeout(cmd, timeout)?;
    Ok(ProbeOutput {
        status: output.status,
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        timed_out,
    })
}

/// The command's exact output, and whether it was killed at `timeout`.
pub(crate) fn output_with_timeout(mut cmd: Command, timeout: Duration) -> Result<(Output, bool), String> {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("Couldn't start ssh: {e}"))?;
    let stdout = child.stdout.take().expect("stdout was piped");
    let stderr = child.stderr.take().expect("stderr was piped");
    let stop = AtomicBool::new(false);
    let deadline = Instant::now() + timeout;
    thread::scope(|scope| {
        let stdout_reader = scope.spawn(|| read_pipe(stdout, &stop));
        let stderr_reader = scope.spawn(|| read_pipe(stderr, &stop));
        let mut pause = Duration::from_millis(2);
        let mut wait_until = |done: &mut dyn FnMut() -> bool| loop {
            if done() {
                return true;
            }
            if Instant::now() >= deadline {
                return false;
            }
            thread::sleep(pause);
            pause = (pause * 2).min(PROBE_POLL_INTERVAL);
        };
        let exited = wait_until(&mut || !matches!(child.try_wait(), Ok(None)));
        if exited {
            wait_until(&mut || stdout_reader.is_finished() && stderr_reader.is_finished());
        } else {
            kill_tree(&mut child);
        }
        stop.store(true, Ordering::Relaxed);
        let status = child.wait().map_err(|e| e.to_string())?;
        let output = Output {
            status,
            stdout: stdout_reader.join().unwrap_or_default(),
            stderr: stderr_reader.join().unwrap_or_default(),
        };
        Ok((output, !exited))
    })
}

const AUTHENTICATED_PREFIX: &str = "Authenticated to";

const VERBOSE_PREFIXES: [&str; 4] = ["debug", AUTHENTICATED_PREFIX, "Transferred:", "Bytes per second:"];

fn decisive_line(stderr: &str) -> Option<&str> {
    stderr
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !VERBOSE_PREFIXES.iter().any(|prefix| line.starts_with(prefix)))
        .last()
}

/// stderr lines before ssh's "Authenticated to" notice, and whether that
/// notice appeared. Everything after it may be the remote side's stderr.
fn pre_auth_lines(stderr: &str) -> (Vec<&str>, bool) {
    let lines: Vec<&str> = stderr.lines().map(str::trim).collect();
    match lines.iter().position(|line| line.starts_with(AUTHENTICATED_PREFIX)) {
        Some(end) => (lines[..end].to_vec(), true),
        None => (lines, false),
    }
}

/// ssh's last line, "Host key verification failed.", doesn't say why. Requiring
/// ssh's own exit status (255) and a pre-auth warning makes this hard for
/// remote output to trigger, not impossible (an sshd Banner is pre-auth too).
fn host_key_failure(output: &ProbeOutput) -> Option<String> {
    let (pre_auth, _) = pre_auth_lines(&output.stderr);
    (output.status.code() == Some(255)
        && pre_auth.iter().any(|line| line.contains("REMOTE HOST IDENTIFICATION HAS CHANGED")))
    .then(|| "Host key changed since it was trusted — verify it before reconnecting".into())
}

/// The key ssh just added to known_hosts under `accept-new`. Fails closed:
/// reported only when ssh logged both the "Permanently added" warning and the
/// key's fingerprint before an "Authenticated to" notice it also logged.
fn newly_trusted_host_key(stderr: &str) -> Option<String> {
    let (pre_auth, authenticated) = pre_auth_lines(stderr);
    if !authenticated || !pre_auth.iter().any(|line| line.starts_with("Warning: Permanently added")) {
        return None;
    }
    let key = pre_auth.iter().find_map(|line| line.strip_prefix("debug1: Server host key: "))?;
    Some(format!("new host key trusted ({key})"))
}

fn parse_probe_output(output: &ProbeOutput, agent_binary: &str) -> (CheckOutcome, CheckOutcome) {
    let mut lines = output.stdout.lines().map(str::trim);
    let timeout_secs = PROBE_TIMEOUT.as_secs();
    if !lines.clone().any(|line| line == SSH_OK_MARKER) {
        let reason = if output.timed_out {
            format!("Timed out after {timeout_secs}s")
        } else {
            host_key_failure(output)
                .or_else(|| decisive_line(&output.stderr).map(String::from))
                .unwrap_or_else(|| format!("ssh exited with status {}", output.status))
        };
        return (CheckOutcome::Fail(reason), CheckOutcome::Skipped);
    }
    let connection = CheckOutcome::Pass(match newly_trusted_host_key(&output.stderr) {
        Some(key) => format!("Authenticated without a prompt; {key}"),
        None => "Authenticated without a prompt".into(),
    });
    let agent = match lines.find_map(|line| line.strip_prefix(AGENT_MARKER)).map(str::trim) {
        Some("") => CheckOutcome::Fail(format!("`{agent_binary}` isn't on PATH in the login shell")),
        Some(found) => match found.strip_prefix("alias ") {
            Some(definition) => CheckOutcome::Pass(format!("Shell alias: {definition}")),
            None => CheckOutcome::Pass(found.to_string()),
        },
        None if output.timed_out => {
            CheckOutcome::Fail(format!("Login shell didn't finish within {timeout_secs}s — check its rc files"))
        }
        None => CheckOutcome::Fail("The login shell exited before reporting — check its rc files".into()),
    };
    (connection, agent)
}

fn test_ssh_connection_blocking(
    host: &str,
    options: &HostOptions,
    agent_binary: &str,
    run_probe: impl FnOnce(Command) -> Result<ProbeOutput, String>,
) -> SshConnectionTest {
    let identity = options.identity_file.as_deref().map(|path| match validate_identity_file(path) {
        Ok(()) => CheckOutcome::Pass("Key file found".into()),
        Err(e) => CheckOutcome::Fail(e),
    });
    if matches!(identity, Some(CheckOutcome::Fail(_))) {
        return SshConnectionTest { identity, connection: CheckOutcome::Skipped, agent: CheckOutcome::Skipped };
    }
    let (connection, agent) = match run_probe(probe_ssh_command(host, options, agent_binary)) {
        Ok(output) => parse_probe_output(&output, agent_binary),
        Err(e) => (CheckOutcome::Fail(e), CheckOutcome::Skipped),
    };
    SshConnectionTest { identity, connection, agent }
}

fn non_blank(value: Option<String>) -> Option<String> {
    value.filter(|v| !v.trim().is_empty())
}

/// The dialog's unsaved values, resolved the way the registry's are (an
/// imported row leaves its target to `~/.ssh/config`) but rejected rather than
/// dropped when invalid: silently testing a different target than the one on
/// screen would make a pass meaningless.
fn probe_options(
    target: SshHost,
    source: Option<&str>,
    identity_file: Option<String>,
    ssh_config: impl FnOnce() -> Vec<SshHost>,
) -> Result<HostOptions, String> {
    let identity_file = non_blank(identity_file);
    let target = SshHost { hostname: non_blank(target.hostname), user: non_blank(target.user), ..target };
    if follows_ssh_config(source, &target, ssh_config) {
        return Ok(HostOptions { identity_file, ..HostOptions::default() });
    }
    if let Some(h) = target.hostname.as_deref().filter(|h| !is_valid_ssh_hostname(h)) {
        return Err(format!("Invalid hostname: {h}"));
    }
    if let Some(u) = target.user.as_deref().filter(|u| !is_valid_ssh_user(u)) {
        return Err(format!("Invalid user: {u}"));
    }
    if target.port.is_some_and(|port| !is_valid_port(port.into())) {
        return Err("Port must be between 1 and 65535".into());
    }
    Ok(HostOptions { hostname: target.hostname, user: target.user, port: target.port, identity_file })
}

#[tauri::command]
pub async fn test_ssh_connection(
    host: String,
    hostname: Option<String>,
    user: Option<String>,
    port: Option<u16>,
    source: Option<String>,
    identity_file: Option<String>,
    agent_binary: String,
) -> Result<SshConnectionTest, String> {
    if !is_valid_binary_name(&agent_binary) {
        return Err(format!("Invalid agent binary name: {agent_binary}"));
    }
    let target = SshHost { alias: host.clone(), hostname, user, port };
    let options = probe_options(target, source.as_deref(), identity_file, read_ssh_hosts)?;
    tauri::async_runtime::spawn_blocking(move || {
        test_ssh_connection_blocking(&host, &options, &agent_binary, |cmd| run_with_timeout(cmd, PROBE_TIMEOUT))
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::ssh::tests::exit_status;
    use crate::commands::ssh::{TempIdentityFile, SSH_CONNECT_TIMEOUT_SECS};

    fn output(code: i32, stdout: &str, stderr: &str) -> ProbeOutput {
        ProbeOutput { status: exit_status(code), stdout: stdout.into(), stderr: stderr.into(), timed_out: false }
    }

    fn timed_out_output(stdout: &str) -> ProbeOutput {
        ProbeOutput { timed_out: true, ..output(1, stdout, "") }
    }

    #[cfg(unix)]
    fn shell(script: &str) -> Command {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", script]);
        cmd
    }

    #[cfg(windows)]
    fn shell(script: &str) -> Command {
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", script]);
        cmd
    }

    fn unreachable_probe(_: Command) -> Result<ProbeOutput, String> {
        panic!("the probe must not run")
    }

    fn args_of(cmd: &Command) -> Vec<String> {
        cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect()
    }

    #[test]
    fn binary_name_accepts_cli_names() {
        assert!(is_valid_binary_name("claude"));
        assert!(is_valid_binary_name("open-code_2.x"));
    }

    #[test]
    fn binary_name_rejects_shell_metacharacters_options_and_empty() {
        assert!(!is_valid_binary_name(""));
        assert!(!is_valid_binary_name("-rf"));
        assert!(!is_valid_binary_name("claude; rm -rf ~"));
        assert!(!is_valid_binary_name("$(id)"));
        assert!(!is_valid_binary_name("a'b"));
    }

    #[test]
    fn probe_command_runs_the_lookup_in_the_interactive_login_shell() {
        assert_eq!(
            probe_command("claude"),
            "echo __ATELIER_SSH_OK__; \"$SHELL\" -l -i -c \
             'printf '\\''\\n__ATELIER_AGENT__%s\\n'\\'' \"$(command -v '\\''claude'\\'')\"' \
             </dev/null 2>/dev/null"
        );
    }

    fn with_key(path: &str) -> HostOptions {
        HostOptions { identity_file: Some(path.into()), ..HostOptions::default() }
    }

    #[test]
    fn probe_ssh_command_is_batch_mode_unmultiplexed_and_carries_the_host_options() {
        let options = HostOptions {
            hostname: Some("10.0.0.1".into()),
            user: Some("deploy".into()),
            port: Some(2222),
            identity_file: Some("/keys/id".into()),
        };
        let args = args_of(&probe_ssh_command("prod", &options, "claude"));
        let dd = args.iter().position(|a| a == "--").unwrap();
        let before_host = &args[..dd];
        let connect_timeout = format!("ConnectTimeout={SSH_CONNECT_TIMEOUT_SECS}");
        for opt in [
            "BatchMode=yes", "ControlMaster=no", "ControlPath=none", &connect_timeout, "IdentitiesOnly=yes",
            "HostName=10.0.0.1", "User=deploy", "Port=2222",
        ] {
            assert!(before_host.iter().any(|a| a == opt), "missing {opt}");
        }
        let i = before_host.iter().position(|a| a == "-i").unwrap();
        assert_eq!(before_host[i + 1], "/keys/id");
        let batch_yes = args.iter().position(|a| a == "BatchMode=yes").unwrap();
        let batch_no = args.iter().position(|a| a == "BatchMode=no").unwrap();
        assert!(batch_yes < batch_no);
        assert_eq!(args[dd + 1], "prod");
        assert_eq!(args[dd + 2], probe_command("claude"));
    }

    #[test]
    fn probe_ssh_command_accepts_new_host_keys_like_panes_and_logs_them() {
        let args = args_of(&probe_ssh_command("prod", &HostOptions::default(), "claude"));
        let dd = args.iter().position(|a| a == "--").unwrap();
        assert!(args[..dd].iter().any(|a| a == "-v"));
        assert!(args.iter().any(|a| a == "StrictHostKeyChecking=accept-new"));
        assert!(!args.iter().any(|a| a == "StrictHostKeyChecking=yes"));
    }

    #[test]
    fn probe_ssh_command_without_host_options_passes_no_key_or_overrides() {
        let args = args_of(&probe_ssh_command("prod", &HostOptions::default(), "claude"));
        assert!(!args.iter().any(|a| a == "-i" || a.starts_with("HostName=") || a.starts_with("User=")));
    }

    const NEW_KEY_STDERR: &str = "debug1: Connecting to 10.0.0.1 [10.0.0.1] port 22.\n\
        debug1: Server host key: ssh-ed25519 SHA256:abc123\n\
        Warning: Permanently added '10.0.0.1' (ED25519) to the list of known hosts.\n\
        Authenticated to 10.0.0.1 ([10.0.0.1]:22) using \"publickey\".\n";

    #[test]
    fn parse_reports_a_newly_trusted_host_key_with_its_fingerprint() {
        let out = output(0, "__ATELIER_SSH_OK__\n__ATELIER_AGENT__/bin/claude\n", NEW_KEY_STDERR);
        assert_eq!(
            parse_probe_output(&out, "claude").0,
            CheckOutcome::Pass(
                "Authenticated without a prompt; new host key trusted (ssh-ed25519 SHA256:abc123)".into()
            )
        );
    }

    #[test]
    fn newly_trusted_host_key_fails_closed_without_every_piece_of_evidence() {
        let added = "Warning: Permanently added '10.0.0.1' (ED25519) to the list of known hosts.";
        let key = "debug1: Server host key: ssh-ed25519 SHA256:abc123";
        let auth = "Authenticated to 10.0.0.1 ([10.0.0.1]:22) using \"publickey\".";
        assert_eq!(
            newly_trusted_host_key(&[key, added, auth].join("\n")),
            Some("new host key trusted (ssh-ed25519 SHA256:abc123)".into())
        );
        assert_eq!(newly_trusted_host_key(&[key, added].join("\n")), None, "no Authenticated to");
        assert_eq!(newly_trusted_host_key(&[added, auth].join("\n")), None, "no fingerprint");
        assert_eq!(newly_trusted_host_key(&[key, auth].join("\n")), None, "no new key");
        let mention = "note: Warning: Permanently added nothing";
        assert_eq!(newly_trusted_host_key(&[key, mention, auth].join("\n")), None, "mid-line mention");
    }

    #[test]
    fn a_raw_pre_auth_banner_line_can_still_pass_as_a_new_key_notice() {
        // The documented "hard, not impossible" limit: sshd prints its Banner
        // raw before authentication, so a server can emit this exact line.
        let key = "debug1: Server host key: ssh-ed25519 SHA256:abc123";
        let banner = "Warning: Permanently added 'anything' (ED25519) to the list of known hosts.";
        let auth = "Authenticated to 10.0.0.1 ([10.0.0.1]:22) using \"publickey\".";
        assert_eq!(
            newly_trusted_host_key(&[key, banner, auth].join("\n")),
            Some("new host key trusted (ssh-ed25519 SHA256:abc123)".into())
        );
    }

    #[test]
    fn pre_auth_lines_split_at_the_first_authenticated_notice() {
        assert_eq!(
            pre_auth_lines("a\n b \nAuthenticated to x\nc\nAuthenticated to y"),
            (vec!["a", "b"], true)
        );
        assert_eq!(pre_auth_lines("a\nb"), (vec!["a", "b"], false));
    }

    #[test]
    fn decisive_line_skips_verbose_session_lines_after_a_post_auth_failure() {
        let stderr = "Authenticated to 10.0.0.1 ([10.0.0.1]:22) using \"publickey\".\n\
            bash: /bin/zsh: No such file or directory\n\
            debug1: Exit status 127\n\
            Transferred: sent 2804, received 2508 bytes, in 0.2 seconds\n\
            Bytes per second: sent 14066.1, received 12581.3\n";
        assert_eq!(decisive_line(stderr), Some("bash: /bin/zsh: No such file or directory"));
    }

    #[test]
    fn a_changed_key_warning_after_authentication_is_not_trusted() {
        let stderr = "Authenticated to 10.0.0.1 ([10.0.0.1]:22) using \"publickey\".\n\
            @    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed.\n";
        assert_eq!(host_key_failure(&output(255, "", stderr)), None);
    }

    #[test]
    fn parse_ignores_a_host_key_notice_forged_after_authentication() {
        let stderr = "debug1: Server host key: ssh-ed25519 SHA256:real\n\
            Authenticated to 10.0.0.1 ([10.0.0.1]:22) using \"publickey\".\n\
            Warning: Permanently added 'evil' (ED25519) to the list of known hosts.\n";
        let out = output(0, "__ATELIER_SSH_OK__\n", stderr);
        assert_eq!(parse_probe_output(&out, "claude").0, CheckOutcome::Pass("Authenticated without a prompt".into()));
    }

    const CHANGED_KEY_STDERR: &str =
        "@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed.\n";

    #[test]
    fn parse_warns_about_a_changed_host_key() {
        assert_eq!(
            parse_probe_output(&output(255, "", CHANGED_KEY_STDERR), "claude").0,
            CheckOutcome::Fail("Host key changed since it was trusted — verify it before reconnecting".into())
        );
    }

    #[test]
    fn parse_only_trusts_a_changed_host_key_warning_from_ssh_itself() {
        assert_eq!(
            parse_probe_output(&output(1, "", CHANGED_KEY_STDERR), "claude").0,
            CheckOutcome::Fail("Host key verification failed.".into())
        );
    }

    #[test]
    fn parse_skips_verbose_debug_lines_when_picking_the_failure_reason() {
        let stderr = "me@prod: Permission denied (publickey).\ndebug1: No more authentication methods to try.\n";
        assert_eq!(
            parse_probe_output(&output(255, "", stderr), "claude").0,
            CheckOutcome::Fail("me@prod: Permission denied (publickey).".into())
        );
    }

    fn target(hostname: Option<&str>, user: Option<&str>, port: Option<u16>) -> SshHost {
        SshHost { alias: "prod".into(), hostname: hostname.map(String::from), user: user.map(String::from), port }
    }

    fn manual(t: SshHost) -> Result<HostOptions, String> {
        probe_options(t, Some("manual"), None, || panic!("a marked row must not read the ssh config"))
    }

    #[test]
    fn probe_options_trims_blanks_to_none_and_keeps_valid_values() {
        assert_eq!(
            probe_options(target(Some("10.0.0.1"), Some(" "), Some(2222)), Some("manual"), Some(String::new()), Vec::new),
            Ok(HostOptions { hostname: Some("10.0.0.1".into()), port: Some(2222), ..HostOptions::default() })
        );
        assert_eq!(manual(target(None, None, None)), Ok(HostOptions::default()));
    }

    #[test]
    fn probe_options_rejects_invalid_values_instead_of_dropping_them() {
        assert_eq!(
            manual(target(Some("-oProxyCommand=x"), None, None)),
            Err("Invalid hostname: -oProxyCommand=x".into())
        );
        assert_eq!(manual(target(None, Some("a b"), None)), Err("Invalid user: a b".into()));
        assert_eq!(manual(target(None, None, Some(0))), Err("Port must be between 1 and 65535".into()));
    }

    #[test]
    fn probe_options_leaves_an_imported_target_to_ssh_config_but_keeps_the_key() {
        let imported = probe_options(target(Some("10.0.0.1"), Some("deploy"), None), Some("ssh-config"), Some("/k".into()), || {
            panic!("a marked row must not read the ssh config")
        });
        assert_eq!(imported, Ok(HostOptions { identity_file: Some("/k".into()), ..HostOptions::default() }));
        let legacy = probe_options(target(Some("10.0.0.1"), None, None), None, None, || {
            vec![target(Some("10.0.0.1"), None, None)]
        });
        assert_eq!(legacy, Ok(HostOptions::default()));
    }

    #[test]
    fn parse_reports_the_resolved_agent_path() {
        let out = output(0, "__ATELIER_SSH_OK__\nrc noise\n\n__ATELIER_AGENT__/usr/local/bin/claude\n", "");
        assert_eq!(
            parse_probe_output(&out, "claude"),
            (
                CheckOutcome::Pass("Authenticated without a prompt".into()),
                CheckOutcome::Pass("/usr/local/bin/claude".into())
            )
        );
    }

    #[test]
    fn parse_handles_crlf_output() {
        let out = output(0, "__ATELIER_SSH_OK__\r\n__ATELIER_AGENT__/bin/claude\r\n", "");
        assert_eq!(parse_probe_output(&out, "claude").1, CheckOutcome::Pass("/bin/claude".into()));
    }

    #[test]
    fn parse_fails_the_agent_when_command_v_finds_nothing() {
        let out = output(0, "__ATELIER_SSH_OK__\n\n__ATELIER_AGENT__\n", "");
        assert_eq!(
            parse_probe_output(&out, "claude").1,
            CheckOutcome::Fail("`claude` isn't on PATH in the login shell".into())
        );
    }

    #[test]
    fn parse_fails_the_agent_when_the_login_shell_never_reports() {
        let out = output(0, "__ATELIER_SSH_OK__\n", "");
        assert_eq!(
            parse_probe_output(&out, "claude").1,
            CheckOutcome::Fail("The login shell exited before reporting — check its rc files".into())
        );
    }

    #[test]
    fn parse_fails_the_connection_with_the_last_stderr_line_and_skips_the_agent() {
        let out = output(
            255,
            "",
            "Warning: Identity file /keys/id not accessible: No such file or directory.\nme@prod: Permission denied (publickey).\n\n",
        );
        assert_eq!(
            parse_probe_output(&out, "claude"),
            (CheckOutcome::Fail("me@prod: Permission denied (publickey).".into()), CheckOutcome::Skipped)
        );
    }

    #[test]
    fn parse_falls_back_to_the_exit_status_without_stderr() {
        let (connection, _) = parse_probe_output(&output(255, "", ""), "claude");
        let CheckOutcome::Fail(reason) = connection else { panic!("expected a failure") };
        assert!(reason.starts_with("ssh exited with status"));
    }

    #[test]
    fn invalid_identity_file_skips_the_network_checks() {
        let result = test_ssh_connection_blocking("prod", &with_key("relative/key"), "claude", unreachable_probe);
        assert_eq!(
            result,
            SshConnectionTest {
                identity: Some(CheckOutcome::Fail("Identity file must be an absolute path".into())),
                connection: CheckOutcome::Skipped,
                agent: CheckOutcome::Skipped,
            }
        );
    }

    #[test]
    fn parse_reports_an_alias_as_an_alias_not_a_path() {
        let out = output(0, "__ATELIER_SSH_OK__
__ATELIER_AGENT__alias claude='npx claude'
", "");
        assert_eq!(parse_probe_output(&out, "claude").1, CheckOutcome::Pass("Shell alias: claude='npx claude'".into()));
    }

    #[test]
    fn parse_blames_the_rc_files_when_the_login_shell_times_out_after_auth() {
        let out = timed_out_output("__ATELIER_SSH_OK__
rc noise
");
        assert_eq!(
            parse_probe_output(&out, "claude"),
            (
                CheckOutcome::Pass("Authenticated without a prompt".into()),
                CheckOutcome::Fail("Login shell didn't finish within 15s — check its rc files".into())
            )
        );
    }

    #[test]
    fn parse_keeps_a_resolved_agent_even_when_the_shell_hangs_afterwards() {
        let out = timed_out_output("__ATELIER_SSH_OK__
__ATELIER_AGENT__/bin/claude
");
        assert_eq!(parse_probe_output(&out, "claude").1, CheckOutcome::Pass("/bin/claude".into()));
    }

    #[test]
    fn parse_fails_the_connection_when_it_times_out_before_auth() {
        assert_eq!(
            parse_probe_output(&timed_out_output(""), "claude"),
            (CheckOutcome::Fail("Timed out after 15s".into()), CheckOutcome::Skipped)
        );
    }

    #[test]
    fn run_with_timeout_captures_stdout_stderr_and_status_of_a_normal_exit() {
        let out = run_with_timeout(shell("echo out&& echo err 1>&2&& exit 3"), Duration::from_secs(10)).unwrap();
        assert!(!out.timed_out);
        assert_eq!(out.status.code(), Some(3));
        assert_eq!(out.stdout.trim(), "out");
        assert_eq!(out.stderr.trim(), "err");
    }

    #[test]
    fn run_with_timeout_kills_a_hung_child_and_keeps_its_partial_output() {
        #[cfg(unix)]
        let cmd = shell("echo started; exec sleep 30");
        // A direct child, not via cmd: killing cmd would orphan a grandchild that
        // still holds the pipes open.
        #[cfg(windows)]
        let cmd = {
            let mut cmd = Command::new("ping");
            cmd.args(["-n", "30", "127.0.0.1"]);
            cmd
        };
        let started = Instant::now();
        let out = run_with_timeout(cmd, Duration::from_millis(1500)).unwrap();
        assert!(out.timed_out);
        assert!(started.elapsed() < Duration::from_secs(10));
        assert!(!out.stdout.trim().is_empty(), "partial output was discarded");
    }

    /// As the ControlMaster process does after its client was killed.
    #[cfg(unix)]
    #[test]
    fn run_with_timeout_ends_while_another_process_still_holds_the_pipes() {
        let started = Instant::now();
        let out = run_with_timeout(shell("echo started; sleep 20 & wait"), Duration::from_millis(500)).unwrap();
        assert!(out.timed_out);
        assert_eq!(out.stdout.trim(), "started");
        let exited = run_with_timeout(shell("echo done; sleep 20 & exit 3"), Duration::from_millis(500)).unwrap();
        assert_eq!((exited.status.code(), exited.stdout.trim(), exited.timed_out), (Some(3), "done", false));
        assert!(started.elapsed() < Duration::from_secs(15), "waited for the process that holds the pipes");
    }

    #[cfg(unix)]
    #[test]
    fn run_with_timeout_keeps_a_large_output_whole() {
        let out = run_with_timeout(shell("head -c 3000000 /dev/zero | tr '\\0' x"), Duration::from_secs(20)).unwrap();
        assert_eq!(out.stdout.len(), 3_000_000);
    }

    #[test]
    fn run_with_timeout_reports_a_spawn_failure() {
        let err = run_with_timeout(Command::new("atelier-no-such-binary"), Duration::from_secs(1)).err().unwrap();
        assert!(err.starts_with("Couldn't start ssh:"), "{err}");
    }

    #[test]
    fn without_an_identity_file_the_network_checks_run() {
        let mut probed = None;
        let result = test_ssh_connection_blocking("prod", &HostOptions::default(), "claude", |cmd| {
            probed = Some(args_of(&cmd));
            Ok(output(0, "__ATELIER_SSH_OK__
__ATELIER_AGENT__/bin/claude
", ""))
        });
        assert_eq!(
            result,
            SshConnectionTest {
                identity: None,
                connection: CheckOutcome::Pass("Authenticated without a prompt".into()),
                agent: CheckOutcome::Pass("/bin/claude".into()),
            }
        );
        assert!(probed.unwrap().iter().any(|a| a == "prod"));
    }

    #[test]
    fn a_valid_identity_file_passes_and_is_handed_to_the_probe() {
        let key = TempIdentityFile::new("connection-test");
        let key = key.path();
        let result = test_ssh_connection_blocking("prod", &with_key(&key), "claude", |cmd| {
            assert!(args_of(&cmd).iter().any(|a| *a == key));
            Ok(output(0, "__ATELIER_SSH_OK__
__ATELIER_AGENT__/bin/claude
", ""))
        });
        assert_eq!(result.identity, Some(CheckOutcome::Pass("Key file found".into())));
    }

    #[test]
    fn a_probe_that_cannot_run_fails_the_connection_and_skips_the_agent() {
        let result = test_ssh_connection_blocking("prod", &HostOptions::default(), "claude", |_| Err("Couldn't start ssh: nope".into()));
        assert_eq!(result.connection, CheckOutcome::Fail("Couldn't start ssh: nope".into()));
        assert_eq!(result.agent, CheckOutcome::Skipped);
    }

    #[test]
    fn the_command_rejects_an_invalid_agent_binary_before_probing() {
        let result = tauri::async_runtime::block_on(test_ssh_connection("prod".into(), None, None, None, None, None, "a;b".into()));
        assert_eq!(result.unwrap_err(), "Invalid agent binary name: a;b");
    }

    #[test]
    fn blank_identity_files_from_the_frontend_mean_none() {
        assert_eq!(non_blank(Some(String::new())), None);
        assert_eq!(non_blank(Some("  ".into())), None);
        assert_eq!(non_blank(None), None);
        assert_eq!(non_blank(Some("/keys/id".into())), Some("/keys/id".into()));
    }

    #[test]
    fn outcomes_serialize_as_status_and_detail() {
        assert_eq!(
            serde_json::to_value(CheckOutcome::Fail("boom".into())).unwrap(),
            serde_json::json!({ "status": "fail", "detail": "boom" })
        );
        assert_eq!(serde_json::to_value(CheckOutcome::Skipped).unwrap(), serde_json::json!({ "status": "skipped" }));
    }
}
