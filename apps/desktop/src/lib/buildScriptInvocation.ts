import { buildSshWrapArgs, remoteBashScript, remoteEnvExports, remotePathArg } from "@/lib/agents";
import type { PaneCommandSpec } from "@/lib/workspaceTypes";
import type { RunConfig } from "@/lib/npmScripts";

// Shared by WorkspacePanel's script/log runner and the command palette's
// script actions — builds the pane invocation for running `invocation` (an
// npm script, a make target, ...) either over ssh on `remoteHost` or via the
// OS-native shell described by `runConfig`. Returns null when a local
// invocation is requested before `runConfig` has loaded — callers should no-op.
export function buildScriptInvocation(
  name: string,
  invocation: string,
  opts: { remoteHost?: string; folder: string; runConfig: RunConfig | null; env?: Record<string, string> },
): PaneCommandSpec | null {
  const { remoteHost, folder, runConfig, env } = opts;
  if (remoteHost) {
    // Delivered over the ssh child's stdin (see remoteBashScript), not argv —
    // same hardening agents.ts's buildCommand/buildTerminalCommand apply, so
    // neither env exports nor `invocation` itself ever reach `ps auxww` on
    // the remote host.
    const { remoteCommand, stdin } = remoteBashScript(
      `${remoteEnvExports(env)}cd ${remotePathArg(folder)}`,
      true,
      invocation,
    );
    return {
      name,
      command: "ssh",
      args: buildSshWrapArgs(remoteHost, remoteCommand, { interactive: true }),
      cwd: undefined,
      stdin,
      // Carried on the Session (see store/workspaces.ts) so resolveSessionCommand
      // can rebuild this invocation fresh from current env at every spawn,
      // instead of replaying today's (baked-in) command/args/stdin verbatim
      // forever — see issue #422 part 2.
      invocation,
      folder,
    };
  }
  if (!runConfig) return null;
  return {
    name,
    command: runConfig.run_command,
    args: [...runConfig.run_args_prefix, invocation],
    cwd: folder,
  };
}
