export type AgentId = "claude" | "opencode" | "codex" | "pi";

export type AgentCapabilities = {
  supportsModel: boolean;
  supportsPlanMode: boolean;
  // The agent's TUI can be heuristically classified by classifyScreen.ts as a
  // last-resort fallback when deterministic status install fails.
  supportsScreenClassifyFallback: boolean;
  // The CLI has a session-id/resume flag pair to reattach a prior conversation.
  supportsSessionResume: boolean;
  // A flag to resume a session whose id must be *discovered* after the fact
  // (the agent mints its own id and can't accept a pre-assigned one from
  // Atelier), as opposed to supportsSessionResume's assign-then-resume model.
  // Resolved by usePtySession.ts, not buildCommand — see agents.ts's own
  // buildSessionArgs, which is untouched by this field.
  discoverSessionFlag?: string;
  // The CLI supports `-p --output-format stream-json --input-format
  // stream-json` (non-interactive, structured event output) — gates
  // buildChatCommand. Only `claude` today; every other agent explicitly
  // opts out rather than being silently assumed capable.
  supportsChatMode?: boolean;
};

export const AGENTS: Record<
  AgentId,
  {
    label: string;
    command: string;
    args: string[];
    capabilities: AgentCapabilities;
  }
> = {
  claude: {
    label: "Claude Code",
    // pwsh hosts claude so PATH / .cmd resolution work as expected on Windows
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "claude"],
    capabilities: {
      supportsModel: true,
      supportsPlanMode: true,
      supportsScreenClassifyFallback: true,
      supportsSessionResume: true,
      supportsChatMode: true,
    },
  },
  opencode: {
    label: "OpenCode",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "opencode tui"],
    capabilities: {
      supportsModel: true,
      supportsPlanMode: false,
      supportsScreenClassifyFallback: false,
      supportsSessionResume: false,
      supportsChatMode: false,
    },
  },
  // Second example non-Claude provider, proving the abstraction extends
  // without touching buildCommand/usePtySession: only this map entry plus a
  // matching JsonHookConfig in status_integration.rs (data, not new logic —
  // see docs/superpowers/specs/2026-07-08-provider-abstraction-opencode-design.md
  // §2) were added. Launch flag support is left conservatively off rather
  // than guessed, since Codex's CLI flags weren't verified for this pass.
  codex: {
    label: "Codex",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "codex"],
    capabilities: {
      supportsModel: false,
      supportsPlanMode: false,
      supportsScreenClassifyFallback: false,
      supportsSessionResume: false,
      supportsChatMode: false,
    },
  },
  pi: {
    label: "Pi Coding Agent",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "pi"],
    capabilities: {
      supportsModel: true,
      supportsPlanMode: false,
      supportsScreenClassifyFallback: false,
      supportsSessionResume: false,
      discoverSessionFlag: "--session",
      supportsChatMode: false,
    },
  },
};

// The first token of an agent's final launch arg (e.g. "claude" from "claude",
// "opencode" from "opencode tui") is the binary that must resolve on PATH.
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
  // to every ssh invocation for this alias — see commands::ssh::identity_args.
  identityFile?: string;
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
// <alias>`, shared by every "pick a model" control (LaunchControls' launch
// dialog, ChatStatusStrip's live chat-mode switcher) so the list and its
// labels can't drift apart between them.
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
// supportsSessionResume (e.g. opencode) must not receive these Claude-only flags.
function buildSessionArgs(agentId: AgentId, claudeSession?: ClaudeSessionArg, quoteId = false): string[] {
  if (!claudeSession || !AGENTS[agentId].capabilities.supportsSessionResume) return [];
  const flag = claudeSession.resume ? "--resume" : "--session-id";
  const id = quoteId ? `'${escapeSingleQuotes(claudeSession.id)}'` : claudeSession.id;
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

// The single local-launch shape both the interactive agent pane and chat mode
// use: pwsh hosts the agent so PATH / .cmd resolution work, and the whole
// `-Command` string is re-parsed by pwsh — so flags stay unquoted and the
// positional prompt is double-quoted/backtick-escaped rather than passed as a
// separate argv token. The composed line replaces the agent's own final arg.
// `prologue`, when given, is prepended (the OSC marker installer, for panes
// with a visible screen); chat mode passes none.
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
    // The remote model value is single-quoted (free text reaches a bash shell);
    // local stays unquoted above since pwsh re-parses the -Command string.
    const remoteArgs = [...buildSessionArgs(agentId, claudeSession, true), ...buildLaunchArgs(agentId, launch, true)];
    // The prompt is a positional arg; single-quote it for the remote bash shell.
    const promptSuffix = prompt ? ` '${escapeSingleQuotes(flatten(prompt))}'` : "";
    const remoteLine = `${agentCmd}${remoteArgs.length ? ` ${remoteArgs.join(" ")}` : ""}${promptSuffix}`;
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
  return localPwshCommand(
    agentId,
    folder,
    agentCmd,
    [...buildSessionArgs(agentId, claudeSession), ...buildLaunchArgs(agentId, launch)],
    prompt,
    PWSH_OSC_PROLOGUE,
  );
}

