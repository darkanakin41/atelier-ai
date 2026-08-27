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
    return {
      name,
      command: "ssh",
      // Base64-encoded via remoteBashScript so metacharacters in `folder` or
      // `invocation` (e.g. from an imported workspace file, or a package.json
      // script name) never reach a shell-parsed context — same hardening
      // agents.ts's buildCommand/buildTerminalCommand already apply.
      args: buildSshWrapArgs(
        remoteHost,
        remoteBashScript(`${remoteEnvExports(env)}cd ${remotePathArg(folder)} && ${invocation}`, true),
        { interactive: true },
      ),
      cwd: undefined,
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
