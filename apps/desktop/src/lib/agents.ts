import { isWindowsHost } from "@/lib/platform";

export type AgentId = "claude" | "opencode" | "codex" | "pi";

export type AgentCapabilities = {
  supportsModel: boolean;
  supportsPlanMode: boolean;
  // Where Atelier can run it as a chat (see src-tauri/src/commands/chat.rs).
  chat?: "local" | "localAndRemote";
  // Passes on the effort that was chosen in a chat.
  effortFlag?: string;
  // The agent's TUI can be heuristically classified by classifyScreen.ts as a
  // last-resort fallback when deterministic status install fails.
  supportsScreenClassifyFallback: boolean;
  // The CLI accepts a session id assigned by Atelier: assignFlag on the pane's
  // first launch, resumeFlag on every relaunch. formatId maps the pane's UUID
  // to the id shape the CLI accepts. Absent: every launch starts fresh.
  sessionResume?: { assignFlag: string; resumeFlag: string; formatId?: (id: string) => string };
  // Resumes the newest session of the folder, for a pane from before Atelier
  // chose the agent's session ids (Session.agentSessionStarted). Resolved by
  // usePtySession.ts, not buildCommand.
  discoverSessionFlag?: string;
};

export const AGENTS: Record<
  AgentId,
  {
    label: string;
    // For sentences, when the label is long.
    shortLabel?: string;
    command: string;
    args: string[];
    capabilities: AgentCapabilities;
  }
> = {
  claude: {
    label: "Claude Code",
    shortLabel: "Claude",
    // pwsh hosts claude so PATH / .cmd resolution work as expected on Windows
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "claude"],
    capabilities: {
      supportsModel: true,
      supportsPlanMode: true,
      chat: "localAndRemote",
      effortFlag: "--effort",
      supportsScreenClassifyFallback: true,
      sessionResume: { assignFlag: "--session-id", resumeFlag: "--resume" },
    },
  },
  opencode: {
    label: "OpenCode",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "opencode"],
    // OpenCode v2 dropped the `tui` subcommand and rejects `--model` on its
    // root TUI command (only `run`/`mini` accept it).
    capabilities: {
      supportsModel: false,
      supportsPlanMode: false,
      chat: "local",
      supportsScreenClassifyFallback: false,
      // `--session` creates the session when the id is new, so one flag covers
      // both launches. OpenCode rejects ids that don't start with "ses".
      sessionResume: {
        assignFlag: "--session",
        resumeFlag: "--session",
        formatId: (id) => `ses_${id.replace(/-/g, "")}`,
      },
    },
  },
  // Second example non-Claude provider, proving the abstraction extends
  // without touching buildCommand/usePtySession: only this map entry plus a
  // matching JsonHookConfig in status_integration.rs (data, not new logic)
  // were added. Launch flag support is left conservatively off rather
  // than guessed, since Codex's CLI flags weren't verified for this pass.
  codex: {
    label: "Codex",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "codex"],
    capabilities: {
      supportsModel: false,
      supportsPlanMode: false,
      supportsScreenClassifyFallback: false,
    },
  },
  pi: {
    label: "Pi Coding Agent",
    shortLabel: "Pi",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "pi"],
    capabilities: {
      supportsModel: true,
      supportsPlanMode: false,
      supportsScreenClassifyFallback: false,
      chat: "localAndRemote",
      effortFlag: "--thinking",
      // Creates the session when the id is new. Needs Pi 0.76.
      sessionResume: { assignFlag: "--session-id", resumeFlag: "--session-id" },
      discoverSessionFlag: "--session",
    },
  },
};

// Persisted data may name an agent this build no longer knows.
export function agentLabel(agentId: AgentId): string {
  return AGENTS[agentId]?.label ?? agentId;
}

export function agentShortLabel(agentId: AgentId): string {
  return AGENTS[agentId]?.shortLabel ?? agentLabel(agentId);
}

export function canChat(agentId: AgentId | undefined, remoteHost: string | undefined): boolean {
  const chat = agentId && AGENTS[agentId]?.capabilities.chat;
  return remoteHost ? chat === "localAndRemote" : !!chat;
}

