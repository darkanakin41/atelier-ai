use crate::commands::ssh::{ensure_registered_host, shell_quote, ssh_error_message, ssh_exec, HostCheck};
use crate::commands::ssh_connection_test::{is_valid_binary_name, run_with_timeout};
use serde::Serialize;
use std::process::Command;
use std::time::Duration;

#[cfg(target_os = "windows")]
fn resolver_command(name: &str) -> Command {
    let mut cmd = Command::new("where");
    cmd.arg(name);
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    cmd
}

#[cfg(not(target_os = "windows"))]
fn resolver_command(name: &str) -> Command {
    let mut cmd = Command::new("which");
    cmd.arg(name);
    cmd
}

fn binary_resolves_blocking(name: &str) -> bool {
    resolver_command(name)
        .output()
        .is_ok_and(|output| output.status.success())
}

#[tauri::command]
pub async fn check_agent_binary(name: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || binary_resolves_blocking(&name))
        .await
        .unwrap_or(false)
}

const AGENT_MARKER: &str = "__ATELIER_AGENT__";
const OS_MARKER: &str = "__ATELIER_OS__";

#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DetectedAgent {
    binary: String,
    path: Option<String>,
    version: Option<String>,
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct MachineAgents {
    os: Option<String>,
    arch: Option<String>,
    agents: Vec<DetectedAgent>,
}

/// Where the vendors' native installers put the binary. A non-login SSH
/// shell often lacks these on PATH, so they are checked before PATH.
pub(crate) const INSTALL_DIRS: [&str; 2] = [".local/bin", ".opencode/bin"];

const DETECTION_TIMEOUT: Duration = Duration::from_secs(20);
const LOCAL_VERSION_TIMEOUT: Duration = Duration::from_secs(10);

fn extract_version(line: &str) -> Option<String> {
    line.split_whitespace()
        .map(|token| token.trim_start_matches('v').trim_end_matches(|c: char| !c.is_ascii_alphanumeric()))
        .find(|token| token.starts_with(|c: char| c.is_ascii_digit()) && token.contains('.'))
        .map(str::to_string)
}

fn validate_binaries(binaries: &[String]) -> Result<(), String> {
    match binaries.iter().find(|b| !is_valid_binary_name(b)) {
        Some(bad) => Err(format!("Invalid agent binary name: {bad}")),
        None => Ok(()),
    }
}

fn check_detection_inputs(check_host: HostCheck, host: Option<&str>, binaries: &[String]) -> Result<(), String> {
    check_host(host)?;
    validate_binaries(binaries)
}

/// One line per binary (`marker binary TAB path TAB version`), then the OS.
/// `--version` reads /dev/null so a CLI that prompts can't hang the probe.
fn detection_script(binaries: &[String]) -> String {
    let list = binaries.iter().map(|b| shell_quote(b)).collect::<Vec<_>>().join(" ");
    let candidates = INSTALL_DIRS
        .iter()
        .map(|dir| format!("\"$HOME/{dir}/$b\""))
        .collect::<Vec<_>>()
        .join(" ");
    format!(
        "for b in {list}; do \
           p=''; \
           for c in {candidates}; do if [ -x \"$c\" ]; then p=\"$c\"; break; fi; done; \
           if [ -z \"$p\" ]; then p=\"$(command -v \"$b\" 2>/dev/null)\"; fi; \
           v=''; \
           if [ -n \"$p\" ]; then v=\"$(\"$p\" --version </dev/null 2>/dev/null | head -n 1)\"; fi; \
           printf '{AGENT_MARKER}%s\\t%s\\t%s\\n' \"$b\" \"$p\" \"$v\"; \
         done; \
         os=''; if [ -r /etc/os-release ]; then os=\"$(. /etc/os-release && echo \"$PRETTY_NAME\")\"; fi; \
         if [ -z \"$os\" ]; then os=\"$(uname -s)\"; fi; \
         printf '{OS_MARKER}%s\\t%s\\n' \"$os\" \"$(uname -m)\""
    )
}

fn non_empty(value: &str) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_string())
}

