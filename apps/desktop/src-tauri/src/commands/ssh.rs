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
        path.replace('\'', "'\\''")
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