/** The pane's conversation id in the form that the agent's CLI accepts. */
export function agentSessionId(agentId: AgentId, id: string): string {
  return AGENTS[agentId].capabilities.sessionResume?.formatId?.(id) ?? id;
}

// The first token of an agent's final launch arg is the binary that must
// resolve on PATH.
export function agentBinaryName(agentId: AgentId): string {
  const agent = AGENTS[agentId];
  const cliInvocation = agent.args[agent.args.length - 1];
  return cliInvocation.split(" ")[0];
}

export type SshHost = {
  alias: string;
  hostname?: string;
  user?: string;
  port?: number;
  // Absolute path to a private key, passed as `-i` (with IdentitiesOnly=yes)
  // to every ssh invocation for this alias — see commands::ssh::host_option_args.
  identityFile?: string;
  // "ssh-config" while an imported row's hostname/user/port still mirror
  // ~/.ssh/config: they are then left to the config instead of passed as
  // overrides, so later config edits apply. Rows without it predate the field.
  source?: "ssh-config" | "manual";
  // Used when a new workspace is created on this host: the preselected agent
  // (falls back to settings.defaultAgentId) and where the folder picker starts.
  defaultAgentId?: AgentId;
  workspaceRoot?: string;
};

export type CommandSpec = {
  command: string;
  args: string[];
  cwd?: string;
  // Written to the spawned process's stdin right after it starts (see
  // usePtySession.ts) instead of being embedded in argv — how a remote ssh
  // session receives its script (see remoteBashScript) without exposing env
  // exports/launch args to `ps auxww` on the remote host for the session's
  // lifetime. Never set for local commands.
  stdin?: string;
};

// Shell wrapper prologues emitting the two OSC markers the Rust-side
// `OscScanner` (apps/desktop/src-tauri/src/commands/osc.rs) recognizes on the
// PTY stream: OSC 7 (live cwd, re-emitted on every prompt render) and OSC 777
// (a private "shell ready" marker, printed once at startup — see osc.rs for
// why 777 rather than the OSC 133 prompt-boundary convention). Injected into
// every local/remote, agent/terminal launch so the marker is always present
// regardless of launch options.
//
// Local (pwsh): overrides the `prompt` function — chaining to the original
// via a saved reference — so cwd changes made while a human types commands
// in a terminal pane are tracked live. An agent pane's `claude`/`opencode`
// process takes over the foreground immediately after, so only the initial
// cwd is captured there; that's an accepted limitation (the agent, not the
// hosting shell, owns further cd's once launched).
//
// `$pwd.ProviderPath` forward-slashed is either a drive path (`C:/Users/x`)
// or, for a UNC cwd, already starts with `//server/share` — osc.rs's parser
// expects a UNC payload shaped `file://server/share/dir` (host = server), so
// the UNC case is emitted as-is (no COMPUTERNAME prefix) rather than always
// prepending the local machine name, which would garble the real server name.
export const PWSH_OSC_PROLOGUE =
  "$__atelierPrompt=$function:prompt;" +
  "function prompt{" +
  "$__p=(($pwd.ProviderPath) -replace '\\\\','/');" +
  "$__r=if($__p.StartsWith('//')){$__p.Substring(2)}else{$env:COMPUTERNAME+'/'+$__p};" +
  "Write-Host -NoNewline ([char]27+']7;file://'+$__r+[char]7);" +
  "& $__atelierPrompt" +
  "};" +
  "Write-Host -NoNewline ([char]27+']777;ready'+[char]7)";

// Remote (bash/zsh over SSH): PROMPT_COMMAND re-fires on every prompt render
// (bash-native; best-effort on zsh, which some builds also honor for bash
// compatibility). No pre-existing PROMPT_COMMAND to chain to — this always
// runs first, before `cd` into the workspace folder.
export const REMOTE_OSC_PROLOGUE =
  `printf '\\033]777;ready\\007' && export PROMPT_COMMAND='printf "\\033]7;file://%s%s\\007" "$(hostname)" "$(pwd)"'`;