// Local-only (chat mode's SSH-remote support is a later phase, not this
// one — see the epic). Shares localPwshCommand with buildCommand's local
// branch, so the pwsh wrapping and prompt quoting are identical. No OSC
// prologue — that's cwd-tracking for a human typing in a terminal,
// meaningless for a piped stream-json subprocess with no visible screen.
//
// One invocation per TURN, not a long-lived process fed over stdin —
// verified against a real run (2026-09-08): `claude -p` is a one-shot query
// mode. It processes the prompt, emits its stream-json events ending in a
// `result` event, and exits on its own; it does not stay resident waiting
// for more input on stdin. `message` is the turn's prompt, passed
// positionally (same pwsh-backtick-escaping as buildCommand's own
// initialPrompt) rather than over `--input-format stream-json`, which this
// no longer needs.
export function buildChatCommand(
  agentId: AgentId,
  folder: string,
  message: string,
  claudeSession?: ClaudeSessionArg,
  launch?: LaunchOptions,
  // One escalated turn — the user explicitly clicked "Approve & run" on a
  // plan-mode reply. Uses --permission-mode acceptEdits (a real, documented
  // Claude Code mode: file edits are auto-accepted, everything else still
  // goes through permission checks), never the "just omit the flag" behavior
  // verified live (2026-09-08) to auto-run tool calls with zero confirmation
  // — that's undocumented and not something to rely on deliberately.
  // acceptEdits rather than bypassPermissions because the escalated turn is
  // an unconstrained fresh invocation: nothing ties it to the plan the user
  // actually read, so an injected instruction surviving in the resumed
  // conversation (from a file read or fetched page earlier in it) would
  // otherwise get blanket, uncheckable execution from a single click.
  // acceptEdits covers the case this feature is for (apply the described
  // edits) while leaving the non-edit tools gated.
  // TODO: scope the escalated turn to the approved plan itself (e.g.
  // --allowedTools derived from the plan's tool calls) — acceptEdits narrows
  // the blast radius but still doesn't bind the turn to what was approved.
  // Not sticky: the next non-escalated send reverts to plan mode.
  escalate?: boolean,
): CommandSpec {
  const agent = AGENTS[agentId];
  if (!agent.capabilities.supportsChatMode) {
    throw new Error(`buildChatCommand: ${agentId} does not support chat mode`);
  }
  const agentCmd = agentBinaryName(agentId);
  const sessionArgs = buildSessionArgs(agentId, claudeSession);
  const launchArgs = buildLaunchArgs(agentId, launch);
  // --verbose is required alongside -p --output-format stream-json — without
  // it, non-interactive stream-json output doesn't behave as documented.
  //
  // Safety default, independent of the terminal tab's own plan-mode toggle:
  // verified live (2026-09-08) that a headless `-p` invocation with no
  // --permission-mode flag executes tool calls (including Bash) with ZERO
  // gating — there's no TTY for Claude to prompt against, so nothing pauses
  // for approval, it just runs. Defaulting to plan mode here means nothing
  // executes without the reply itself describing the plan first, unless the
  // caller explicitly escalates (see `escalate` above).
  // Placed before sessionArgs/launchArgs so an explicit override in
  // launch.extraArgs (which buildLaunchArgs appends last) still wins — most
  // CLI arg parsers, Claude Code's included, take the last occurrence of a
  // repeated flag.
  const permissionMode = escalate ? "acceptEdits" : "plan";
  const chatFlags = ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", permissionMode];
  return localPwshCommand(agentId, folder, agentCmd, [...chatFlags, ...sessionArgs, ...launchArgs], message);
}

function composePrompt(initialPrompt?: string, combinedContext?: string): string | undefined {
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
      `${rootPidPrefix}${remoteEnvExports(env)}cd ${remotePathArg(folder)} && ${REMOTE_CLEAR_SCREEN} && ${REMOTE_OSC_PROLOGUE} && exec $SHELL -l`,
    );
    return {
      command: "ssh",
      args: buildSshWrapArgs(remoteHost, remoteCommand, { interactive: true }),
      cwd: undefined,
      stdin,
    };
  }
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

export function remoteEnvExports(env: Record<string, string> | undefined): string {
  if (!env) return "";
  return Object.entries(env)
    .filter(([key]) => ENV_KEY_PATTERN.test(key))
    .map(([key, value]) => `export ${key}='${escapeSingleQuotes(value)}'; `)
    .join("");
}

// The ssh remote command (see buildSshWrapArgs) is a fixed, secret-free
// string — `bash -s` reads its script from standard input rather than from
// argv, so nothing this function composes (env exports, cd targets, launch
// lines/prompts) is ever visible via `ps auxww`/`/proc/<pid>/cmdline` on the
// remote host, unlike the previous `exec "$SHELL" -l -i -c "<script>"` form
// which put the whole (base64) script in argv for the session's lifetime.
// The caller (usePtySession.ts) writes the returned `stdin` to the spawned
// ssh process's pty right after start, exactly as if it had been typed.
//
// `tail`, when given, is appended on its own line AFTER `script` rather than
// chained into it with `&&` — when `interactive` is also true, `script` ends
// by exec-ing into the user's real login shell (see below), and `tail` is
// meant to run INSIDE that shell, not the `bash -s` reader.
//
// interactive=true has `script` hand off to the user's own interactive login
// shell (`exec "$SHELL" -l -i`) instead of staying in `bash -s`. A plain
// `bash -s` never sources an rc file like ~/.zshrc, which is where ssh-agent
// is commonly registered — so git-over-SSH inside the agent would have no
// agent and fail. An interactive login shell sources that rc, matching what
// a manual `ssh` session gets.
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
  const handoff = interactive ? ' && exec "$SHELL" -l -i' : "";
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
  return { remoteCommand: "bash -s", stdin: `${script}${handoff}${failSafe}${tailLine}\n` };
}
