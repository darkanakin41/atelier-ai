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
): CommandSpec {
  const agent = AGENTS[agentId];
  if (remoteHost) {
    const agentCmd = agent.args[agent.args.length - 1];
    const safeFolder = folder.replace(/'/g, "'\\''");
    // bash -l sources login profile (~/.profile, ~/.bash_profile) so PATH
    // entries added by nvm/npm global installs are available.
    return {
      command: "ssh",
      args: ["-t", remoteHost, `bash -l -c "cd '${safeFolder}' && ${agentCmd}"`],
      cwd: undefined,
    };
  }
  return { command: agent.command, args: agent.args, cwd: folder };
}

export function buildTerminalCommand(folder: string, remoteHost?: string): CommandSpec {
  if (remoteHost) {
    const safeFolder = folder.replace(/'/g, "'\\''");
    return {
      command: "ssh",
      args: ["-t", remoteHost, `bash -l -c "cd '${safeFolder}' && exec \\$SHELL -l"`],
      cwd: undefined,
    };
  }
  return { command: "pwsh.exe", args: ["-NoLogo", "-NoProfile"], cwd: folder };
}