fn parse_detection_output(stdout: &str) -> MachineAgents {
    let mut report = MachineAgents::default();
    for line in stdout.lines() {
        if let Some(rest) = line.strip_prefix(AGENT_MARKER) {
            let mut fields = rest.splitn(3, '\t');
            let binary = fields.next().unwrap_or_default().to_string();
            let path = fields.next().and_then(non_empty);
            let version = fields.next().and_then(extract_version);
            report.agents.push(DetectedAgent { binary, path, version });
        } else if let Some(rest) = line.strip_prefix(OS_MARKER) {
            let (os, arch) = rest.split_once('\t').unwrap_or((rest, ""));
            report.os = non_empty(os);
            report.arch = non_empty(arch);
        }
    }
    report
}

/// Runs through the interactive login shell remote panes use, so a PATH set
/// in `~/.zshrc` counts for the fallback lookup.
fn detect_remote_agents(host: &str, binaries: &[String]) -> Result<MachineAgents, String> {
    let remote_cmd = format!(
        "\"$SHELL\" -l -i -c {} </dev/null 2>/dev/null",
        shell_quote(&detection_script(binaries))
    );
    let output = run_with_timeout(ssh_exec(host, &remote_cmd), DETECTION_TIMEOUT)?;
    if output.timed_out {
        return Err("timeout".to_string());
    }
    if !output.status.success() {
        return Err(ssh_error_message(&output.stderr, output.status));
    }
    Ok(parse_detection_output(&output.stdout))
}

#[cfg(target_os = "windows")]
pub(crate) fn hide_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn hide_window(_cmd: &mut Command) {}

/// `where` lists an npm shim's extensionless sh script before its `.cmd`;
/// only the latter runs on Windows.
fn pick_resolved_path(stdout: &str, windows: bool) -> Option<String> {
    let lines: Vec<&str> = stdout.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let runnable = |line: &&&str| {
        let lower = line.to_ascii_lowercase();
        [".exe", ".cmd", ".bat"].iter().any(|ext| lower.ends_with(ext))
    };
    let picked = if windows { lines.iter().find(runnable).or(lines.first()) } else { lines.first() };
    picked.map(|line| line.to_string())
}

pub(crate) fn local_agent_path(binary: &str) -> Option<String> {
    if let Some(home) = dirs::home_dir() {
        let file = format!("{binary}{}", std::env::consts::EXE_SUFFIX);
        if let Some(found) = INSTALL_DIRS.iter().map(|dir| home.join(dir).join(&file)).find(|p| p.is_file()) {
            return Some(found.display().to_string());
        }
    }
    let output = resolver_command(binary).output().ok().filter(|o| o.status.success())?;
    pick_resolved_path(&String::from_utf8_lossy(&output.stdout), cfg!(target_os = "windows"))
}

fn local_agent_version(path: &str) -> Option<String> {
    let mut cmd = Command::new(path);
    cmd.arg("--version");
    hide_window(&mut cmd);
    let output = run_with_timeout(cmd, LOCAL_VERSION_TIMEOUT).ok()?;
    output.stdout.lines().next().and_then(extract_version)
}

fn detect_local_agents(binaries: &[String]) -> MachineAgents {
    let info = os_info::get();
    let agents = binaries
        .iter()
        .map(|binary| {
            let path = local_agent_path(binary);
            let version = path.as_deref().and_then(local_agent_version);
            DetectedAgent { binary: binary.clone(), path, version }
        })
        .collect();
    MachineAgents {
        os: Some(format!("{} {}", info.os_type(), info.version())),
        arch: Some(std::env::consts::ARCH.to_string()),
        agents,
    }
}

