// A Claude account Atelier can launch a pane with: a Claude Code config
// directory, handed to the pane as CLAUDE_CONFIG_DIR. Each directory holds its
// own login, settings and transcripts, so panes on different accounts run side
// by side on one machine without touching each other's files.
export type ClaudeProfile = { id: string; label: string; configDir: string };

export const NO_PROFILES: ClaudeProfile[] = [];

export function hostKeyFor(remoteHost?: string): string {
  return remoteHost ?? "local";
}

// An unknown id (the account was removed, or the id predates profiles) and ""
// (explicit "host default") both mean Claude's own default `~/.claude`.
export function findProfile(profiles: ClaudeProfile[], accountId: string | undefined): ClaudeProfile | undefined {
  return accountId ? profiles.find((p) => p.id === accountId) : undefined;
}

export function withClaudeConfigDir(
  env: Record<string, string> | undefined,
  configDir: string | undefined,
): Record<string, string> | undefined {
  return configDir ? { ...env, CLAUDE_CONFIG_DIR: configDir } : env;
}

// The dir reaches a remote shell single-quoted (see remoteEnvExports) and a
// local process env verbatim, so nothing would expand a `~` or resolve a
// relative path — only an absolute path points where the user means.
export function configDirError(configDir: string, remote: boolean): string | null {
  const dir = configDir.trim();
  if (!dir) return "Enter the account's config folder";
  const absolute = remote ? dir.startsWith("/") : /^([a-zA-Z]:[\\/]|\\\\)/.test(dir);
  if (!absolute) return remote ? "Use an absolute path, e.g. /home/you/.claude-work" : "Use an absolute path, e.g. C:\\Users\\you\\.claude-work";
  return null;
}