// Local (POSIX shell on Linux/macOS): the remote markers, plus the initial cwd
// emitted once for agent panes, whose shell renders no prompt. OSC 7 carries
// an empty host: osc.rs reads a local session's non-empty host as a UNC server.
export const POSIX_OSC_PROLOGUE =
  `printf '\\033]777;ready\\007'; printf '\\033]7;file://%s\\007' "$PWD"; ` +
  `export PROMPT_COMMAND='printf "\\033]7;file://%s\\007" "$PWD"'`;

// The env exports/mkdir/cd preamble is fed to the remote pty as literal
// stdin (see remoteBashScript below), so the pty's own local echo prints it
// to the pane exactly as if the user had typed it. Clearing the screen (ED
// 2, `\033[2J` — not ED 3/`\033[3J`, which discards scrollback outright)
// right after `cd` succeeds wipes that echoed preamble; ssh's own
// trust-on-first-use warning and any earlier command's error, printed just
// before, stay recoverable by scrolling up because Terminal.tsx sets
// `scrollOnEraseInDisplay: true` (xterm.js's ED 2 default destroys the
// erased rows in place rather than scrolling them into history). Only `cd`
// is `&&`-chained to this: the exports/mkdir/pid-file writes ahead of it
// are `;`-joined best-effort (an unwritable status/pid path shouldn't block
// the launch), so a failure there is wiped from the visible screen — same
// as the happy path — into scrollback, not lost; only a failed `cd` is
// guaranteed to stay on the visible screen.
export const REMOTE_CLEAR_SCREEN = `printf '\\033[H\\033[2J'`;

// The Claude Code session id (a UUID) to launch or resume a pane's `claude`
// process with. `resume: false` = first-ever launch, assign the id;
// `resume: true` = pane was already launched before, resume that conversation.
export type ClaudeSessionArg = { id: string; resume: boolean };

// The short model aliases Claude Code's CLI accepts directly as `--model
// <alias>`, used by LaunchControls' launch dialog.
export const MODEL_ALIASES = ["opus", "sonnet", "haiku"] as const;
export const MODEL_ALIAS_LABELS: Record<(typeof MODEL_ALIASES)[number], string> = {
  opus: "Opus",
  sonnet: "Sonnet",
  haiku: "Haiku",
};

export type LaunchOptions = {
  model?: string;
  planMode?: boolean;
  extraArgs?: string;
  // A ClaudeProfile id (see lib/claudeProfiles.ts) — not a CLI flag; it picks
  // the pane's CLAUDE_CONFIG_DIR. "" = explicitly the host default, so a
  // session can opt out of a workspace default account.
  accountId?: string;
  // Not a CLI flag either: the pane is a chat instead of the agent's own terminal UI.
  chat?: boolean;
  // Set from a chat, and kept for its next start.
  effort?: string;
};

// Ordered flags from launch options, capability-gated per agent. extraArgs is
// appended raw (one trailing token) so the user's own quoting survives.
// quoteModel single-quotes the free-text model value for the remote bash path
// (the local pwsh -Command string is re-parsed by pwsh, so it stays unquoted
// there).
// Note: extraArgs quoting semantics differ by platform — pwsh re-parses locally,
// bash parses remotely. This is intentional; users must quote for their target shell.
function buildLaunchArgs(agentId: AgentId, launch?: LaunchOptions, quoteModel = false): string[] {
  if (!launch) return [];
  const caps = AGENTS[agentId].capabilities;
  const out: string[] = [];
  const model = launch.model?.trim();
  if (model && caps.supportsModel) out.push("--model", quoteModel ? `'${escapeSingleQuotes(model)}'` : model);
  if (launch.effort && caps.effortFlag) out.push(caps.effortFlag, launch.effort);
  if (launch.planMode && caps.supportsPlanMode) out.push("--permission-mode", "plan");
  if (launch.extraArgs?.trim()) out.push(launch.extraArgs.trim());
  return out;
}

