use crate::commands::ssh::{
    is_valid_ssh_hostname, is_valid_ssh_user, shell_quote, ssh_exec_with_host_options, validate_identity_file,
    HostOptions,
};
use serde::Serialize;
use std::io::Read;
use std::process::{Command, ExitStatus, Stdio};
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

struct ProbeOutput {
    status: ExitStatus,
    stdout: String,
    stderr: String,
    timed_out: bool,
}

/// The agent binary is interpolated into a remote shell command, so it's
/// limited to the characters a CLI name actually uses.
fn is_valid_binary_name(name: &str) -> bool {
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
/// `StrictHostKeyChecking=yes` (ahead of the shared `accept-new`, so it wins)
/// makes a never-seen host key fail the test instead of being pinned silently:
/// the test is the one place the user is looking, so it's where a hostname
/// that reaches the wrong machine should surface.
fn probe_ssh_command(host: &str, options: &HostOptions, agent_binary: &str) -> Command {
    ssh_exec_with_host_options(
        host,
        &probe_command(agent_binary),
        &[
            "-o", "BatchMode=yes",
            "-o", "StrictHostKeyChecking=yes",
            "-o", "ControlMaster=no",
            "-o", "ControlPath=none",
        ],
        options,
    )
}

fn read_pipe(pipe: Option<impl Read>) -> String {
    let mut buf = Vec::new();
    if let Some(mut pipe) = pipe {
        let _ = pipe.read_to_end(&mut buf);
    }
    String::from_utf8_lossy(&buf).into_owned()
}

/// On timeout the child is killed but whatever it printed is kept: a hang
/// after the SSH_OK marker means auth worked and the remote rc files stalled.
fn run_with_timeout(mut cmd: Command, timeout: Duration) -> Result<ProbeOutput, String> {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("Couldn't start ssh: {e}"))?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let stdout_reader = thread::spawn(move || read_pipe(stdout));
    let stderr_reader = thread::spawn(move || read_pipe(stderr));
    let deadline = Instant::now() + timeout;
    let (status, timed_out) = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break (status, false);
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            break (child.wait().map_err(|e| e.to_string())?, true);
        }
        thread::sleep(PROBE_POLL_INTERVAL);
    };
    Ok(ProbeOutput {
        status,
        stdout: stdout_reader.join().unwrap_or_default(),
        stderr: stderr_reader.join().unwrap_or_default(),
        timed_out,
    })
}

fn decisive_line(stderr: &str) -> Option<&str> {
    stderr.lines().map(str::trim).filter(|line| !line.is_empty()).last()
}

/// ssh's own wording (OpenSSH and Win32-OpenSSH alike); its last line is just
/// "Host key verification failed.", which doesn't say what to do about it.
fn host_key_failure(stderr: &str) -> Option<String> {
    if !stderr.contains("Host key verification failed") {
        return None;
    }
    Some(if stderr.contains("REMOTE HOST IDENTIFICATION HAS CHANGED") {
        "Host key changed since it was trusted — verify it before reconnecting".into()
    } else {
        "Unknown host key — connect once from a terminal to trust it".into()
    })
}

