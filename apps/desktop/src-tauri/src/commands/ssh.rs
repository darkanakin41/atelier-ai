use crate::commands::agent_sync::lead_process_group;
use crate::commands::ssh_connection_test::output_with_timeout;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::Read;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::State;
use tauri_plugin_store::{Store, StoreExt};

pub fn ssh_command() -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new("ssh");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd
}

const SSH_HOSTS_STORE_FILE: &str = "ssh-hosts.json";

/// The same in-memory store instance the frontend's `LazyStore("ssh-hosts.json")`
/// (`store/sshHosts.ts`) writes to — tauri-plugin-store hands back the
/// already-loaded instance for a path — so every ssh spawn reads the current
/// host registry with no separate sync step.
static SSH_HOSTS_STORE: OnceLock<Arc<Store<tauri::Wry>>> = OnceLock::new();

pub fn init_ssh_host_registry(app: &tauri::AppHandle) {
    if let Ok(store) = app.store(SSH_HOSTS_STORE_FILE) {
        let _ = SSH_HOSTS_STORE.set(store);
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegisteredHost {
    alias: String,
    hostname: Option<String>,
    user: Option<String>,
    port: Option<serde_json::Value>,
    identity_file: Option<String>,
    source: Option<String>,
}

/// `SshHost.source` for a row imported from `~/.ssh/config` and not edited since.
const SSH_CONFIG_SOURCE: &str = "ssh-config";

/// The per-host ssh options registered in Settings → SSH Hosts. Every field
/// has passed its boundary check, so it can go straight into ssh's argv.
#[derive(Clone, Default, Debug, PartialEq)]
pub struct HostOptions {
    pub hostname: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
    pub identity_file: Option<String>,
}

/// No whitespace (ssh would split the `-o` line), no leading `-`, and only the
/// listed punctuation — which keeps out `%` (ssh expands `%` tokens).
fn is_safe_ssh_token(value: &str, max_len: usize, extra: &[char]) -> bool {
    !value.is_empty()
        && value.len() <= max_len
        && !value.starts_with('-')
        && value.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(&c))
}

pub fn is_valid_ssh_hostname(value: &str) -> bool {
    is_safe_ssh_token(value, 253, &['.', '-', '_', ':'])
}

pub fn is_valid_ssh_user(value: &str) -> bool {
    is_safe_ssh_token(value, 255, &['.', '-', '_', '@'])
}

pub fn is_valid_port(port: u64) -> bool {
    (1..=65535).contains(&port)
}

fn valid_port(value: &serde_json::Value) -> Option<u16> {
    value.as_u64().filter(|port| is_valid_port(*port)).and_then(|port| u16::try_from(port).ok())
}

fn non_empty(value: Option<String>) -> Option<String> {
    value.filter(|v| !v.is_empty())
}

/// Whether a row's hostname/user/port should be left to `~/.ssh/config`
/// rather than passed as overrides, so a later config edit still applies to an
/// imported host. Rows saved before `source` existed carry no marker: they
/// count as imported while the config still resolves the alias to exactly the
/// stored values (`ssh_config` is only read for those rows).
pub(crate) fn follows_ssh_config(
    source: Option<&str>,
    target: &SshHost,
    ssh_config: impl FnOnce() -> Vec<SshHost>,
) -> bool {
    match source {
        Some(source) => source == SSH_CONFIG_SOURCE,
        None => ssh_config().contains(target),
    }
}

/// Entries are read one by one so a single malformed row can't drop every
/// host's options, and each field is re-checked so an invalid value is dropped
/// on its own (ssh then uses its config for that field). The stored key path is
/// re-checked because the file may have moved since it was saved — ssh then
/// falls back to its own key discovery. The key applies to imported rows too.
fn host_options_in(hosts: serde_json::Value, host: &str, ssh_config: impl FnOnce() -> Vec<SshHost>) -> HostOptions {
    let Some(row) = hosts
        .as_array()
        .and_then(|rows| rows.iter().filter_map(|entry| RegisteredHost::deserialize(entry).ok()).find(|h| h.alias == host))
    else {
        return HostOptions::default();
    };
    let identity_file = row.identity_file.filter(|path| validate_identity_file(path).is_ok());
    let target = SshHost {
        alias: row.alias,
        hostname: non_empty(row.hostname),
        user: non_empty(row.user),
        port: row.port.as_ref().and_then(valid_port),
    };
    if follows_ssh_config(row.source.as_deref(), &target, ssh_config) {
        return HostOptions { identity_file, ..HostOptions::default() };
    }
    HostOptions {
        hostname: target.hostname.filter(|v| is_valid_ssh_hostname(v)),
        user: target.user.filter(|v| is_valid_ssh_user(v)),
        port: target.port,
        identity_file,
    }
}

/// The options registered for `host` in Settings → SSH Hosts (empty if none).
pub fn configured_host_options(host: &str) -> HostOptions {
    SSH_HOSTS_STORE
        .get()
        .and_then(|store| store.get("hosts"))
        .map(|hosts| host_options_in(hosts, host, read_ssh_hosts))
        .unwrap_or_default()
}

fn registered_aliases_in(hosts: &serde_json::Value) -> Vec<String> {
    hosts
        .as_array()
        .map(|rows| {
            rows.iter()
                .filter_map(|row| row.get("alias").and_then(serde_json::Value::as_str).map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// A host sent by the webview must be one the user registered in Settings →
/// SSH Hosts: an input guard against a wrong or stale host, so a step never
/// reaches a machine the user no longer lists. It is not a defence against a
/// compromised webview, which writes that registry itself. `None` is this
/// machine.
fn require_registered_host(aliases: &[String], host: Option<&str>) -> Result<(), String> {
    match host {
        Some(host) if !aliases.iter().any(|alias| alias == host) => {
            Err(format!("{host} is not a registered SSH host"))
        }
        _ => Ok(()),
    }
}

/// How a command checks the host the webview sent; tests pass their own.
pub type HostCheck = fn(Option<&str>) -> Result<(), String>;

/// [`require_registered_host`] against the current Settings → SSH Hosts
/// registry; with no registry loaded, every remote host is refused.
pub fn ensure_registered_host(host: Option<&str>) -> Result<(), String> {
    let aliases = SSH_HOSTS_STORE
        .get()
        .and_then(|store| store.get("hosts"))
        .map(|hosts| registered_aliases_in(&hosts))
        .unwrap_or_default();
    require_registered_host(&aliases, host)
}

/// `-o HostName=… -o User=… -o Port=…` for whichever fields are set, so a host
/// whose alias isn't in `~/.ssh/config` still reaches the machine the user
/// entered, then `-i <path> -o IdentitiesOnly=yes`, so ssh offers only that
/// key rather than every key the agent holds (servers cap auth attempts, and an
/// unrelated key can burn them before the right one is tried).
pub fn host_option_args(options: &HostOptions) -> Vec<String> {
    let overrides = [
        ("HostName", options.hostname.clone()),
        ("User", options.user.clone()),
        ("Port", options.port.map(|port| port.to_string())),
    ];
    let mut args: Vec<String> = overrides
        .into_iter()
        .filter_map(|(key, value)| value.map(|value| ["-o".to_string(), format!("{key}={value}")]))
        .flatten()
        .collect();
    if let Some(path) = &options.identity_file {
        args.extend(["-i".into(), path.clone(), "-o".into(), "IdentitiesOnly=yes".into()]);
    }
    args
}

/// The host of an ssh argv built by the frontend's `buildSshWrapArgs`, which
/// always places it immediately after `--`.
pub fn ssh_argv_host(args: &[String]) -> Option<&str> {
    let separator = args.iter().position(|arg| arg == "--")?;
    args.get(separator + 1).map(String::as_str)
}

/// Boundary check for a user-supplied identity file: absolute, present, and a
/// regular file. Only reads metadata — never the key itself.
pub fn validate_identity_file(path: &str) -> Result<(), String> {
    if !Path::new(path).is_absolute() {
        return Err("Identity file must be an absolute path".into());
    }
    if path.contains('%') || path.contains("${") {
        return Err("Identity file path can't contain '%' or '${' (ssh would expand them)".into());
    }
    match std::fs::metadata(path) {
        Ok(meta) if meta.is_file() => Ok(()),
        Ok(_) => Err(format!("Not a file: {path}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(format!("No such file: {path}")),
        Err(e) => Err(format!("Can't read {path}: {e}")),
    }
}

#[cfg(test)]
pub struct TempIdentityFile(PathBuf);

#[cfg(test)]
impl TempIdentityFile {
    pub fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("atelier-identity-{name}-{}", std::process::id()));
        std::fs::write(&path, "").unwrap();
        Self(path)
    }

    pub fn path(&self) -> String {
        self.0.to_string_lossy().into_owned()
    }
}

#[cfg(test)]
impl Drop for TempIdentityFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

#[tauri::command]
pub fn validate_ssh_identity_file(path: String) -> Result<(), String> {
    validate_identity_file(&path)
}

/// Build an ssh Command on its own connection, with the standard option block
/// and `--` before the host, so a host beginning with `-` can never be parsed as an ssh option. `extra_opts`
/// are prepended (e.g. `-C`, keepalive tuning) before the shared options. The
/// host's registered options (hostname/user/port/identity file), if any, are
/// passed too.
pub fn ssh_exec_own_connection(host: &str, remote_cmd: &str, extra_opts: &[&str]) -> Command {
    ssh_exec_with_host_options(host, remote_cmd, extra_opts, &configured_host_options(host))
}

/// Bounds the TCP connect and the server banner, not authentication or the
/// remote shell's startup.
pub const SSH_CONNECT_TIMEOUT_SECS: u64 = 5;

fn connect_timeout_opt() -> String {
    format!("ConnectTimeout={SSH_CONNECT_TIMEOUT_SECS}")
}

/// Overrides a `ControlMaster` or `ControlPath` set in the user's ssh config.
pub(crate) const NO_SHARING_OPTS: [&str; 4] = ["-o", "ControlMaster=no", "-o", "ControlPath=none"];

/// On Windows a config that shares connections, such as one copied from Linux,
/// makes every command fail (see `can_hold_control_sockets`).
fn platform_opts() -> &'static [&'static str] {
    if cfg!(windows) { &NO_SHARING_OPTS } else { &[] }
}

pub fn ssh_exec_with_host_options(
    host: &str,
    remote_cmd: &str,
    extra_opts: &[&str],
    options: &HostOptions,
) -> Command {
    let mut cmd = ssh_command();
    cmd.args(extra_opts);
    cmd.args(platform_opts());
    cmd.args(host_option_args(options));
    cmd.args([
        "-o", &connect_timeout_opt(),
        "-o", "BatchMode=no",
        "-o", "StrictHostKeyChecking=accept-new",
        "--",
        host,
        remote_cmd,
    ]);
    cmd
}

/// An ssh command over `host`'s shared connection (see [`SshTarget`]).
pub fn ssh_exec(host: &str, remote_cmd: &str) -> Command {
    ssh_exec_shared(host, remote_cmd, &[])
}

pub fn ssh_exec_shared(host: &str, remote_cmd: &str, extra_opts: &[&str]) -> Command {
    // Windows never shares a connection (see `can_hold_control_sockets`), so
    // skip the `ssh -G` that `SshTarget::current` runs.
    if cfg!(windows) {
        return ssh_exec_own_connection(host, remote_cmd, extra_opts);
    }
    SshTarget::current(host).command(remote_cmd, extra_opts)
}

/// Aborts a connection whose server stops answering after it connected
/// (wedged sshd, tarpit) within about 10 s.
pub const SERVER_ALIVE_OPTS: [&str; 4] = ["-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=2"];

pub(crate) const BATCH_MODE_OPTS: [&str; 2] = ["-o", "BatchMode=yes"];

/// An ssh command on its own connection that fails at once rather than
/// prompting, for a caller with no terminal to answer an auth prompt.
pub fn ssh_exec_batch(host: &str, remote_cmd: &str) -> Command {
    ssh_exec_own_connection(host, remote_cmd, &BATCH_MODE_OPTS)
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

/// A shell-safe argument expression for a remote path, expanding a leading
/// `~` via the remote's own `$HOME` instead of relying on the shell's tilde
/// expansion — which single-quoting `path` (needed to prevent injection)
/// would otherwise suppress. `$HOME` is double-quoted rather than escaped
/// like the rest of `path`: it's a shell expansion, not literal text, and
/// it's set by the remote environment rather than attacker-controlled, so
/// leaving it unescaped is safe.
pub fn remote_path_arg(path: &str) -> String {
    if path == "~" {
        "\"$HOME\"".to_string()
    } else if let Some(rest) = path.strip_prefix("~/") {
        format!("\"$HOME\"/'{}'", shell_escape(rest))
    } else {
        shell_quote(path)
    }
}

/// Field/record separators shared by every `git log --pretty=format:...%x1e`
/// remote command in this crate (commit log, commit graph, …) — `\x1f` between
/// fields, `\x1e` between records. Never readable-text splitting/regex: a
/// commit's author, subject, or ref names can contain arbitrary punctuation
/// but never these control characters.
pub const GIT_LOG_FIELD_SEP: char = '\u{1f}';
pub const GIT_LOG_RECORD_SEP: char = '\u{1e}';

/// Splits a `GIT_LOG_RECORD_SEP`-delimited blob of `git log` output into its
/// records, each further split into up to `max_fields` `GIT_LOG_FIELD_SEP`-
/// delimited fields. Shared by every remote `git log` parser in this crate —
/// callers map the field slices into their own struct via `.next()`.
pub fn split_git_log_records(text: &str, max_fields: usize) -> impl Iterator<Item = Vec<&str>> {
    text.split(GIT_LOG_RECORD_SEP)
        .map(|record| record.trim_matches('\n'))
        .filter(|record| !record.is_empty())
        .map(move |record| record.splitn(max_fields, GIT_LOG_FIELD_SEP).collect())
}

const CONTROL_PERSIST_OPT: &str = "ControlPersist=30";

/// A host as ssh resolved it when this was read, with the control socket of its
/// one shared connection. Status polls, git and file calls all use that socket.
/// Nothing closes the connection explicitly, since another caller may be using
/// it: it ends 30 s after its last use (`ControlPersist`).
pub struct SshTarget {
    host: String,
    options: HostOptions,
    control_path: PathBuf,
    can_share: bool,
}

impl SshTarget {
    /// May run `ssh -G`, so not for the main thread.
    pub fn current(host: &str) -> Self {
        let options = configured_host_options(host);
        let mut args = host_option_args(&options);
        args.extend(["--".to_string(), host.to_string()]);
        let config = cached_effective_config(args.clone());
        let dir = control_socket_dir();
        Self {
            host: host.to_string(),
            options,
            can_share: config.is_some() && dir.is_some(),
            control_path: dir.unwrap_or_default().join(control_socket_name(&args, config.as_deref())),
        }
    }

    pub fn control_path(&self) -> &Path {
        &self.control_path
    }

    /// False when no folder can hold the socket, when ssh can't read the host's
    /// config, or once the socket proved broken (see `BROKEN_SOCKETS`). Every
    /// call then pays for a connection, so a fixed poll cadence must back off.
    fn shares_connection(&self) -> bool {
        self.can_share && !broken_sockets().contains(&self.control_path)
    }

    fn is_current(&self) -> bool {
        Self::current(&self.host).control_path == self.control_path
    }

    /// Whether polls on this target can count on a shared connection. After an
    /// edit they only have one while the old connection lasts (see `poll_opts`).
    pub(crate) fn polls_share_connection(&self) -> bool {
        self.shares_connection() && self.is_current()
    }

    /// ssh reads the config again whenever it connects. So once the config was
    /// edited, a poll may use the old connection but not open one: the old
    /// socket would lead to the new machine, and undoing the edit would send git
    /// and file calls there. ssh keeps the first `ControlMaster` it is given.
    fn poll_opts(&self) -> Vec<&'static str> {
        let master = if !self.shares_connection() || self.is_current() { [].as_slice() } else { &["-o", "ControlMaster=no"] };
        [BATCH_MODE_OPTS.as_slice(), master].concat()
    }

    fn command(&self, remote_cmd: &str, extra_opts: &[&str]) -> Command {
        if self.shares_connection() {
            self.multiplexed(remote_cmd, extra_opts)
        } else {
            ssh_exec_with_host_options(&self.host, remote_cmd, extra_opts, &self.options)
        }
    }

    /// Reuses the shared connection, or opens it. ssh removes a stale socket
    /// itself, and opens a connection of its own when the server refuses one
    /// more session (sshd's `MaxSessions`) or another call opened the shared
    /// connection first. The keepalive ends a dead shared connection, which
    /// would otherwise hang every call.
    fn multiplexed(&self, remote_cmd: &str, extra_opts: &[&str]) -> Command {
        let control_opt = format!("ControlPath={}", self.control_path.display());
        let shared = ["-o", "ControlMaster=auto", "-o", &control_opt, "-o", CONTROL_PERSIST_OPT];
        let opts = [extra_opts, &shared, &SERVER_ALIVE_OPTS].concat();
        ssh_exec_with_host_options(&self.host, remote_cmd, &opts, &self.options)
    }

    fn plain(&self, remote_cmd: &str) -> Command {
        let opts = [BATCH_MODE_OPTS.as_slice(), &SERVER_ALIVE_OPTS].concat();
        ssh_exec_with_host_options(&self.host, remote_cmd, &opts, &self.options)
    }

    /// Runs `remote_cmd` over the shared connection, or over a plain one when
    /// sharing is broken (see `BROKEN_SOCKETS`). Only for a command that may
    /// run twice. `BatchMode=yes` both times: no terminal can answer an auth
    /// prompt here, so it must fail fast rather than block.
    pub(crate) fn run(&self, remote_cmd: &str) -> Result<Output, String> {
        self.run_with(remote_cmd, &BATCH_MODE_OPTS, |mut cmd| cmd.output().map_err(|e| e.to_string()))
    }

    /// `run` for a poll, whose target can be older than the last config edit.
    /// Each attempt is killed after `limit`.
    pub(crate) fn poll_within(&self, remote_cmd: &str, limit: Duration) -> Result<Output, String> {
        self.run_with(remote_cmd, &self.poll_opts(), |cmd| limited_output(cmd, limit))
    }

    fn run_with(
        &self,
        remote_cmd: &str,
        shared_opts: &[&str],
        run: impl Fn(Command) -> Result<Output, String>,
    ) -> Result<Output, String> {
        if !self.shares_connection() {
            return run(self.plain(remote_cmd));
        }
        let output = run(self.multiplexed(remote_cmd, shared_opts))?;
        if is_stale_control_socket_error(&output) {
            // Always fall back to a plain connection: retrying multiplexed can't
            // be assumed to help, since the error text can't distinguish a
            // one-off stale file from an install where multiplexing never works.
            broken_sockets().insert(self.control_path.clone());
            let _ = std::fs::remove_file(&self.control_path);
            return run(self.plain(remote_cmd));
        }
        Ok(output)
    }
}

/// The command leads a process group, so its `ProxyCommand` or `Match exec`
/// children die with it. A remote command that hangs is not killed: it keeps
/// its session on the shared connection until it ends or the connection does.
fn limited_output(mut cmd: Command, limit: Duration) -> Result<Output, String> {
    lead_process_group(&mut cmd);
    match output_with_timeout(cmd, limit)? {
        (_, true) => Err(format!("ssh took longer than {} s", limit.as_secs())),
        (output, false) => Ok(output),
    }
}

const EFFECTIVE_CONFIG_TTL: Duration = Duration::from_secs(5);
/// A `Match exec` command can hang.
const EFFECTIVE_CONFIG_TIMEOUT: Duration = Duration::from_secs(5);

/// The config ssh itself resolves for these arguments, `Include`, `Match` and
/// wildcards applied. `None` when ssh can't tell.
fn effective_config(args: &[String]) -> Option<Vec<u8>> {
    let mut cmd = ssh_command();
    cmd.arg("-G").args(args);
    let output = limited_output(cmd, EFFECTIVE_CONFIG_TIMEOUT).ok()?;
    output.status.success().then_some(output.stdout)
}

type CachedConfig = Arc<Mutex<Option<(Instant, Option<Vec<u8>>)>>>;

/// `effective_config` read at most once per `EFFECTIVE_CONFIG_TTL`, so a burst
/// of calls costs one extra process. Each host has its own lock: a slow
/// `Match exec` only delays calls to that host.
fn cached_effective_config(args: Vec<String>) -> Option<Vec<u8>> {
    static CONFIGS: Mutex<BTreeMap<Vec<String>, CachedConfig>> = Mutex::new(BTreeMap::new());
    let cached = CONFIGS.lock().unwrap_or_else(|e| e.into_inner()).entry(args.clone()).or_default().clone();
    read_within_ttl(&cached, EFFECTIVE_CONFIG_TTL, || effective_config(&args))
}

fn read_within_ttl(cached: &CachedConfig, ttl: Duration, read: impl FnOnce() -> Option<Vec<u8>>) -> Option<Vec<u8>> {
    let mut cached = cached.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((_, config)) = cached.as_ref().filter(|(read_at, _)| read_at.elapsed() < ttl) {
        return config.clone();
    }
    let config = read();
    // Dated after the read, or a slow one would expire at once and every
    // waiting caller would repeat it.
    *cached = Some((Instant::now(), config.clone()));
    config
}

/// ssh trusts whatever listens on the control socket, so it must not be in a
/// world-writable folder such as `/tmp`. On macOS the temp dir is the user's
/// own. `None` when no folder will do: ssh fails outright when it can't create
/// the socket, so connections must then not be shared.
fn control_socket_dir() -> Option<PathBuf> {
    static DIR: OnceLock<Option<PathBuf>> = OnceLock::new();
    DIR.get_or_init(|| {
        let candidates = if cfg!(target_os = "linux") {
            [dirs::runtime_dir(), dirs::cache_dir()]
        } else {
            [Some(std::env::temp_dir()), None]
        };
        first_control_socket_dir(candidates.into_iter().flatten())
    })
    .clone()
}

fn first_control_socket_dir(mut candidates: impl Iterator<Item = PathBuf>) -> Option<PathBuf> {
    candidates.find(|dir| can_hold_control_sockets(dir))
}

/// Tries what ssh does: bind a socket, then hard-link it to its final name.
#[cfg(unix)]
fn can_hold_control_sockets(dir: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    let private = std::fs::metadata(dir).is_ok_and(|meta| meta.is_dir() && meta.permissions().mode() & 0o002 == 0);
    if !private || !control_paths_fit(dir) {
        return false;
    }
    let socket = dir.join(format!("atelier-ssh-probe-{}", std::process::id()));
    let link = socket.with_extension("link");
    let remove = || [&socket, &link].map(|path| std::fs::remove_file(path).is_ok());
    remove();
    let usable = std::os::unix::net::UnixListener::bind(&socket).is_ok() && std::fs::hard_link(&socket, &link).is_ok();
    remove();
    usable
}

/// Win32-OpenSSH can't multiplex: every attempt fails with `getsockname failed:
/// Not a socket`, and its exit status is -1 there rather than 255.
#[cfg(not(unix))]
fn can_hold_control_sockets(_dir: &Path) -> bool {
    false
}

/// Whether a socket in `dir` stays within the shortest `sun_path` (104 bytes on
/// macOS), counting the 17 characters ssh appends while it creates the socket.
/// ssh fails outright on a longer path.
#[cfg(unix)]
fn control_paths_fit(dir: &Path) -> bool {
    dir.as_os_str().len() + "/atelier-ssh-0123456789abcdef.sock".len() + 17 < 104
}

/// The effective config is part of the hash, so an edit in Settings or anywhere
/// in the ssh config never reuses a live master pointed at the old target, once
/// `EFFECTIVE_CONFIG_TTL` has passed. It can't see what ssh doesn't report for
/// this host: a jump host's own entry, or a DNS change. Hashed to stay under the
/// AF_UNIX socket path length limit.
fn control_socket_name(args: &[String], config: Option<&[u8]>) -> String {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    args.hash(&mut hasher);
    config.hash(&mut hasher);
    format!("atelier-ssh-{:x}.sock", hasher.finish())
}

/// ssh's own notes about the shared connection, such as a refused extra
/// session. ssh then connects on its own, so they never explain a failure.
fn is_connection_sharing_note(line: &str) -> bool {
    line.starts_with("mux_client_")
        || line.starts_with("muxclient: ")
        || line.starts_with("Control socket connect(")
        || (line.starts_with("ControlSocket ") && line.ends_with("disabling multiplexing"))
}

pub(crate) fn without_connection_sharing_notes(stderr: &str) -> String {
    stderr.lines().filter(|line| !is_connection_sharing_note(line)).collect::<Vec<_>>().join("\n")
}

/// Format a failed ssh process's error: the trimmed stderr, or a fallback to the
/// exit status when stderr is empty. Shared by `check_ssh_output` (buffered
/// `Output`) and `wait_for_forward_ready` (early-exiting foreground `Child`).
pub(crate) fn ssh_error_message(stderr: &str, status: impl std::fmt::Display) -> String {
    let stderr = without_connection_sharing_notes(stderr);
    let stderr = stderr.trim();
    if stderr.is_empty() {
        format!("ssh exited with status {status}")
    } else {
        stderr.to_string()
    }
}

/// Map a finished ssh process to `Ok(())` or the trimmed stderr (falling back to
/// the exit status when stderr is empty).
pub fn check_ssh_output(output: &Output) -> Result<(), String> {
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(ssh_error_message(&stderr, output.status))
}

pub(crate) fn ssh_run(host: &str, remote_cmd: &str) -> Result<Vec<u8>, crate::AppError> {
    let output = ssh_exec(host, remote_cmd).output().map_err(crate::AppError::io)?;
    check_ssh_output(&output).map_err(crate::AppError::ssh)?;
    Ok(output.stdout)
}

// ---------------------------------------------------------------------------
// Local port forwarding — spike (#197)
//
// Deliberately does NOT reuse the ControlMaster pattern above: an earlier
// version of this spike did (background `-f` master + `-O exit` teardown),
// but ControlMaster=auto silently degrades to a plain connection when the
// control socket can't be created (the common case on Windows, this app's
// own runtime) — and in that degraded mode there is no master to signal and
// no PID captured to reap, so the forward leaked with no way to close it.
// Instead this spawns ssh in the FOREGROUND (`-N`, no `-f`) and keeps the
// `Child` handle directly, mirroring how `PtySession` owns its process via a
// `killer` (pty.rs) — teardown is a direct `Child::kill()`, not dependent on
// any ssh-side multiplexing feature.
// ---------------------------------------------------------------------------

/// Ask the OS for an unused local port by binding to port 0 and reading back
/// what was assigned, then releasing it immediately. There's a small window
/// between releasing the listener and ssh binding the same port where another
/// process could grab it first — acceptable for this spike; a production
/// version should retry on "address already in use" from the ssh call below.
fn pick_free_local_port() -> Result<u16, String> {
    TcpListener::bind(("127.0.0.1", 0))
        .and_then(|listener| listener.local_addr())
        .map(|addr| addr.port())
        .map_err(|e| e.to_string())
}

/// Build the foreground `ssh -N -L` command for a single local port forward.
/// No `-f`/ControlMaster: the caller keeps the returned `Child` alive and
/// kills it directly to tear the forward down.
fn ssh_forward_command(host: &str, local_port: u16, remote_port: u16) -> Command {
    ssh_forward_command_with_host_options(host, local_port, remote_port, &configured_host_options(host))
}

fn ssh_forward_command_with_host_options(
    host: &str,
    local_port: u16,
    remote_port: u16,
    options: &HostOptions,
) -> Command {
    let forward_opt = format!("127.0.0.1:{local_port}:127.0.0.1:{remote_port}");
    let mut cmd = ssh_command();
    cmd.args(platform_opts());
    cmd.args(host_option_args(options));
    cmd.args([
        "-N",
        "-o", &connect_timeout_opt(),
        "-o", "StrictHostKeyChecking=accept-new",
        "-L", &forward_opt,
        "--",
        host,
    ]);
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    cmd
}

/// How long to wait for the forward to come up (connect-probe the local port)
/// before giving up — matches the `ConnectTimeout` passed to ssh itself.
const FORWARD_READY_TIMEOUT: Duration = Duration::from_secs(SSH_CONNECT_TIMEOUT_SECS);
const FORWARD_READY_POLL_INTERVAL: Duration = Duration::from_millis(50);

/// Spawn the forward and block until it's ready (see `wait_for_forward_ready`).
fn spawn_forward_and_wait_ready(host: &str, local_port: u16, remote_port: u16) -> Result<Child, String> {
    let child = ssh_forward_command(host, local_port, remote_port)
        .spawn()
        .map_err(|e| e.to_string())?;
    wait_for_forward_ready(child, local_port, FORWARD_READY_TIMEOUT)
}

/// Block on an already-spawned forward `child` until either the local port
/// accepts a connection (tunnel is up) or the child exits early (auth/connection
/// failure) or `timeout` elapses (in which case the child is killed before
/// returning). Takes ownership of `child` and returns it on success.
fn wait_for_forward_ready(mut child: Child, local_port: u16, timeout: Duration) -> Result<Child, String> {
    let deadline = Instant::now() + timeout;
    loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            let mut stderr = String::new();
            if let Some(mut pipe) = child.stderr.take() {
                let _ = pipe.read_to_string(&mut stderr);
            }
            return Err(ssh_error_message(&stderr, status));
        }
        if TcpStream::connect(("127.0.0.1", local_port)).is_ok() {
            return Ok(child);
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err("timed out waiting for the forward to come up".to_string());
        }
        thread::sleep(FORWARD_READY_POLL_INTERVAL);
    }
}

/// A forward slot in `SshForwardMap`. `Reserving` marks an id whose spawn is
/// still in flight — it holds the slot so a second concurrent open for the same
/// id is rejected before it can spawn a second (orphanable) ssh child.
enum SshForwardSlot {
    Reserving,
    Ready(Child),
}

/// Live forwards keyed by a caller-provided id (the same convention as
/// `PtyMap`/`PreviewState` — the frontend owns id generation, scoped to
/// whatever pane/workspace the forward belongs to).
#[derive(Default)]
pub struct SshForwardMap(Mutex<HashMap<String, SshForwardSlot>>);

impl SshForwardMap {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, SshForwardSlot>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn take(&self, id: &str) -> Option<SshForwardSlot> {
        self.lock().remove(id)
    }

    /// Reserve `id` for an in-flight open, rejecting if the id is already
    /// reserved or has a live forward. Holds the slot with `Reserving` so a
    /// second concurrent open for the same id can't spawn an orphanable child.
    fn reserve(&self, id: &str) -> Result<(), String> {
        let mut guard = self.lock();
        if guard.contains_key(id) {
            return Err(format!("a forward for id '{id}' is already open"));
        }
        guard.insert(id.to_string(), SshForwardSlot::Reserving);
        Ok(())
    }

    /// Resolve a reservation made by `reserve`: promote it to a live `Ready`
    /// slot on success, or drop the reservation on failure. Returns the
    /// spawn outcome (minus the child) for the caller to propagate.
    fn finalize(&self, id: String, result: Result<Child, String>) -> Result<(), String> {
        match result {
            Ok(child) => {
                self.lock().insert(id, SshForwardSlot::Ready(child));
                Ok(())
            }
            Err(e) => {
                self.take(&id);
                Err(e)
            }
        }
    }
}

/// Open a local forward to `remote_port` on `host`, returning the local port
/// it was bound to. Proof-of-concept for #197 — evaluates a foreground,
/// directly-owned-child forwarding strategy end to end.
#[tauri::command]
pub async fn preview_ssh_forward_open(
    id: String,
    host: String,
    remote_port: u16,
    map: State<'_, SshForwardMap>,
) -> Result<u16, String> {
    map.reserve(&id)?;

    let local_port = match pick_free_local_port() {
        Ok(port) => port,
        Err(e) => {
            map.take(&id);
            return Err(e);
        }
    };

    let spawned = tauri::async_runtime::spawn_blocking(move || {
        spawn_forward_and_wait_ready(&host, local_port, remote_port)
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);

    map.finalize(id, spawned)?;
    Ok(local_port)
}

/// Close a forward opened by `preview_ssh_forward_open` by killing its ssh
/// child directly — no ssh-side teardown feature to rely on. A no-op (not an
/// error) if `id` isn't tracked, matching `pty_kill`'s tolerance of closing
/// an already-gone session.
#[tauri::command]
pub async fn preview_ssh_forward_close(id: String, map: State<'_, SshForwardMap>) -> Result<(), String> {
    let Some(SshForwardSlot::Ready(mut child)) = map.take(&id) else {
        // Absent, or still `Reserving` (open in flight, no process spawned yet):
        // nothing to kill — treat as a successful no-op.
        return Ok(());
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _ = child.kill();
        let _ = child.wait();
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(Serialize, Debug, PartialEq, Clone)]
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

struct CachedSshConfig {
    path: PathBuf,
    stamp: (Option<std::time::SystemTime>, u64),
    hosts: Vec<SshHost>,
}

/// Unmarked legacy registry rows (see `follows_ssh_config`) consult the config
/// on every ssh command.
static SSH_CONFIG_CACHE: Mutex<Option<CachedSshConfig>> = Mutex::new(None);

fn read_ssh_config_cached(path: &Path, cache: &Mutex<Option<CachedSshConfig>>) -> Vec<SshHost> {
    let Ok(meta) = std::fs::metadata(path) else {
        return vec![];
    };
    let stamp = (meta.modified().ok(), meta.len());
    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(cached) = guard.as_ref().filter(|c| c.stamp.0.is_some() && c.path == path && c.stamp == stamp) {
        return cached.hosts.clone();
    }
    let hosts = std::fs::read_to_string(path).map(|c| parse_ssh_config(&c)).unwrap_or_default();
    *guard = Some(CachedSshConfig { path: path.to_path_buf(), stamp, hosts: hosts.clone() });
    hosts
}

#[tauri::command]
pub fn read_ssh_hosts() -> Vec<SshHost> {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_default();
    read_ssh_config_cached(&Path::new(&home).join(".ssh").join("config"), &SSH_CONFIG_CACHE)
}

/// Turns a finished `find` process into the sorted list of child directory names,
/// or an error distinguishing "the remote command failed" (e.g. permission denied
/// on `path`) from "the directory is genuinely empty".
fn parse_remote_ls_output(output: &Output, host: &str) -> Result<Vec<String>, String> {
    if let Err(err) = check_ssh_output(output) {
        let stderr = String::from_utf8_lossy(&output.stderr);
        // Exit 255 is ssh's own transport/auth failure (e.g. "Permission denied
        // (publickey)"), not the remote `find` failing — don't mistake it for a
        // folder permission error.
        if output.status.code() != Some(255) && stderr.to_lowercase().contains("permission denied") {
            return Err(format!("Can't read this folder — permission denied on {host}."));
        }
        return Err(err);
    }

    let mut dirs: Vec<String> = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter(|l| !l.is_empty())
        .map(String::from)
        .collect();
    dirs.sort();

    Ok(dirs)
}

/// True when ssh's stderr indicates its ControlMaster socket exists but is
/// invalid — a stale file left by a crashed process. `ControlMaster=auto` does
/// NOT fall back to a plain connection in this case; ssh aborts the connection
/// outright with something like:
///   getsockname failed: Not a socket
///   Read from remote host <host>: Unknown error
///
/// Only ssh's own failure counts: its exit status 255 and a line that starts
/// with its local diagnostic. `stderr` also carries the *remote* command's
/// output verbatim, which must not turn sharing off for the host.
fn is_stale_control_socket_error(output: &Output) -> bool {
    output.status.code() == Some(255)
        && String::from_utf8_lossy(&output.stderr)
            .lines()
            .any(|line| line.to_lowercase().starts_with("getsockname failed"))
}

/// Sockets on which `is_stale_control_socket_error` fired, so later calls skip
/// the multiplexed attempt outright instead of paying for a guaranteed-failing
/// ssh spawn every time. The same diagnostic covers a one-off stale file and an
/// ssh install where ControlMaster never works, and nothing tells
/// those apart, so it holds for the life of the process (#419). Per socket, so
/// that a one-off costs only its own host.
static BROKEN_SOCKETS: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());

fn broken_sockets() -> MutexGuard<'static, BTreeSet<PathBuf>> {
    BROKEN_SOCKETS.lock().unwrap_or_else(|e| e.into_inner())
}

fn remote_ls_blocking(host: &str, path: &str) -> Result<Vec<String>, String> {
    let remote_cmd = format!(
        "find {} -maxdepth 1 -mindepth 1 -type d -printf '%P\\n'",
        remote_path_arg(path)
    );
    let output = SshTarget::current(host).run(&remote_cmd)?;
    parse_remote_ls_output(&output, host)
}

#[tauri::command]
pub async fn remote_ls(host: String, path: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || remote_ls_blocking(&host, &path))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn server_alive_options_end_a_dead_connection_within_about_ten_seconds() {
        assert_eq!(SERVER_ALIVE_OPTS, ["-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=2"]);
    }

    #[cfg(windows)]
    pub(crate) fn exit_status(code: i32) -> std::process::ExitStatus {
        use std::os::windows::process::ExitStatusExt;
        std::process::ExitStatus::from_raw(code as u32)
    }

    // A raw Unix wait status holds the exit code in its second byte. The low byte is the terminating signal.
    #[cfg(unix)]
    pub(crate) fn exit_status(code: i32) -> std::process::ExitStatus {
        use std::os::unix::process::ExitStatusExt;
        std::process::ExitStatus::from_raw(code << 8)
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
    fn remote_path_arg_expands_bare_tilde() {
        assert_eq!(remote_path_arg("~"), "\"$HOME\"");
    }

    #[test]
    fn remote_path_arg_expands_tilde_relative_path() {
        assert_eq!(remote_path_arg("~/projects/api"), "\"$HOME\"/'projects/api'");
    }

    #[test]
    fn remote_path_arg_escapes_the_remainder_after_tilde() {
        assert_eq!(remote_path_arg("~/it's"), "\"$HOME\"/'it'\\''s'");
    }

    #[test]
    fn remote_path_arg_quotes_absolute_paths_unchanged() {
        assert_eq!(remote_path_arg("/srv/app"), "'/srv/app'");
    }

    #[test]
    fn remote_path_arg_does_not_treat_a_mid_string_tilde_specially() {
        // Only a leading `~` (whole path, or `~/...`) is home-relative — a
        // tilde elsewhere in the path is just a literal character.
        assert_eq!(remote_path_arg("/srv/~backup"), "'/srv/~backup'");
        assert_eq!(remote_path_arg("~user/foo"), "'~user/foo'");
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
    fn parse_remote_ls_output_sorts_and_filters_blank_lines() {
        let dirs = parse_remote_ls_output(&output(0, "beta\n\nalpha\n", ""), "host").unwrap();
        assert_eq!(dirs, vec!["alpha".to_string(), "beta".to_string()]);
    }

    #[test]
    fn parse_remote_ls_output_empty_stdout_is_an_empty_ok() {
        let dirs = parse_remote_ls_output(&output(0, "", ""), "host").unwrap();
        assert_eq!(dirs, Vec::<String>::new());
    }

    #[test]
    fn parse_remote_ls_output_permission_denied_yields_dedicated_message() {
        let err = parse_remote_ls_output(
            &output(1, "", "find: '/root/secret': Permission denied\n"),
            "myhost",
        )
        .unwrap_err();
        assert_eq!(err, "Can't read this folder — permission denied on myhost.");
    }

    #[test]
    fn parse_remote_ls_output_permission_denied_match_is_case_insensitive() {
        let err = parse_remote_ls_output(&output(1, "", "find: '/x': PERMISSION DENIED\n"), "myhost")
            .unwrap_err();
        assert_eq!(err, "Can't read this folder — permission denied on myhost.");
    }

    #[test]
    fn parse_remote_ls_output_other_failure_falls_back_to_stderr() {
        let err = parse_remote_ls_output(&output(127, "", "sh: find: not found\n"), "host").unwrap_err();
        assert_eq!(err, "sh: find: not found");
    }

    const STALE_SOCKET_STDERR: &str = "getsockname failed: Not a socket\r\nRead from remote host 10.0.10.100: Unknown error\r\n";

    #[test]
    fn only_sshs_own_diagnostic_marks_a_control_socket_as_broken() {
        let stale = |code, stderr: &str| is_stale_control_socket_error(&output(code, "", stderr));
        assert!(stale(255, STALE_SOCKET_STDERR));
        assert!(stale(255, "Warning: something\nGETSOCKNAME FAILED: NOT A SOCKET"));
        assert!(!stale(1, STALE_SOCKET_STDERR), "the remote command's own failure");
        assert!(!stale(255, "app: getsockname failed: Not a socket\n"));
        assert!(!stale(255, "find: '/tmp/x': not a socket\n"));
        assert!(!stale(255, "myhost: Permission denied (publickey).\n"));
    }

    #[test]
    fn a_broken_socket_falls_back_to_plain_connections_for_its_host_only() {
        let target = SshTarget { control_path: "/nonexistent/atelier-broken.sock".into(), ..shared_target() };
        let shared_attempts = std::cell::RefCell::new(Vec::new());
        let run = |cmd: Command| {
            let shared = args_of(&cmd).iter().any(|a| a == "ControlMaster=auto");
            shared_attempts.borrow_mut().push(shared);
            Ok(if shared { output(255, "", STALE_SOCKET_STDERR) } else { output(0, "ok", "") })
        };
        assert_eq!(target.run_with("true", &BATCH_MODE_OPTS, run).unwrap().stdout, b"ok");
        assert_eq!(target.run_with("true", &BATCH_MODE_OPTS, run).unwrap().stdout, b"ok");
        assert_eq!(*shared_attempts.borrow(), [true, false, false]);
        assert!(!target.shares_connection());
        assert!(shared_target().shares_connection());
    }

    #[test]
    fn another_failure_is_returned_without_a_second_attempt() {
        let attempts = std::cell::Cell::new(0);
        let run = |_: Command| {
            attempts.set(attempts.get() + 1);
            Ok(output(255, "", "ssh: connect to host box port 22: Connection refused"))
        };
        assert_eq!(shared_target().run_with("true", &BATCH_MODE_OPTS, run).unwrap().status.code(), Some(255));
        assert_eq!(attempts.get(), 1);
        assert!(shared_target().shares_connection());
    }

    #[test]
    fn parse_remote_ls_output_ssh_auth_failure_is_not_mistaken_for_a_folder_permission_error() {
        let err = parse_remote_ls_output(
            &output(255, "", "myhost: Permission denied (publickey).\n"),
            "myhost",
        )
        .unwrap_err();
        assert_eq!(err, "myhost: Permission denied (publickey).");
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

    /// Windows must also override the user's ssh config, which other platforms follow.
    fn assert_shares_nothing(args: &[String]) {
        let control: Vec<_> = args.iter().filter(|a| a.starts_with("Control")).collect();
        let expected: &[&str] = if cfg!(windows) { &["ControlMaster=no", "ControlPath=none"] } else { &[] };
        assert_eq!(control, expected, "{args:?}");
    }

    fn shared_target() -> SshTarget {
        SshTarget {
            host: "host".into(),
            options: HostOptions::default(),
            control_path: "/tmp/atelier-ssh-test.sock".into(),
            can_share: true,
        }
    }

    #[test]
    fn a_multiplexed_command_includes_control_master_options() {
        let cmd = shared_target().multiplexed("echo hi", &BATCH_MODE_OPTS);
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
    fn a_multiplexed_command_puts_batch_mode_yes_before_the_shared_batch_mode_no() {
        // extra_opts must be prepended ahead of the shared block's `BatchMode=no`
        // (ssh_exec_own_connection) so ssh's first-obtained-value `-o` semantics pick
        // `yes` — the master-setup call runs from a tty-less poll thread and
        // must fail fast on an auth prompt rather than block indefinitely.
        let cmd = shared_target().multiplexed("echo hi", &BATCH_MODE_OPTS);
        let args: Vec<String> = cmd
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        let yes = args.iter().position(|a| a == "BatchMode=yes").expect("BatchMode=yes present");
        let no = args.iter().position(|a| a == "BatchMode=no").expect("BatchMode=no present");
        assert!(yes < no, "BatchMode=yes must precede BatchMode=no for ssh to honor it");
    }

    #[test]
    fn a_socket_name_is_stable_and_changes_with_the_options_or_the_config() {
        let args = |options: &HostOptions| host_option_args(options);
        let options = full_options();
        let current = control_socket_name(&args(&options), Some(b"hostname a"));
        assert_eq!(current, control_socket_name(&args(&full_options()), Some(b"hostname a")));
        assert_ne!(current, control_socket_name(&args(&options), Some(b"hostname b")));
        let edits = [
            HostOptions { hostname: Some("10.0.0.9".into()), ..options.clone() },
            HostOptions { user: Some("other".into()), ..options.clone() },
            HostOptions { port: Some(2022), ..options.clone() },
            HostOptions { identity_file: None, ..options.clone() },
        ];
        for edited in edits {
            assert_ne!(current, control_socket_name(&args(&edited), Some(b"hostname a")), "{edited:?}");
        }
        assert!(current.len() <= "atelier-ssh-0123456789abcdef.sock".len(), "{current}");
    }

    #[cfg(unix)]
    fn private_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("atelier-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        set_mode(&dir, 0o700);
        dir
    }

    #[cfg(unix)]
    fn set_mode(path: &Path, mode: u32) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
    }

    /// The parser of Settings' host list sees none of these edits.
    #[cfg(unix)]
    #[test]
    fn any_edit_of_the_effective_config_gives_a_new_socket() {
        let dir = private_dir("ssh-config");
        let (config, included) = (dir.join("config"), dir.join("included"));
        let args = ["-F".to_string(), config.display().to_string(), "--".to_string(), "box".to_string()];
        let name = || control_socket_name(&args, Some(&effective_config(&args).expect("ssh -G works")));
        std::fs::write(&included, "Host box\n  User old\n").unwrap();
        let write = |rows: &str| std::fs::write(&config, format!("Include {}\n{rows}", included.display())).unwrap();

        let mut names = Vec::new();
        for rows in [
            "Host other box\n  HostName 10.0.0.1\n",
            "Host other box\n  HostName 10.0.0.2\n",
            "Host box\n  HostName=10.0.0.3\n",
            "Host box\n  HostName=10.0.0.4\n",
            "Host b*\n  HostName 10.0.0.5\n",
            "Match originalhost box\n  HostName 10.0.0.6\n",
            "Host box\n  ProxyJump bastion\n",
            "Host box\n  IdentityFile /keys/other\n",
        ] {
            write(rows);
            names.push(name());
            assert_eq!(names.last(), Some(&name()), "{rows}");
        }
        std::fs::write(&included, "Host box\n  User new\n").unwrap();
        names.push(name());
        let distinct: BTreeSet<&String> = names.iter().collect();
        assert_eq!(distinct.len(), names.len(), "{names:?}");

        write("Host box\n  NoSuchOption yes\n");
        assert_eq!(effective_config(&args), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_config_is_read_once_until_it_expires_even_when_it_cannot_be_read() {
        let cached = CachedConfig::default();
        let hour = Duration::from_secs(3600);
        assert_eq!(read_within_ttl(&cached, hour, || None), None);
        assert_eq!(read_within_ttl(&cached, hour, || panic!("read again")), None);
        assert_eq!(read_within_ttl(&cached, Duration::ZERO, || Some(b"new".to_vec())), Some(b"new".to_vec()));
        assert_eq!(read_within_ttl(&cached, hour, || panic!("read again")), Some(b"new".to_vec()));
    }

    #[test]
    fn a_config_that_takes_longer_to_read_than_it_is_kept_is_still_shared() {
        let cached = CachedConfig::default();
        let ttl = Duration::from_secs(3);
        read_within_ttl(&cached, ttl, || {
            thread::sleep(ttl + Duration::from_millis(100));
            None
        });
        assert_eq!(read_within_ttl(&cached, ttl, || panic!("read again")), None);
    }

    #[test]
    fn a_poll_opens_no_shared_connection_once_its_target_was_edited() {
        let first_master = |target: &SshTarget| {
            let args = args_of(&target.multiplexed("true", &target.poll_opts()));
            args.into_iter().find(|arg| arg.starts_with("ControlMaster="))
        };
        let current = SshTarget::current("prod");
        assert_eq!(first_master(&current).as_deref(), Some("ControlMaster=auto"));
        let edited = SshTarget { control_path: "/nonexistent/before-the-edit.sock".into(), ..shared_target() };
        assert_eq!(first_master(&edited).as_deref(), Some("ControlMaster=no"));
        assert!(!edited.polls_share_connection());
        assert_eq!(current.polls_share_connection(), current.shares_connection());
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_too_deep_for_a_socket_path_does_not_fit() {
        assert!(control_paths_fit(Path::new("/run/user/1000")));
        assert!(control_paths_fit(Path::new("/var/folders/ab/cdefghijklmnopqrstuvwxyz012345/T")));
        assert!(!control_paths_fit(Path::new(&format!("/home/{}", "x".repeat(60)))));
    }

    #[cfg(unix)]
    #[test]
    fn sockets_go_to_the_first_private_folder_that_can_hold_them() {
        let dir = private_dir("sockets");
        let folder = |name: &str, mode| {
            let path = dir.join(name);
            std::fs::create_dir(&path).unwrap();
            set_mode(&path, mode);
            path
        };
        let (shared, read_only, usable) = (folder("shared", 0o777), folder("ro", 0o500), folder("ok", 0o700));
        let unusable = vec![dir.join("missing"), shared, read_only];
        // Root can write to a read-only folder.
        // SAFETY: geteuid(2) takes nothing and can't fail.
        if unsafe { libc::geteuid() } != 0 {
            assert_eq!(first_control_socket_dir(unusable.clone().into_iter()), None);
        }
        let all = [unusable[..2].to_vec(), vec![usable.clone()]].concat();
        assert_eq!(first_control_socket_dir(all.into_iter()), Some(usable.clone()));
        assert_eq!(std::fs::read_dir(&usable).unwrap().count(), 0, "the probe must clean up");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn without_a_shareable_connection_every_command_opens_its_own() {
        let target = SshTarget { can_share: false, ..shared_target() };
        assert!(!target.shares_connection());
        let args = args_of(&target.command("git status", &[]));
        assert_shares_nothing(&args);
        let args = args_of(&shared_target().command("git status", &[]));
        assert!(args.iter().any(|a| a == "ControlMaster=auto"), "{args:?}");
    }

    #[cfg(unix)]
    #[test]
    fn a_command_over_its_limit_is_killed_with_its_children() {
        let dir = private_dir("limited");
        let survived = dir.join("survived");
        let mut cmd = Command::new("sh");
        cmd.args(["-c", &format!("(sleep 2; touch {}) & wait", survived.display())]);
        assert!(limited_output(cmd, Duration::from_millis(300)).unwrap_err().contains("longer than"));
        thread::sleep(Duration::from_secs(3));
        assert!(!survived.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn git_and_file_commands_use_the_hosts_shared_connection() {
        let target = SshTarget::current("prod");
        if !target.shares_connection() {
            return;
        }
        let control_path = format!("ControlPath={}", target.control_path().display());
        for cmd in [ssh_exec("prod", "git status"), ssh_exec_shared("prod", "cat x", &SERVER_ALIVE_OPTS)] {
            let args = args_of(&cmd);
            for expected in ["ControlMaster=auto", "ServerAliveInterval=5", &control_path] {
                assert!(args.iter().any(|a| a == expected), "{expected} missing: {args:?}");
            }
            assert!(!args.iter().any(|a| a == "BatchMode=yes"), "{args:?}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn git_and_file_commands_never_try_to_share_a_connection_on_windows() {
        let args = args_of(&ssh_exec("prod", "git status"));
        assert_shares_nothing(&args);
    }

    #[cfg(windows)]
    #[test]
    fn folder_listings_and_polls_never_try_to_share_a_connection_on_windows() {
        assert!(control_socket_dir().is_none());
        let target = SshTarget::current("prod");
        assert!(!target.shares_connection());
        target
            .run_with("true", &BATCH_MODE_OPTS, |cmd| {
                let args = args_of(&cmd);
                assert_shares_nothing(&args);
                Ok(output(0, "", ""))
            })
            .unwrap();
    }

    #[test]
    fn a_plain_connection_uses_no_control_socket_and_keeps_the_hosts_options() {
        let args = args_of(&SshTarget { options: full_options(), ..shared_target() }.plain("true"));
        assert_shares_nothing(&args);
        assert!(args.iter().any(|a| a == "BatchMode=yes"));
        assert!(args.iter().any(|a| a.starts_with("HostName=")));
    }

    const REFUSED_SESSION_NOTES: &str = "mux_client_request_session: session request failed: Session open refused by peer\r\n\
                                         ControlSocket /run/user/1000/atelier-ssh-1.sock already exists, disabling multiplexing\r\n";

    #[test]
    fn check_ssh_output_leaves_out_the_connection_sharing_notes() {
        let failed = output(1, "", &format!("{REFUSED_SESSION_NOTES}fatal: bad object\n"));
        assert_eq!(check_ssh_output(&failed).unwrap_err(), "fatal: bad object");
        let silent = output(3, "", REFUSED_SESSION_NOTES);
        assert!(check_ssh_output(&silent).unwrap_err().starts_with("ssh exited with status"));
    }

    #[test]
    fn a_refused_session_does_not_hide_why_git_failed() {
        let stderr = format!("{REFUSED_SESSION_NOTES}fatal: not a git repository\n");
        assert_eq!(without_connection_sharing_notes(&stderr), "fatal: not a git repository");
        for note in ["muxclient: master hello exchange failed", "Control socket connect(/run/x.sock): Connection refused"] {
            assert_eq!(without_connection_sharing_notes(&format!("{note}\r\nfatal: bad")), "fatal: bad", "{note}");
        }
        let lookalike = "remote: ControlSocket docs\nControlSocket is documented here";
        assert_eq!(without_connection_sharing_notes(lookalike), lookalike);
    }

    #[test]
    fn pick_free_local_port_returns_a_bindable_port() {
        let port = pick_free_local_port().expect("a free port");
        assert!(port > 0);
        // The listener from pick_free_local_port was dropped before returning,
        // so the port should be immediately re-bindable.
        TcpListener::bind(("127.0.0.1", port)).expect("port should be free again");
    }

    #[test]
    fn ssh_forward_command_includes_forward_options_and_no_control_master() {
        let cmd = ssh_forward_command("host", 15000, 5173);
        let args: Vec<String> = cmd
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert!(args.iter().any(|a| a == "-N"));
        assert!(!args.iter().any(|a| a == "-f"));
        assert_shares_nothing(&args);
        let l = args.iter().position(|a| a == "-L").expect("`-L` present");
        assert_eq!(args[l + 1], "127.0.0.1:15000:127.0.0.1:5173");
        let dd = args.iter().position(|a| a == "--").expect("`--` present");
        assert_eq!(args[dd + 1], "host");
    }

    #[cfg(windows)]
    fn spawn_noop_child() -> Child {
        Command::new("cmd").args(["/C", "exit", "0"]).spawn().expect("spawn noop")
    }

    #[cfg(unix)]
    fn spawn_noop_child() -> Child {
        Command::new("true").spawn().expect("spawn noop")
    }

    /// A child that exits quickly writing `failure` to (piped) stderr — models
    /// ssh failing early (auth/connection error).
    #[cfg(windows)]
    fn spawn_failing_child() -> Child {
        Command::new("cmd")
            .args(["/C", "echo failure 1>&2 & exit 1"])
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn failing")
    }

    #[cfg(unix)]
    fn spawn_failing_child() -> Child {
        Command::new("sh")
            .args(["-c", "echo failure >&2; exit 1"])
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn failing")
    }

    /// A child that stays alive well past the test's probe window — models a
    /// running `ssh -N` forward. `timeout`/`sleep` avoided in favour of `ping`
    /// on Windows (`timeout` refuses piped/non-console stdio).
    #[cfg(windows)]
    fn spawn_long_lived_child() -> Child {
        Command::new("cmd")
            .args(["/C", "ping", "-n", "5", "127.0.0.1"])
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn long-lived")
    }

    #[cfg(unix)]
    fn spawn_long_lived_child() -> Child {
        Command::new("sleep")
            .arg("5")
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn long-lived")
    }

    #[test]
    fn ssh_forward_map_take_removes_and_returns_slot() {
        let map = SshForwardMap::default();
        assert!(map.take("missing").is_none());

        map.lock().insert("pane-1".into(), SshForwardSlot::Ready(spawn_noop_child()));
        let taken = map.take("pane-1").expect("inserted slot round-trips");
        let SshForwardSlot::Ready(mut child) = taken else {
            panic!("expected a Ready slot");
        };
        // Real spawned process — reap it so the test doesn't leak a zombie/handle.
        let _ = child.kill();
        let _ = child.wait();
        assert!(map.take("pane-1").is_none());
    }

    #[test]
    fn reserve_rejects_a_second_open_for_the_same_id() {
        let map = SshForwardMap::default();
        map.reserve("pane-1").expect("first reserve succeeds");
        let err = map.reserve("pane-1").expect_err("duplicate open is rejected");
        assert!(err.contains("already open"), "unexpected message: {err}");
    }

    #[test]
    fn finalize_rolls_back_reservation_on_failure() {
        let map = SshForwardMap::default();
        map.reserve("pane-1").expect("reserve succeeds");
        let err = map
            .finalize("pane-1".into(), Err("spawn failed".into()))
            .expect_err("failure propagates");
        assert_eq!(err, "spawn failed");
        assert!(map.take("pane-1").is_none(), "reservation must be gone");
    }

    #[test]
    fn finalize_promotes_reservation_to_ready_on_success() {
        let map = SshForwardMap::default();
        map.reserve("pane-1").expect("reserve succeeds");
        map.finalize("pane-1".into(), Ok(spawn_noop_child()))
            .expect("success promotes the slot");
        let SshForwardSlot::Ready(mut child) = map.take("pane-1").expect("slot is present") else {
            panic!("expected a Ready slot");
        };
        let _ = child.kill();
        let _ = child.wait();
    }

    #[test]
    fn taking_a_reserving_slot_is_a_close_no_op() {
        // preview_ssh_forward_close only kills a `Ready` slot; a still-`Reserving`
        // id it takes must not be a `Ready`, so close treats it as a no-op.
        let map = SshForwardMap::default();
        map.reserve("pane-1").expect("reserve succeeds");
        let slot = map.take("pane-1").expect("reserving slot is present");
        assert!(
            matches!(slot, SshForwardSlot::Reserving),
            "a reserved id must not present as Ready"
        );
        assert!(map.take("pane-1").is_none(), "take also removes the slot");
    }

    #[test]
    fn wait_for_forward_ready_returns_stderr_when_child_exits_early() {
        let mut child = spawn_failing_child();
        // Let the child fully exit before probing so the first `try_wait` catches
        // the early exit — connecting to a closed 127.0.0.1 port can block for
        // seconds on Windows, which would otherwise mask the exit.
        let _ = child.wait();
        let err = wait_for_forward_ready(child, 1, Duration::from_secs(2))
            .expect_err("early-exiting child is an error");
        assert!(err.contains("failure"), "expected stderr in error, got: {err}");
    }

    #[test]
    fn wait_for_forward_ready_returns_ok_when_local_port_accepts() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind listener");
        let port = listener.local_addr().expect("addr").port();
        let child = spawn_long_lived_child();
        let ready = wait_for_forward_ready(child, port, Duration::from_secs(2));
        let mut child = ready.expect("open listener should be detected as ready");
        let _ = child.kill();
        let _ = child.wait();
    }

    #[test]
    fn wait_for_forward_ready_times_out_on_unreachable_port() {
        // A port nobody is listening on: pick one and drop the listener so it's free.
        let port = pick_free_local_port().expect("free port");
        let child = spawn_long_lived_child();
        let err = wait_for_forward_ready(child, port, Duration::from_millis(300))
            .expect_err("no listener means timeout");
        assert!(err.contains("timed out"), "expected timeout message, got: {err}");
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

    fn args_of(cmd: &Command) -> Vec<String> {
        cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect()
    }

    fn key_only(path: &str) -> HostOptions {
        HostOptions { identity_file: Some(path.into()), ..HostOptions::default() }
    }

    fn full_options() -> HostOptions {
        HostOptions {
            hostname: Some("10.0.0.1".into()),
            user: Some("deploy".into()),
            port: Some(2222),
            identity_file: Some("/keys/id".into()),
        }
    }

    #[test]
    fn host_option_args_pass_the_key_and_restrict_to_it() {
        assert_eq!(
            host_option_args(&key_only("C:/Users/me/.ssh/id work")),
            vec!["-i", "C:/Users/me/.ssh/id work", "-o", "IdentitiesOnly=yes"]
        );
    }

    #[test]
    fn host_option_args_are_empty_without_options() {
        assert!(host_option_args(&HostOptions::default()).is_empty());
    }

    #[test]
    fn host_option_args_put_each_override_in_its_own_option_ahead_of_the_key() {
        assert_eq!(
            host_option_args(&full_options()),
            vec![
                "-o", "HostName=10.0.0.1", "-o", "User=deploy", "-o", "Port=2222",
                "-i", "/keys/id", "-o", "IdentitiesOnly=yes",
            ]
        );
    }

    #[test]
    fn host_option_args_pass_only_the_fields_that_are_set() {
        let options = HostOptions { user: Some("deploy".into()), ..HostOptions::default() };
        assert_eq!(host_option_args(&options), vec!["-o", "User=deploy"]);
    }

    #[test]
    fn ssh_exec_with_host_options_places_them_after_extra_opts_and_before_the_host() {
        let cmd = ssh_exec_with_host_options("prod", "echo hi", &["-o", "BatchMode=yes"], &full_options());
        let args = args_of(&cmd);
        let batch = args.iter().position(|a| a == "BatchMode=yes").unwrap();
        let hostname = args.iter().position(|a| a == "HostName=10.0.0.1").unwrap();
        let identity = args.iter().position(|a| a == "-i").unwrap();
        let dd = args.iter().position(|a| a == "--").unwrap();
        assert!(batch < hostname && hostname < identity && identity < dd);
        assert_eq!(args[identity + 1], "/keys/id");
        for opt in ["User=deploy", "Port=2222", "IdentitiesOnly=yes"] {
            assert!(args[..dd].iter().any(|a| a == opt), "missing {opt}");
        }
        assert_eq!(&args[dd + 1..], ["prod", "echo hi"]);
    }

    #[test]
    fn ssh_exec_with_host_options_omits_them_without_any() {
        let args = args_of(&ssh_exec_with_host_options("prod", "echo hi", &[], &HostOptions::default()));
        assert!(!args.iter().any(|a| a == "-i" || a == "IdentitiesOnly=yes" || a.starts_with("HostName=")));
    }

    #[test]
    fn registered_aliases_in_reads_each_row_alias_and_skips_malformed_rows() {
        let hosts = serde_json::json!([{ "alias": "lab" }, { "hostname": "x" }, { "alias": 3 }, { "alias": "prod" }]);
        assert_eq!(registered_aliases_in(&hosts), vec!["lab".to_string(), "prod".to_string()]);
        assert!(registered_aliases_in(&serde_json::json!({ "alias": "lab" })).is_empty());
    }

    #[test]
    fn require_registered_host_accepts_this_machine_and_registered_aliases_only() {
        let aliases = vec!["lab".to_string(), "prod".to_string()];
        assert!(require_registered_host(&aliases, None).is_ok());
        assert!(require_registered_host(&[], None).is_ok());
        assert!(require_registered_host(&aliases, Some("prod")).is_ok());
        assert_eq!(
            require_registered_host(&aliases, Some("evil")),
            Err("evil is not a registered SSH host".to_string())
        );
        assert!(require_registered_host(&aliases, Some("Prod")).is_err());
        assert!(require_registered_host(&[], Some("prod")).is_err());
    }

    #[test]
    fn ensure_registered_host_without_a_registry_refuses_every_remote_host() {
        assert!(SSH_HOSTS_STORE.get().is_none());
        assert!(ensure_registered_host(None).is_ok());
        assert_eq!(ensure_registered_host(Some("lab")), Err("lab is not a registered SSH host".to_string()));
    }

    #[test]
    fn ssh_exec_batch_fails_fast_before_the_shared_options() {
        let args = args_of(&ssh_exec_batch("lab", "echo hi"));
        let batch = args.iter().position(|a| a == "BatchMode=yes").unwrap();
        assert!(batch < args.iter().position(|a| a == "BatchMode=no").unwrap());
        assert_eq!(&args[args.len() - 2..], ["lab", "echo hi"]);
    }

    #[test]
    fn host_options_in_reads_the_matching_alias() {
        let key = TempIdentityFile::new("registry-match");
        let hosts = serde_json::json!([
            { "alias": "lab", "hostname": "10.0.0.2" },
            { "alias": "prod", "hostname": "10.0.0.1", "user": "deploy", "port": 2222, "identityFile": key.path() }
        ]);
        assert_eq!(
            host_options_in(hosts, "prod", Vec::new),
            HostOptions {
                hostname: Some("10.0.0.1".into()),
                user: Some("deploy".into()),
                port: Some(2222),
                identity_file: Some(key.path()),
            }
        );
    }

    #[test]
    fn host_options_in_reads_a_legacy_row_absent_from_ssh_config_without_optional_fields() {
        let hosts = serde_json::json!([{ "alias": "lab", "hostname": "lab.internal", "user": null }]);
        assert_eq!(
            host_options_in(hosts, "lab", Vec::new),
            HostOptions { hostname: Some("lab.internal".into()), ..HostOptions::default() }
        );
    }

    #[test]
    fn host_options_in_drops_each_invalid_field_on_its_own() {
        let key = TempIdentityFile::new("registry-invalid-fields");
        let invalid_rows = [
            serde_json::json!({ "hostname": "-oProxyCommand=evil", "user": "a b", "port": 0 }),
            serde_json::json!({ "hostname": "prod host", "user": "-l", "port": 70000 }),
            serde_json::json!({ "hostname": "%h.example.com", "user": "", "port": "22" }),
            serde_json::json!({ "hostname": "", "user": "me;id", "port": 22.5 }),
        ];
        for mut row in invalid_rows {
            row["alias"] = "prod".into();
            row["identityFile"] = key.path().into();
            assert_eq!(host_options_in(serde_json::json!([row.clone()]), "prod", Vec::new), key_only(&key.path()), "{row}");
        }
    }

    #[test]
    fn host_options_in_keeps_the_valid_fields_next_to_an_invalid_one() {
        let hosts = serde_json::json!([{ "alias": "prod", "hostname": "fe80::1", "user": "me@corp", "port": -1 }]);
        assert_eq!(
            host_options_in(hosts, "prod", Vec::new),
            HostOptions { hostname: Some("fe80::1".into()), user: Some("me@corp".into()), ..HostOptions::default() }
        );
    }

    #[test]
    fn host_options_in_has_no_key_for_an_unknown_alias_or_unset_empty_or_missing_file() {
        let hosts = serde_json::json!([
            { "alias": "lab" },
            { "alias": "blank", "identityFile": "" },
            { "alias": "moved", "identityFile": std::env::temp_dir().join("atelier-moved-key").to_string_lossy() },
            { "alias": "relative", "identityFile": "id_ed25519" }
        ]);
        for alias in ["lab", "blank", "moved", "relative", "prod"] {
            assert_eq!(host_options_in(hosts.clone(), alias, Vec::new), HostOptions::default(), "{alias}");
        }
    }

    #[test]
    fn host_options_in_skips_malformed_rows_without_dropping_the_rest() {
        let key = TempIdentityFile::new("registry-malformed");
        let hosts = serde_json::json!([
            { "alias": 42 },
            "garbage",
            { "alias": "prod", "hostname": 7 },
            { "alias": "prod", "identityFile": key.path() }
        ]);
        assert_eq!(host_options_in(hosts, "prod", Vec::new), key_only(&key.path()));
    }

    #[test]
    fn host_options_in_is_empty_for_a_malformed_registry() {
        assert_eq!(host_options_in(serde_json::json!({ "alias": "prod" }), "prod", Vec::new), HostOptions::default());
    }

    const FIELD_SAMPLES: &str = include_str!("../../../../../packages/shared/src/fixtures/sshHostFields.json");

    fn samples(field: &str, kind: &str) -> Vec<serde_json::Value> {
        let all: serde_json::Value = serde_json::from_str(FIELD_SAMPLES).unwrap();
        all[field][kind].as_array().unwrap().clone()
    }

    #[test]
    fn field_validators_agree_with_the_shared_samples() {
        for (field, check) in [("hostname", is_valid_ssh_hostname as fn(&str) -> bool), ("user", is_valid_ssh_user)] {
            for v in samples(field, "valid") {
                assert!(check(v.as_str().unwrap()), "{field} {v}");
            }
            for v in samples(field, "invalid") {
                assert!(!check(v.as_str().unwrap()), "{field} {v}");
            }
        }
        for v in samples("port", "valid") {
            assert!(valid_port(&v).is_some(), "port {v}");
        }
        for v in samples("port", "invalid") {
            assert_eq!(valid_port(&v), None, "port {v}");
        }
    }

    fn config_host(alias: &str, hostname: &str, user: Option<&str>, port: Option<u16>) -> SshHost {
        SshHost { alias: alias.into(), hostname: Some(hostname.into()), user: user.map(String::from), port }
    }

    #[test]
    fn host_options_in_leaves_an_imported_row_to_ssh_config_but_keeps_its_key() {
        let key = TempIdentityFile::new("registry-imported");
        let hosts = serde_json::json!([{
            "alias": "prod", "hostname": "10.0.0.1", "user": "deploy", "port": 2222,
            "identityFile": key.path(), "source": "ssh-config"
        }]);
        let options = host_options_in(hosts, "prod", || panic!("a marked row must not read the ssh config"));
        assert_eq!(options, key_only(&key.path()));
    }

    #[test]
    fn host_options_in_overrides_for_a_manual_row_without_reading_ssh_config() {
        let hosts = serde_json::json!([{ "alias": "prod", "hostname": "10.0.0.1", "source": "manual" }]);
        let options = host_options_in(hosts, "prod", || panic!("a marked row must not read the ssh config"));
        assert_eq!(options, HostOptions { hostname: Some("10.0.0.1".into()), ..HostOptions::default() });
    }

    #[test]
    fn host_options_in_treats_a_legacy_row_matching_ssh_config_as_imported() {
        let hosts = serde_json::json!([{ "alias": "prod", "hostname": "10.0.0.1", "user": "deploy", "port": 2222 }]);
        let config = || vec![config_host("prod", "10.0.0.1", Some("deploy"), Some(2222))];
        assert_eq!(host_options_in(hosts, "prod", config), HostOptions::default());
    }

    #[test]
    fn host_options_in_treats_a_legacy_row_that_differs_from_ssh_config_as_manual() {
        let hosts = serde_json::json!([{ "alias": "prod", "hostname": "10.0.0.9", "user": "deploy", "port": 2222 }]);
        let config = || vec![config_host("prod", "10.0.0.1", Some("deploy"), Some(2222))];
        assert_eq!(
            host_options_in(hosts, "prod", config),
            HostOptions {
                hostname: Some("10.0.0.9".into()),
                user: Some("deploy".into()),
                port: Some(2222),
                identity_file: None,
            }
        );
    }

    #[test]
    fn follows_ssh_config_only_matches_the_same_alias() {
        let target = config_host("prod", "10.0.0.1", None, None);
        assert!(follows_ssh_config(None, &target, || vec![config_host("prod", "10.0.0.1", None, None)]));
        assert!(!follows_ssh_config(None, &target, || vec![config_host("lab", "10.0.0.1", None, None)]));
        assert!(follows_ssh_config(Some("ssh-config"), &target, Vec::new));
        assert!(!follows_ssh_config(Some("manual"), &target, Vec::new));
    }

    #[test]
    fn ssh_config_cache_reuses_the_parse_until_the_file_changes() {
        let path = std::env::temp_dir().join(format!("atelier-ssh-config-cache-{}", std::process::id()));
        let cache = Mutex::new(None);
        std::fs::write(&path, "Host prod\n  HostName 10.0.0.1\n").unwrap();
        let first = read_ssh_config_cached(&path, &cache);
        assert_eq!(first, vec![config_host("prod", "10.0.0.1", None, None)]);

        cache.lock().unwrap().as_mut().unwrap().hosts[0].alias = "from-cache".into();
        assert_eq!(read_ssh_config_cached(&path, &cache)[0].alias, "from-cache", "unchanged file must not be re-parsed");

        std::fs::write(&path, "Host lab\n  HostName 10.0.0.222\n").unwrap();
        assert_eq!(read_ssh_config_cached(&path, &cache), vec![config_host("lab", "10.0.0.222", None, None)]);

        std::fs::remove_file(&path).unwrap();
        assert_eq!(read_ssh_config_cached(&path, &cache), vec![]);
    }

    #[test]
    fn ssh_config_cache_misses_when_the_path_changes() {
        let dir = std::env::temp_dir();
        let first = dir.join(format!("atelier-ssh-config-path-a-{}", std::process::id()));
        let second = dir.join(format!("atelier-ssh-config-path-b-{}", std::process::id()));
        let content = "Host prod\n  HostName 10.0.0.1\n";
        std::fs::write(&first, content).unwrap();
        std::fs::write(&second, content).unwrap();
        let cache = Mutex::new(None);
        read_ssh_config_cached(&first, &cache);
        cache.lock().unwrap().as_mut().unwrap().hosts[0].alias = "from-cache".into();

        assert_eq!(read_ssh_config_cached(&second, &cache)[0].alias, "prod");
        assert_eq!(cache.lock().unwrap().as_ref().unwrap().path, second);
        std::fs::remove_file(&first).unwrap();
        std::fs::remove_file(&second).unwrap();
    }

    #[test]
    fn validate_identity_file_rejects_ssh_expansion_tokens() {
        let expected = "Identity file path can't contain '%' or '${' (ssh would expand them)";
        for path in ["/keys/%u", "/keys/${HOME}/id"] {
            let path = std::env::temp_dir().join(path.trim_start_matches('/'));
            assert_eq!(validate_identity_file(&path.to_string_lossy()).unwrap_err(), expected);
        }
    }

    #[test]
    fn ssh_argv_host_reads_the_argument_after_the_double_dash() {
        let args: Vec<String> = ["-t", "-o", "ConnectTimeout=30", "--", "prod", "bash -s"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(ssh_argv_host(&args), Some("prod"));
    }

    #[test]
    fn ssh_argv_host_is_none_without_a_double_dash_or_trailing_host() {
        assert_eq!(ssh_argv_host(&["prod".to_string()]), None);
        assert_eq!(ssh_argv_host(&["--".to_string()]), None);
    }

    #[test]
    fn validate_identity_file_rejects_a_relative_path() {
        assert_eq!(
            validate_identity_file("id_ed25519").unwrap_err(),
            "Identity file must be an absolute path"
        );
    }

    #[test]
    fn validate_identity_file_rejects_a_missing_file() {
        let path = std::env::temp_dir().join("atelier-missing-identity-file-test");
        let path = path.to_string_lossy();
        assert_eq!(validate_identity_file(&path).unwrap_err(), format!("No such file: {path}"));
    }

    #[test]
    fn validate_identity_file_rejects_a_directory() {
        let dir = std::env::temp_dir();
        let dir = dir.to_string_lossy();
        assert_eq!(validate_identity_file(&dir).unwrap_err(), format!("Not a file: {dir}"));
    }

    #[test]
    fn validate_identity_file_accepts_an_existing_file() {
        let key = TempIdentityFile::new("validate");
        assert_eq!(validate_identity_file(&key.path()), Ok(()));
    }

    #[test]
    fn ssh_forward_command_with_host_options_passes_them_before_the_host() {
        let args = args_of(&ssh_forward_command_with_host_options("host", 15000, 5173, &full_options()));
        let i = args.iter().position(|a| a == "-i").expect("`-i` present");
        let dd = args.iter().position(|a| a == "--").unwrap();
        assert!(i < dd);
        assert_eq!(args[i + 1], "/keys/id");
        for opt in ["HostName=10.0.0.1", "User=deploy", "Port=2222", "IdentitiesOnly=yes"] {
            assert!(args[..dd].iter().any(|a| a == opt), "missing {opt}");
        }
        assert_eq!(&args[dd + 1..], ["host"]);
    }

    #[test]
    fn ssh_forward_command_with_host_options_omits_them_without_any() {
        let args = args_of(&ssh_forward_command_with_host_options("host", 15000, 5173, &HostOptions::default()));
        assert!(!args.iter().any(|a| a == "-i" || a == "IdentitiesOnly=yes" || a.starts_with("HostName=")));
    }

    #[test]
    fn exec_and_forward_commands_bound_the_connect_with_the_shared_timeout() {
        let connect_timeout = format!("ConnectTimeout={SSH_CONNECT_TIMEOUT_SECS}");
        for args in [
            args_of(&ssh_exec_with_host_options("prod", "echo hi", &[], &HostOptions::default())),
            args_of(&ssh_forward_command_with_host_options("prod", 15000, 5173, &HostOptions::default())),
        ] {
            let dd = args.iter().position(|a| a == "--").unwrap();
            let i = args[..dd].iter().position(|a| *a == connect_timeout).expect("ConnectTimeout before the host");
            assert_eq!(args[i - 1], "-o");
        }
    }
}