// The Claude Code session UUID for this pane. `resume: false` means this is
// the session's first-ever launch (assign the id); `resume: true` means the
// pane was already launched once before (resume that conversation).
// quoteId mirrors buildLaunchArgs' quoteModel: escaped for the remote bash
// path, left unquoted locally since pwsh re-parses the -Command string.
// Capability-gated like buildLaunchArgs: a workspace's claudeSessionId is
// assigned regardless of agent (see store/workspaces.ts), so an agent without
// sessionResume (e.g. codex) must not receive any session flag.
function buildSessionArgs(agentId: AgentId, claudeSession?: ClaudeSessionArg, quoteId = false): string[] {
  const sessionResume = AGENTS[agentId].capabilities.sessionResume;
  if (!claudeSession || !sessionResume) return [];
  const flag = claudeSession.resume ? sessionResume.resumeFlag : sessionResume.assignFlag;
  const rawId = agentSessionId(agentId, claudeSession.id);
  const id = quoteId ? `'${escapeSingleQuotes(rawId)}'` : rawId;
  return [flag, id];
}

// Per-field reconciliation: an override field wins when present (including an
// explicit `false`); otherwise fall back to the default.
export function resolveLaunchOptions(
  defaults?: LaunchOptions,
  override?: LaunchOptions,
): LaunchOptions {
  return {
    model: override?.model ?? defaults?.model,
    planMode: override?.planMode ?? defaults?.planMode,
    extraArgs: override?.extraArgs ?? defaults?.extraArgs,
    accountId: override?.accountId ?? defaults?.accountId,
    chat: override?.chat ?? defaults?.chat,
    effort: override?.effort ?? defaults?.effort,
  };
}

// The single place that assembles the hardened ssh argument list every remote
// launch/terminal/tool path shares. `--` terminates ssh option parsing so a
// host starting with `-` can't be read as an option (e.g. -oProxyCommand); it
// always sits immediately before the untrusted host. ConnectTimeout bounds a
// hung connect; StrictHostKeyChecking=accept-new auto-trusts a new host key so
// the PTY never blocks on an interactive yes/no host-key prompt. `-t` (force a
// TTY) is only added for interactive sessions.
export function buildSshWrapArgs(
  remoteHost: string,
  remoteCommand: string,
  opts?: { interactive?: boolean },
): string[] {
  return [
    ...(opts?.interactive ? ["-t"] : []),
    "-o",
    "ConnectTimeout=30",
    "-o",
    "StrictHostKeyChecking=accept-new",
    "--",
    remoteHost,
    remoteCommand,
  ];
}

// The remote wrapper bash starts with `--norc` (see remoteBashScript): fed from
// a PTY it is interactive in bash's terms, so a plain `bash -s` sources
// ~/.bashrc before running the script — and Fedora/RHEL's /etc/bashrc then sets
// `SHELL=/bin/bash` for interactive shells. A handoff built from that variable
// exec'd bash instead of the user's zsh, so every remote pane (terminal and
// agent) came up as a bare, rc-less bash and ~/.zshrc — where the
// keyring-backed secrets exported by `infisical-sync` live — never ran.
//
// `--norc` alone would be enough on those hosts, but the login shell is read
// from the password database anyway: it is the shell a manual `ssh` gets, and
// it also covers a host whose sshd never set SHELL (where `exec $SHELL -l`
// collapses to `exec -l`, a bash builtin no-op that silently leaves the pane in
// the script reader). getent is absent on macOS, hence the $SHELL then /bin/sh
// fallbacks.
const REMOTE_LOGIN_SHELL_LOOKUP = `__atelier_shell=$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f7)`;
const REMOTE_LOGIN_SHELL = "${__atelier_shell:-${SHELL:-/bin/sh}}";

// The exec into the user's real interactive login shell — the one thing both the
// remote terminal pane and remoteBashScript's interactive path end with. `-l -i`
// so the rc files are sourced (ssh-agent, PATH, keyring secrets); grouped
// (`{ …; }`) so the lookup rides inside the caller's `&&` chain, and `|| exit $?`
// inside the group so a handoff that can't exec fails the pane loudly instead of
// dropping back into the script reader.
function remoteLoginShellHandoff(): string {
  return `{ ${REMOTE_LOGIN_SHELL_LOOKUP}; exec "${REMOTE_LOGIN_SHELL}" -l -i || exit $?; }`;
}

