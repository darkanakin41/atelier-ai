export type AgentId = "claude";

export const AGENTS: Record<AgentId, { label: string; command: string; args: string[] }> = {
  claude: {
    label: "Claude Code",
    // pwsh hosts claude so PATH / .cmd resolution work as expected on Windows
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "claude"],
  },
};

export type SshHost = {
  alias: string;
  hostname?: string;
  user?: string;
  port?: number;
};

export type CommandSpec = {
  command: string;
  args: string[];
  cwd?: string;
};

// The Claude Code session id (a UUID) to launch or resume a pane's `claude`
// process with. `resume: false` = first-ever launch, assign the id;
// `resume: true` = pane was already launched before, resume that conversation.
export type ClaudeSessionArg = { id: string; resume: boolean };

export type LaunchOptions = {
  model?: string;
  planMode?: boolean;
  extraArgs?: string;
};

// Ordered claude flags from launch options. extraArgs is appended raw (one
// trailing token) so the user's own quoting survives. quoteModel single-quotes
// the free-text model value for the remote bash path (the local pwsh -Command
// string is re-parsed by pwsh, so it stays unquoted there).
// Note: extraArgs quoting semantics differ by platform — pwsh re-parses locally,
// bash parses remotely. This is intentional; users must quote for their target shell.
function buildLaunchArgs(launch?: LaunchOptions, quoteModel = false): string[] {
  if (!launch) return [];
  const out: string[] = [];
  const model = launch.model?.trim();
  if (model) out.push("--model", quoteModel ? `'${escapeSingleQuotes(model)}'` : model);
  if (launch.planMode) out.push("--permission-mode", "plan");
  if (launch.extraArgs?.trim()) out.push(launch.extraArgs.trim());
  return out;
}

// The Claude Code session UUID for this pane. `resume: false` means this is
// the session's first-ever launch (assign the id); `resume: true` means the
// pane was already launched once before (resume that conversation).
// quoteId mirrors buildLaunchArgs' quoteModel: escaped for the remote bash
// path, left unquoted locally since pwsh re-parses the -Command string.
function buildSessionArgs(claudeSession?: ClaudeSessionArg, quoteId = false): string[] {
  if (!claudeSession) return [];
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
): CommandSpec {
  const agent = AGENTS[agentId];
  const agentCmd = agent.args[agent.args.length - 1];
  const prompt = initialPrompt?.trim();

  if (remoteHost) {
    // statusPath is a colon-sanitized $HOME-relative path with no shell
    // metacharacters; left unquoted so $HOME expands on the remote host.
    const prefix = statusPath
      ? `export ATELIER_STATUS_FILE=${statusPath}; mkdir -p "$(dirname "$ATELIER_STATUS_FILE")"; `
      : "";
    // The remote model value is single-quoted (free text reaches a bash shell);
    // local stays unquoted above since pwsh re-parses the -Command string.
    const remoteArgs = [...buildSessionArgs(claudeSession, true), ...buildLaunchArgs(launch, true)];
    // The prompt is a positional arg; single-quote it for the remote bash shell.
    const promptSuffix = prompt ? ` '${escapeSingleQuotes(flatten(prompt))}'` : "";
    const remoteLine = `${agentCmd}${remoteArgs.length ? ` ${remoteArgs.join(" ")}` : ""}${promptSuffix}`;
    return {
      command: "ssh",
      // `--` terminates ssh option parsing so a host starting with `-` can't be
      // read as an option (e.g. -oProxyCommand). The inner script is base64-encoded
      // so folder metacharacters never reach a shell-parsed context.
      args: ["-t", "-o", "ConnectTimeout=30", "--", remoteHost, remoteBashScript(`${prefix}cd '${escapeSingleQuotes(folder)}' && ${remoteLine}`, true)],
      cwd: undefined,
    };
  }
  const launchArgs = [...buildSessionArgs(claudeSession), ...buildLaunchArgs(launch)];
  // pwsh re-parses the -Command string, so the positional prompt is double-quoted
  // for pwsh (backtick-escaped) rather than passed as a separate argv token.
  const promptSuffix = prompt ? ` "${quotePwsh(flatten(prompt))}"` : "";
  const claudeLine = `${agentCmd}${launchArgs.length ? ` ${launchArgs.join(" ")}` : ""}${promptSuffix}`;
  const args = launchArgs.length || prompt ? [...agent.args.slice(0, -1), claudeLine] : agent.args;
  return { command: agent.command, args, cwd: folder };
}

const flatten = (value: string): string => value.replace(/\r?\n/g, " ");

// Escapes a value for use inside a pwsh double-quoted string (backtick is the
// escape char). Backtick first so the escapes we add aren't re-escaped.
function quotePwsh(value: string): string {
  return value.replace(/`/g, "``").replace(/"/g, '`"').replace(/\$/g, "`$");
}

export function buildTerminalCommand(folder: string, remoteHost?: string): CommandSpec {
  if (remoteHost) {
    return {
      command: "ssh",
      args: ["-t", "-o", "ConnectTimeout=30", "--", remoteHost, remoteBashScript(`cd '${escapeSingleQuotes(folder)}' && exec $SHELL -l`)],
      cwd: undefined,
    };
  }
  return { command: "pwsh.exe", args: ["-NoLogo", "-NoProfile"], cwd: folder };
}

function escapeSingleQuotes(value: string): string {
  return value.replace(/'/g, "'\\''");
}

// bash -l sources the login profile (~/.profile, ~/.bash_profile) so PATH
// entries added by nvm/npm global installs are available. The script is
// base64-encoded so no folder metacharacter reaches the outer shell-parsed
// double-quoted string.
//
// interactive=true runs the script through the user's own interactive login
// shell (`$SHELL -l -i`) instead of bash. A non-interactive `bash -l -c` never
// sources an rc file like ~/.zshrc, which is where ssh-agent is commonly
// registered — so git-over-SSH inside the agent would have no agent and fail.
// An interactive login shell sources that rc, matching what a manual `ssh`
// session gets. exec replaces the remote login shell so the agent owns the TTY.
function remoteBashScript(script: string, interactive = false): string {
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(script)));
  const decode = `"$(echo ${encoded} | base64 -d)"`;
  return interactive ? `exec "$SHELL" -l -i -c ${decode}` : `bash -l -c ${decode}`;
}
