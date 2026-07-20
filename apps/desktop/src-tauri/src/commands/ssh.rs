use serde::Serialize;
use std::path::Path;
use std::process::{Command, Output};

pub fn ssh_command() -> Command {
    let mut cmd = Command::new("ssh");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd
}

/// Build an ssh Command with the standard option block and `--` before the host,
/// so a host beginning with `-` can never be parsed as an ssh option. `extra_opts`
/// are prepended (e.g. `-C`, keepalive tuning) before the shared options.
pub fn ssh_exec_opts(host: &str, remote_cmd: &str, extra_opts: &[&str]) -> Command {
    let mut cmd = ssh_command();
    cmd.args(extra_opts);
    cmd.args([
        "-o", "ConnectTimeout=5",
        "-o", "BatchMode=no",
        "-o", "StrictHostKeyChecking=accept-new",
        "--",
        host,
        remote_cmd,
    ]);
    cmd
}

pub fn ssh_exec(host: &str, remote_cmd: &str) -> Command {
    ssh_exec_opts(host, remote_cmd, &[])
}

/// Escape a string for embedding inside single quotes in a POSIX shell command
/// (`'...'`). Returns the escaped content only — callers wrap it in the quotes
/// themselves (e.g. `format!("'{}'", shell_escape(s))`).
pub fn shell_escape(s: &str) -> String {
    s.replace('\'', "'\\''")
}

/// Escape and wrap `s` in single quotes, for call sites that need a
/// standalone pre-quoted value (e.g. passed whole to another function).
pub fn shell_quote(s: &str) -> String {
    format!("'{}'", shell_escape(s))
}

/// Build an ssh Command with connection multiplexing against `control_path`, so
/// repeated calls against the same path reuse one TCP/auth handshake instead of
/// paying for a fresh negotiation every time (used by status_watch_remote_start's
/// 1s poll loop, which otherwise spawns a brand-new ssh process every tick).
/// ControlMaster=auto degrades to a plain connection if the control socket can't
/// be created (e.g. a platform/path without AF_UNIX support), so this is safe to
/// use unconditionally.
pub fn ssh_exec_multiplexed(host: &str, remote_cmd: &str, control_path: &Path) -> Command {
    let control_opt = format!("ControlPath={}", control_path.display());
    ssh_exec_opts(
        host,
        remote_cmd,
        &["-o", "ControlMaster=auto", "-o", &control_opt, "-o", "ControlPersist=30"],
    )
}

/// Best-effort: ask the multiplexed master for `control_path` to exit, so a
/// stopped watch doesn't leave it lingering for the full ControlPersist window.
pub fn ssh_close_multiplexed(host: &str, control_path: &Path) -> Result<(), String> {
    let output = ssh_close_command(host, control_path)
        .output()
        .map_err(|e| e.to_string())?;
    check_ssh_output(&output)
}

fn ssh_close_command(host: &str, control_path: &Path) -> Command {
    let control_opt = format!("ControlPath={}", control_path.display());
    let mut cmd = ssh_command();
    cmd.args(["-o", "ControlMaster=auto", "-o", &control_opt, "-O", "exit", "--", host]);
    cmd
}

/// Map a finished ssh process to `Ok(())` or the trimmed stderr (falling back to
/// the exit status when stderr is empty).
pub fn check_ssh_output(output: &Output) -> Result<(), String> {
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(if stderr.is_empty() {
        format!("ssh exited with status {}", output.status)
    } else {
        stderr
    })
}

#[derive(Serialize, Debug, PartialEq)]
pub struct SshHost {
    pub alias: String,
    pub hostname: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
}