// The agent line for a POSIX shell (remote bash, or the local login shell off
// Windows): flags and the positional prompt are single-quoted, since the shell
// parses free text.
function posixAgentLine(
  agentId: AgentId,
  cliInvocation: string,
  launch?: LaunchOptions,
  prompt?: string,
  claudeSession?: ClaudeSessionArg,
): string {
  const flags = [...buildSessionArgs(agentId, claudeSession, true), ...buildLaunchArgs(agentId, launch, true)];
  const promptSuffix = prompt ? ` '${escapeSingleQuotes(flatten(prompt))}'` : "";
  return `${cliInvocation}${flags.length ? ` ${flags.join(" ")}` : ""}${promptSuffix}`;
}

// Off Windows, a local pane runs the user's own login shell, so its rc files set
// PATH (nvm, ~/.local/bin) as in a normal terminal. /bin/sh prints the markers,
// then execs it; an agent line is passed as $1, so it needs no second quoting.
function localPosixCommand(folder: string, agentLine?: string): CommandSpec {
  const shell = `exec "\${SHELL:-/bin/sh}" -l`;
  return {
    command: "/bin/sh",
    args: agentLine
      ? ["-c", `${POSIX_OSC_PROLOGUE}; ${shell} -i -c "$1"`, "sh", agentLine]
      : ["-c", `${POSIX_OSC_PROLOGUE}; ${shell}`],
    cwd: folder,
  };
}

// The local-launch shape for an agent pane on Windows: pwsh hosts the agent so PATH / .cmd resolution work, and the whole
// `-Command` string is re-parsed by pwsh — so flags stay unquoted and the
// positional prompt is double-quoted/backtick-escaped rather than passed as a
// separate argv token. The composed line replaces the agent's own final arg.
// `prologue`, when given, is prepended (the OSC marker installer).
function localPwshCommand(
  agentId: AgentId,
  folder: string,
  cliInvocation: string,
  flags: string[],
  prompt?: string,
  prologue?: string,
): CommandSpec {
  const agent = AGENTS[agentId];
  const promptSuffix = prompt ? ` "${quotePwsh(flatten(prompt))}"` : "";
  const line = `${cliInvocation}${flags.length ? ` ${flags.join(" ")}` : ""}${promptSuffix}`;
  return {
    command: agent.command,
    args: [...agent.args.slice(0, -1), prologue ? `${prologue}; ${line}` : line],
    cwd: folder,
  };
}

/**
 * Returns the command, args, and cwd needed to start an agent session for the
 * given workspace. Remote workspaces tunnel through SSH; local ones use the
 * native agent command with the workspace folder as cwd.
 */
export function buildCommand(
  agentId: AgentId,
  folder: string,
  remoteHost?: string,
  statusPath?: string,
  launch?: LaunchOptions,
  initialPrompt?: string,
  claudeSession?: ClaudeSessionArg,
  // Pre-synthesized multi-root context (see lib/multiRootContext.ts), prepended
  // ahead of initialPrompt rather than replacing it — same mechanism as ticket
  // instructions. The caller decides when to pass this (workspace has
  // `folders` with length > 1); buildCommand stays a pure sync composer.
  combinedContext?: string,
  env?: Record<string, string>,
  // $HOME-relative marker path (see lib/statusFile.ts's remoteRootPidFilePath)
  // the remote-background-shell-detection poll (#447) reads the session's
  // own root pid from — written here as $$, before the script hands off to
  // the login shell via `exec`, which preserves the pid across the exec.
  // Appended last (rather than grouped with statusPath) so every existing
  // positional call site is unaffected by its addition.
  rootPidPath?: string,
): CommandSpec {
  const agent = AGENTS[agentId];
  const agentCmd = agent.args[agent.args.length - 1];
  const prompt = composePrompt(initialPrompt, combinedContext);

  if (remoteHost) {
    // statusPath/rootPidPath are colon-sanitized $HOME-relative paths with no
    // shell metacharacters. rootPidPath is double-quoted below — double
    // quotes still let $HOME expand (only single quotes would suppress it),
    // and guard against a $HOME containing a space becoming two arguments.
    const prefix =
      remoteEnvExports(env) +
      (statusPath ? `export ATELIER_STATUS_FILE=${statusPath}; mkdir -p "$(dirname "$ATELIER_STATUS_FILE")"; ` : "") +
      (rootPidPath ? `mkdir -p "$(dirname "${rootPidPath}")"; echo $$ > "${rootPidPath}"; ` : "");
    const remoteLine = posixAgentLine(agentId, agentCmd, launch, prompt, claudeSession);
    const { remoteCommand, stdin } = remoteBashScript(
      `${prefix}cd ${remotePathArg(folder)} && ${REMOTE_CLEAR_SCREEN} && ${REMOTE_OSC_PROLOGUE}`,
      true,
      remoteLine,
    );
    return {
      command: "ssh",
      args: buildSshWrapArgs(remoteHost, remoteCommand, { interactive: true }),
      cwd: undefined,
      stdin,
    };
  }
  if (!isWindowsHost()) return localPosixCommand(folder, posixAgentLine(agentId, agentCmd, launch, prompt, claudeSession));
  return localPwshCommand(
    agentId,
    folder,
    agentCmd,
    [...buildSessionArgs(agentId, claudeSession), ...buildLaunchArgs(agentId, launch)],
    prompt,
    PWSH_OSC_PROLOGUE,
  );
}