/// Which agent CLIs a machine has, with their versions, and its OS. `host`
/// is an SSH alias; `None` is this machine.
#[tauri::command]
pub async fn detect_machine_agents(host: Option<String>, binaries: Vec<String>) -> Result<MachineAgents, String> {
    check_detection_inputs(ensure_registered_host, host.as_deref(), &binaries)?;
    tauri::async_runtime::spawn_blocking(move || match host {
        Some(host) => detect_remote_agents(&host, &binaries),
        None => Ok(detect_local_agents(&binaries)),
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_version_takes_the_first_version_token() {
        assert_eq!(extract_version("2.1.211 (Claude Code)"), Some("2.1.211".into()));
        assert_eq!(extract_version("codex-cli 0.46.0"), Some("0.46.0".into()));
        assert_eq!(extract_version("v1.2.3"), Some("1.2.3".into()));
        assert_eq!(extract_version("opencode version 0.15.2,"), Some("0.15.2".into()));
    }

    #[test]
    fn extract_version_is_none_without_a_dotted_number() {
        assert_eq!(extract_version(""), None);
        assert_eq!(extract_version("command not found"), None);
        assert_eq!(extract_version("build 42"), None);
    }

    #[test]
    fn detection_script_checks_install_dirs_before_path() {
        let script = detection_script(&["claude".to_string()]);
        let local_bin = script.find("$HOME/.local/bin/").unwrap();
        let opencode_bin = script.find("$HOME/.opencode/bin/").unwrap();
        let path_lookup = script.find("command -v").unwrap();
        assert!(local_bin < path_lookup && opencode_bin < path_lookup);
        assert!(script.contains("for b in 'claude'; do"));
        assert!(script.contains(OS_MARKER));
    }

    #[test]
    fn detection_script_quotes_every_binary() {
        let script = detection_script(&["claude".to_string(), "opencode".to_string()]);
        assert!(script.contains("for b in 'claude' 'opencode'; do"));
    }

    #[test]
    fn parse_detection_output_reads_marker_lines_and_skips_rc_noise() {
        let stdout = "Welcome to forge\n\
            __ATELIER_AGENT__claude\t/home/dev/.local/bin/claude\t2.1.40 (Claude Code)\n\
            __ATELIER_AGENT__opencode\t\t\n\
            __ATELIER_OS__Ubuntu 24.04.1 LTS\tx86_64\n";
        let report = parse_detection_output(stdout);
        assert_eq!(report.os.as_deref(), Some("Ubuntu 24.04.1 LTS"));
        assert_eq!(report.arch.as_deref(), Some("x86_64"));
        assert_eq!(
            report.agents,
            vec![
                DetectedAgent {
                    binary: "claude".into(),
                    path: Some("/home/dev/.local/bin/claude".into()),
                    version: Some("2.1.40".into()),
                },
                DetectedAgent { binary: "opencode".into(), path: None, version: None },
            ]
        );
    }

    #[test]
    fn parse_detection_output_keeps_an_installed_agent_whose_version_is_unreadable() {
        let report = parse_detection_output("__ATELIER_AGENT__pi\t/usr/bin/pi\tSegmentation fault\n");
        assert_eq!(
            report.agents,
            vec![DetectedAgent { binary: "pi".into(), path: Some("/usr/bin/pi".into()), version: None }]
        );
        assert_eq!(report.os, None);
    }

    #[cfg(unix)]
    #[test]
    fn detection_script_runs_in_a_posix_shell() {
        let output = Command::new("sh")
            .arg("-c")
            .arg(detection_script(&["sh".to_string(), "atelier-missing-cli".to_string()]))
            .output()
            .unwrap();
        let report = parse_detection_output(&String::from_utf8_lossy(&output.stdout));
        assert_eq!(report.agents.len(), 2);
        assert!(report.agents[0].path.is_some());
        assert_eq!(report.agents[1].path, None);
        assert!(report.os.is_some() && report.arch.is_some());
    }

    #[test]
    fn pick_resolved_path_prefers_a_runnable_shim_on_windows() {
        let stdout = "C:\\npm\\claude\r\nC:\\npm\\claude.cmd\r\n";
        assert_eq!(pick_resolved_path(stdout, true), Some("C:\\npm\\claude.cmd".into()));
        assert_eq!(pick_resolved_path(stdout, false), Some("C:\\npm\\claude".into()));
        assert_eq!(pick_resolved_path("/usr/bin/pi\n", false), Some("/usr/bin/pi".into()));
        assert_eq!(pick_resolved_path("", true), None);
    }

    #[test]
    fn invalid_binary_names_are_rejected_before_reaching_a_shell() {
        assert!(validate_binaries(&["claude".to_string(), "pi".to_string()]).is_ok());
        assert!(validate_binaries(&["claude; rm -rf ~".to_string()]).is_err());
        assert!(validate_binaries(&["-x".to_string()]).is_err());
    }

    #[test]
    fn detection_on_an_unregistered_host_is_refused_before_anything_runs() {
        let claude = ["claude".to_string()];
        assert_eq!(
            check_detection_inputs(ensure_registered_host, Some("forge"), &claude),
            Err("forge is not a registered SSH host".to_string())
        );
        assert!(check_detection_inputs(ensure_registered_host, None, &claude).is_ok());
        assert!(check_detection_inputs(|_| Ok(()), Some("forge"), &claude).is_ok());
        assert!(check_detection_inputs(|_| Ok(()), Some("forge"), &["a;b".to_string()]).is_err());
    }
}