fn parse_probe_output(output: &ProbeOutput, agent_binary: &str) -> (CheckOutcome, CheckOutcome) {
    let mut lines = output.stdout.lines().map(str::trim);
    let timeout_secs = PROBE_TIMEOUT.as_secs();
    if !lines.clone().any(|line| line == SSH_OK_MARKER) {
        let reason = if output.timed_out {
            format!("Timed out after {timeout_secs}s")
        } else {
            host_key_failure(&output.stderr)
                .or_else(|| decisive_line(&output.stderr).map(String::from))
                .unwrap_or_else(|| format!("ssh exited with status {}", output.status))
        };
        return (CheckOutcome::Fail(reason), CheckOutcome::Skipped);
    }
    let connection = CheckOutcome::Pass("Authenticated without a prompt".into());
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

/// The dialog's unsaved values, checked like the registry's but rejected
/// rather than dropped: silently testing a different target than the one on
/// screen would make a pass meaningless.
fn probe_options(
    hostname: Option<String>,
    user: Option<String>,
    port: Option<u16>,
    identity_file: Option<String>,
) -> Result<HostOptions, String> {
    let hostname = non_blank(hostname);
    let user = non_blank(user);
    if let Some(h) = hostname.as_deref().filter(|h| !is_valid_ssh_hostname(h)) {
        return Err(format!("Invalid hostname: {h}"));
    }
    if let Some(u) = user.as_deref().filter(|u| !is_valid_ssh_user(u)) {
        return Err(format!("Invalid user: {u}"));
    }
    if port == Some(0) {
        return Err("Port must be between 1 and 65535".into());
    }
    Ok(HostOptions { hostname, user, port, identity_file: non_blank(identity_file) })
}

#[tauri::command]
pub async fn test_ssh_connection(
    host: String,
    hostname: Option<String>,
    user: Option<String>,
    port: Option<u16>,
    identity_file: Option<String>,
    agent_binary: String,
) -> Result<SshConnectionTest, String> {
    if !is_valid_binary_name(&agent_binary) {
        return Err(format!("Invalid agent binary name: {agent_binary}"));
    }
    let options = probe_options(hostname, user, port, identity_file)?;
    tauri::async_runtime::spawn_blocking(move || {
        test_ssh_connection_blocking(&host, &options, &agent_binary, |cmd| run_with_timeout(cmd, PROBE_TIMEOUT))
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::ssh::TempIdentityFile;

    #[cfg(unix)]
    fn exit_status(code: i32) -> ExitStatus {
        use std::os::unix::process::ExitStatusExt;
        ExitStatus::from_raw(code << 8)
    }

    #[cfg(windows)]
    fn exit_status(code: i32) -> ExitStatus {
        use std::os::windows::process::ExitStatusExt;
        ExitStatus::from_raw(code as u32)
    }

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
        for opt in [
            "BatchMode=yes", "ControlMaster=no", "ControlPath=none", "ConnectTimeout=5", "IdentitiesOnly=yes",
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
    fn probe_ssh_command_checks_host_keys_strictly_ahead_of_the_shared_accept_new() {
        let args = args_of(&probe_ssh_command("prod", &HostOptions::default(), "claude"));
        let strict = args.iter().position(|a| a == "StrictHostKeyChecking=yes").unwrap();
        let accept_new = args.iter().position(|a| a == "StrictHostKeyChecking=accept-new").unwrap();
        assert!(strict < accept_new);
    }

    #[test]
    fn probe_ssh_command_without_host_options_passes_no_key_or_overrides() {
        let args = args_of(&probe_ssh_command("prod", &HostOptions::default(), "claude"));
        assert!(!args.iter().any(|a| a == "-i" || a.starts_with("HostName=") || a.starts_with("User=")));
    }

    #[test]
    fn parse_explains_an_unknown_host_key() {
        let out = output(
            255,
            "",
            "No ED25519 host key is known for 10.0.0.1 and you have requested strict checking.\nHost key verification failed.\n",
        );
        assert_eq!(
            parse_probe_output(&out, "claude"),
            (
                CheckOutcome::Fail("Unknown host key — connect once from a terminal to trust it".into()),
                CheckOutcome::Skipped
            )
        );
    }

    #[test]
    fn parse_warns_about_a_changed_host_key() {
        let out = output(
            255,
            "",
            "@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed.\n",
        );
        assert_eq!(
            parse_probe_output(&out, "claude").0,
            CheckOutcome::Fail("Host key changed since it was trusted — verify it before reconnecting".into())
        );
    }

    #[test]
    fn probe_options_trims_blanks_to_none_and_keeps_valid_values() {
        assert_eq!(
            probe_options(Some("10.0.0.1".into()), Some(" ".into()), Some(2222), Some(String::new())),
            Ok(HostOptions { hostname: Some("10.0.0.1".into()), port: Some(2222), ..HostOptions::default() })
        );
        assert_eq!(probe_options(None, None, None, None), Ok(HostOptions::default()));
    }

    #[test]
    fn probe_options_rejects_invalid_values_instead_of_dropping_them() {
        assert_eq!(
            probe_options(Some("-oProxyCommand=x".into()), None, None, None),
            Err("Invalid hostname: -oProxyCommand=x".into())
        );
        assert_eq!(probe_options(None, Some("a b".into()), None, None), Err("Invalid user: a b".into()));
        assert_eq!(probe_options(None, None, Some(0), None), Err("Port must be between 1 and 65535".into()));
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
        let result = tauri::async_runtime::block_on(test_ssh_connection("prod".into(), None, None, None, None, "a;b".into()));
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