export function composePrompt(initialPrompt?: string, combinedContext?: string): string | undefined {
  const context = combinedContext?.trim();
  const base = initialPrompt?.trim();
  if (!context) return base;
  return base ? `${context}\n\n${base}` : context;
}

const flatten = (value: string): string => value.replace(/\r?\n/g, " ");

// Escapes a value for use inside a pwsh double-quoted string (backtick is the
// escape char). Backtick first so the escapes we add aren't re-escaped.
function quotePwsh(value: string): string {
  return value.replace(/`/g, "``").replace(/"/g, '`"').replace(/\$/g, "`$");
}

export function buildTerminalCommand(
  folder: string,
  remoteHost?: string,
  env?: Record<string, string>,
  // See buildCommand's rootPidPath param — same marker-write mechanism,
  // applied here too so remote terminal panes get background-shell
  // detection symmetrically with remote agent panes.
  rootPidPath?: string,
): CommandSpec {
  if (remoteHost) {
    const rootPidPrefix = rootPidPath ? `mkdir -p "$(dirname "${rootPidPath}")"; echo $$ > "${rootPidPath}"; ` : "";
    const { remoteCommand, stdin } = remoteBashScript(
      `${rootPidPrefix}${remoteEnvExports(env)}cd ${remotePathArg(folder)} && ${REMOTE_CLEAR_SCREEN} && ${REMOTE_OSC_PROLOGUE} && ${remoteLoginShellHandoff()}`,
    );
    return {
      command: "ssh",
      args: buildSshWrapArgs(remoteHost, remoteCommand, { interactive: true }),
      cwd: undefined,
      stdin,
    };
  }
  if (!isWindowsHost()) return localPosixCommand(folder);
  // -NoExit runs the prologue (installs the OSC-emitting prompt, prints the
  // ready marker) then drops into the same session's interactive prompt loop,
  // instead of exiting once the -Command script finishes.
  return { command: "pwsh.exe", args: ["-NoLogo", "-NoProfile", "-NoExit", "-Command", PWSH_OSC_PROLOGUE], cwd: folder };
}

export function escapeSingleQuotes(value: string): string {
  return value.replace(/'/g, "'\\''");
}

// TS counterpart of the Rust `remote_path_arg` helper (src-tauri/src/commands/ssh.rs):
// a shell-safe argument expression for a remote path, expanding a leading `~` via the
// remote's own $HOME instead of relying on the shell's tilde expansion — which
// single-quoting `path` (needed to prevent injection) would otherwise suppress.
// RemoteFolderPicker defaults to (and can produce) a `~`-relative folder, so every
// `cd '${folder}'` built from it needs this instead of a plain escape+quote.
export function remotePathArg(path: string): string {
  if (path === "~") return `"$HOME"`;
  if (path.startsWith("~/")) return `"$HOME"/'${escapeSingleQuotes(path.slice(2))}'`;
  return `'${escapeSingleQuotes(path)}'`;
}

// ssh does not forward the local client's environment to the remote session
// by default (no SendEnv/SetEnv configured) — `cmd.env()` on the spawned ssh
// process only sets variables the ssh binary itself sees, not the remote
// shell. So workspace/project env vars must be injected into the remote
// script itself, the same way ATELIER_STATUS_FILE already is. Keys are
// validated against the POSIX shell identifier grammar (env vars can come
// from an imported workspace file — see workspaceImportFile.ts — which
// doesn't enforce this) so an invalid key can't break out of the `export`
// statement into the surrounding script. This is a defense-in-depth boundary
// check, not the primary UX for invalid keys — see envRows.ts/
// workspaceImportFile.ts for where the editor/import boundaries validate and
// surface this to the user instead of silently dropping.
export const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

// TERM is absent: ssh sends its own with the pty request (see set_session_env in pty.rs).
const REMOTE_TERMINAL_ENV = { COLORTERM: "truecolor", TERM_PROGRAM: "atelier" };

export function remoteEnvExports(env: Record<string, string> | undefined): string {
  return Object.entries({ ...REMOTE_TERMINAL_ENV, ...env })
    .filter(([key]) => ENV_KEY_PATTERN.test(key))
    .map(([key, value]) => `export ${key}='${escapeSingleQuotes(value)}'; `)
    .join("");
}

// The ssh remote command (see buildSshWrapArgs) is a fixed, secret-free
// string — `bash --norc -s` reads its script from standard input rather than
// from argv, so nothing this function composes (env exports, cd targets, launch
// lines/prompts) is ever visible via `ps auxww`/`/proc/<pid>/cmdline` on the
// remote host, unlike the previous `exec "$SHELL" -l -i -c "<script>"` form
// which put the whole (base64) script in argv for the session's lifetime. The
// caller (usePtySession.ts) writes the returned `stdin` to the spawned ssh
// process's pty right after start, exactly as if it had been typed.
//
// `--norc` keeps that wrapper non-sourcing: on a PTY `bash -s` is interactive,
// so a bare `bash -s` would read ~/.bashrc first and, on Fedora/RHEL, have its
// SHELL rewritten to /bin/bash by /etc/bashrc before the handoff below ever
// looks at it (see REMOTE_LOGIN_SHELL_LOOKUP).
//
// `tail`, when given, is appended on its own line AFTER `script` rather than
// chained into it with `&&` — when `interactive` is also true, `script` ends
// by exec-ing into the user's real login shell (see below), and `tail` is
// meant to run INSIDE that shell, not the `bash -s` reader.
//
// interactive=true has `script` hand off to the user's own interactive login
// shell instead of staying in `bash -s`. The script reader never sources an rc
// file like ~/.zshrc, which is where ssh-agent and the keyring-backed secrets
// are registered — so git-over-SSH inside the agent would have no agent, and an
// agent needing those secrets would start without them. An interactive login
// shell sources that rc, matching what a manual `ssh` session gets.
//
// Tradeoff (documented per issue #422): `tail` relies on bash reading its
// piped stdin line-by-line (not read-ahead-buffered), so unread bytes
// (`tail`) are still sitting in the pty for the exec'd `$SHELL -l -i` to
// read next — the same mechanism self-extracting shell installers depend on
// to hand off to a payload after `exec`. This is standard, well-established
// shell behavior, but wasn't verified against a real remote host as part of
// this change.
export function remoteBashScript(
  script: string,
  interactive = false,
  tail?: string,
): { remoteCommand: string; stdin: string } {
  const handoff = interactive ? ` && ${remoteLoginShellHandoff()}` : "";
  // `bash -s` reads and runs each stdin line regardless of the previous
  // line's exit status — so without this, `script` failing at its final,
  // `&&`-chained step (typically `cd` into a workspace folder that no
  // longer exists) still let `tail` (the next line — the agent/script
  // launch command) run, in whatever directory that left it in. `|| exit
  // $?` makes bash -s exit with that same failure status instead of
  // reading on, so `tail` never runs after a failed `cd`/handoff (#460).
  // Only applied when interactive: the non-interactive path has no handoff
  // to guard and no real caller pairs it with a `tail`.
  const failSafe = interactive ? " || exit $?" : "";
  const tailLine = tail ? `\n${tail}` : "";
  return { remoteCommand: "bash --norc -s", stdin: `${script}${handoff}${failSafe}${tailLine}\n` };
}