fn parse_ssh_config(content: &str) -> Vec<SshHost> {
    let mut hosts: Vec<SshHost> = Vec::new();
    let mut current: Option<SshHost> = None;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }

        let (key, value) = match line.split_once(|c: char| c.is_whitespace()) {
            Some(pair) => (pair.0.to_lowercase(), pair.1.trim().to_string()),
            None => continue,
        };

        if key == "host" {
            if let Some(prev) = current.take() {
                hosts.push(prev);
            }
            if value.contains('*') || value.contains('!') {
                current = None;
            } else {
                current = Some(SshHost {
                    alias: value,
                    hostname: None,
                    user: None,
                    port: None,
                });
            }
        } else if let Some(ref mut host) = current {
            match key.as_str() {
                "hostname" => host.hostname = Some(value),
                "user" => host.user = Some(value),
                "port" => host.port = value.parse().ok(),
                _ => {}
            }
        }
    }
    if let Some(last) = current {
        hosts.push(last);
    }

    hosts
}

#[tauri::command]
pub fn read_ssh_hosts() -> Vec<SshHost> {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_default();
    let config_path = Path::new(&home).join(".ssh").join("config");

    let Ok(content) = std::fs::read_to_string(&config_path) else {
        return vec![];
    };

    parse_ssh_config(&content)
}

fn remote_ls_blocking(host: &str, path: &str) -> Result<Vec<String>, String> {
    let remote_cmd = format!(
        "find '{}' -maxdepth 1 -mindepth 1 -type d -printf '%P\\n' 2>/dev/null | sort",
        shell_escape(path)
    );

    let output = ssh_exec(host, &remote_cmd)
        .output()
        .map_err(|e| e.to_string())?;
    check_ssh_output(&output)?;

    let dirs = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter(|l| !l.is_empty())
        .map(String::from)
        .collect();

    Ok(dirs)
}

