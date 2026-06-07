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
): CommandSpec {
  const agent = AGENTS[agentId];
  if (remoteHost) {
    const agentCmd = agent.args[agent.args.length - 1];
    // statusPath is a colon-sanitized $HOME-relative path with no shell
    // metacharacters; left unquoted so $HOME expands on the remote host.
    const prefix = statusPath
      ? `export ATELIER_STATUS_FILE=${statusPath}; mkdir -p "$(dirname "$ATELIER_STATUS_FILE")"; `
      : "";
    return {
      command: "ssh",
      // `--` terminates ssh option parsing so a host starting with `-` can't be
      // read as an option (e.g. -oProxyCommand). The inner script is base64-encoded
      // so folder metacharacters never reach a shell-parsed context.
      args: ["-t", "--", remoteHost, remoteBashScript(`${prefix}cd '${escapeSingleQuotes(folder)}' && ${agentCmd}`)],
      cwd: undefined,
    };
  }
  return { command: agent.command, args: agent.args, cwd: folder };
}

export function buildTerminalCommand(folder: string, remoteHost?: string): CommandSpec {
  if (remoteHost) {
    return {
      command: "ssh",
      args: ["-t", "--", remoteHost, remoteBashScript(`cd '${escapeSingleQuotes(folder)}' && exec $SHELL -l`)],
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
function remoteBashScript(script: string): string {
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(script)));
  return `bash -l -c "$(echo ${encoded} | base64 -d)"`;
}