#[tauri::command]
pub async fn remote_ls(host: String, path: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || remote_ls_blocking(&host, &path))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn exit_status(code: i32) -> std::process::ExitStatus {
        #[cfg(windows)]
        {
            use std::os::windows::process::ExitStatusExt;
            std::process::ExitStatus::from_raw(code as u32)
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::ExitStatusExt;
            std::process::ExitStatus::from_raw(code)
        }
    }

    fn output(code: i32, stdout: &str, stderr: &str) -> Output {
        Output {
            status: exit_status(code),
            stdout: stdout.as_bytes().to_vec(),
            stderr: stderr.as_bytes().to_vec(),
        }
    }

    #[test]
    fn shell_escape_empty_string() {
        assert_eq!(shell_escape(""), "");
    }

    #[test]
    fn shell_escape_plain_string_is_unchanged() {
        assert_eq!(shell_escape("plain/path"), "plain/path");
    }

    #[test]
    fn shell_escape_single_quote() {
        assert_eq!(shell_escape("it's"), "it'\\''s");
    }

    #[test]
    fn shell_escape_double_quote_is_unchanged() {
        assert_eq!(shell_escape("say \"hi\""), "say \"hi\"");
    }

    #[test]
    fn shell_escape_mixed_single_and_double_quotes() {
        assert_eq!(shell_escape("it's a \"test\""), "it'\\''s a \"test\"");
    }

    #[test]
    fn shell_quote_wraps_escaped_content_in_single_quotes() {
        assert_eq!(shell_quote("plain"), "'plain'");
        assert_eq!(shell_quote("it's"), "'it'\\''s'");
    }

    #[test]
    fn check_ssh_output_ok_on_success() {
        assert!(check_ssh_output(&output(0, "payload", "warning")).is_ok());
    }

    #[test]
    fn check_ssh_output_uses_trimmed_stderr_on_failure() {
        let err = check_ssh_output(&output(1, "", "  connection refused\n")).unwrap_err();
        assert_eq!(err, "connection refused");
    }

    #[test]
    fn check_ssh_output_falls_back_to_status_when_stderr_empty() {
        let err = check_ssh_output(&output(1, "", "   \n")).unwrap_err();
        assert!(err.starts_with("ssh exited with status"));
    }

    #[test]
    fn ssh_exec_places_double_dash_immediately_before_host() {
        let cmd = ssh_exec("-weirdhost", "echo hi");
        let args: Vec<String> = cmd
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        let dd = args.iter().position(|a| a == "--").expect("`--` present");
        assert_eq!(args[dd + 1], "-weirdhost");
        assert_eq!(args[dd + 2], "echo hi");
    }

    #[test]
    fn ssh_exec_multiplexed_includes_control_master_options() {
        let cmd = ssh_exec_multiplexed("host", "echo hi", Path::new("/tmp/atelier-ssh-test.sock"));
        let args: Vec<String> = cmd
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert!(args.iter().any(|a| a == "ControlMaster=auto"));
        assert!(args.iter().any(|a| a == "ControlPath=/tmp/atelier-ssh-test.sock"));
        assert!(args.iter().any(|a| a == "ControlPersist=30"));
        let dd = args.iter().position(|a| a == "--").expect("`--` present");
        assert_eq!(args[dd + 1], "host");
        assert_eq!(args[dd + 2], "echo hi");
    }

    #[test]
    fn ssh_close_multiplexed_builds_exit_command() {
        let cmd = ssh_close_command("host", Path::new("/tmp/atelier-ssh-test.sock"));
        let args: Vec<String> = cmd
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert!(args.iter().any(|a| a == "ControlMaster=auto"));
        assert!(args.iter().any(|a| a == "ControlPath=/tmp/atelier-ssh-test.sock"));
        let o = args.iter().position(|a| a == "-O").expect("`-O` present");
        assert_eq!(args[o + 1], "exit");
        let dd = args.iter().position(|a| a == "--").expect("`--` present");
        assert_eq!(args[dd + 1], "host");
    }

    #[test]
    fn parses_host_with_all_fields() {
        let cfg = "Host prod\n  HostName 10.0.0.1\n  User deploy\n  Port 2222\n";
        assert_eq!(
            parse_ssh_config(cfg),
            vec![SshHost {
                alias: "prod".into(),
                hostname: Some("10.0.0.1".into()),
                user: Some("deploy".into()),
                port: Some(2222),
            }]
        );
    }

    #[test]
    fn skips_wildcard_and_negated_hosts() {
        let cfg = "Host *\n  User all\nHost !bad\n  User none\nHost good\n  HostName h\n";
        let hosts = parse_ssh_config(cfg);
        assert_eq!(hosts.len(), 1);
        assert_eq!(hosts[0].alias, "good");
    }

    #[test]
    fn wildcard_host_does_not_absorb_following_host_directives() {
        // A skipped `Host *` block must not attach its HostName/User to the next host.
        let cfg = "Host *\n  User global\nHost real\n  HostName r\n";
        let hosts = parse_ssh_config(cfg);
        assert_eq!(hosts.len(), 1);
        assert_eq!(hosts[0].user, None);
        assert_eq!(hosts[0].hostname.as_deref(), Some("r"));
    }

    #[test]
    fn keys_are_case_insensitive_and_comments_ignored() {
        let cfg = "# a comment\nHOST web\n  hostname example.com\n  PORT 22\n";
        assert_eq!(
            parse_ssh_config(cfg),
            vec![SshHost {
                alias: "web".into(),
                hostname: Some("example.com".into()),
                user: None,
                port: Some(22),
            }]
        );
    }

    #[test]
    fn invalid_port_is_dropped() {
        let cfg = "Host h\n  Port notanumber\n";
        assert_eq!(parse_ssh_config(cfg)[0].port, None);
    }

    #[test]
    fn directives_before_any_host_are_ignored() {
        let cfg = "User orphan\nHost h\n  HostName x\n";
        let hosts = parse_ssh_config(cfg);
        assert_eq!(hosts.len(), 1);
        assert_eq!(hosts[0].user, None);
    }

    #[test]
    fn empty_config_yields_no_hosts() {
        assert_eq!(parse_ssh_config(""), vec![]);
    }
}
