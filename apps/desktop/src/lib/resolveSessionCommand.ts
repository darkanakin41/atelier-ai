import { buildCommand, buildTerminalCommand, type AgentId, type CommandSpec } from "@/lib/agents";
import { buildScriptInvocation } from "@/lib/buildScriptInvocation";
import { resolveClaudeSessionArg } from "@/lib/claudeSession";
import { sessionAgentId } from "@/lib/sessionAgent";
import { isMultiRoot } from "@/lib/multiRootContext";
import { remoteRootPidFilePath } from "@/lib/statusFile";
import { ptyIdFor, type Session } from "@/lib/workspaceTypes";

type WorkspaceCommandContext = {
  // The default agent, for an agent pane saved without its own.
  agentId: AgentId;
  folder: string;
  remoteHost?: string;
  // Secondary root folders (see store/workspaces.ts Workspace.folders) and
  // the pre-synthesized combined CLAUDE.md context for them (see
  // lib/multiRootContext.ts) — only used when folders.length > 1.
  folders?: string[];
  combinedContext?: string;
  // Project-inherited-then-workspace-overridden env (see resolveInheritedEnv)
  // — forwarded into the remote script for "agent"/"terminal" sessions, since
  // ssh does not carry the local client's environment to the remote shell.
  env?: Record<string, string>;
};

// Remote background-shell detection (#447) needs a root-pid marker written
// into the launch script (see buildCommand/buildTerminalCommand's
// rootPidPath param) — only "agent" and "terminal" panes go through a launch
// script that can write one; "script"/"log" run through the one-shot
// buildScriptInvocation path below, which never does. Exported so
// WorkspacePaneLayer.tsx (which starts the watch itself, via a `rootPidPath`
// prop) gates on the exact same predicate — the writer and the watch-starter
// must agree, or one polls a marker that's never written, or the other
// writes a marker nothing ever reads.
export function supportsRemoteBackgroundShellDetection(kind: Session["kind"]): boolean {
  return kind === "agent" || kind === "terminal";
}

// Maps a pane's session kind to the command/args/cwd its PTY should launch with.
// file panes never spawn a process (empty command); script and log panes run
// their stored invocation; agent panes go through buildCommand (session
// resume, launch options, status file); terminal panes get the plain shell.
export function resolveSessionCommand(
  ws: WorkspaceCommandContext,
  session: Session,
  remoteStatus: string | undefined,
): CommandSpec {
  const rootPidPath =
    ws.remoteHost && supportsRemoteBackgroundShellDetection(session.kind)
      ? remoteRootPidFilePath(ptyIdFor(session))
      : undefined;
  switch (session.kind) {
    case "terminal":
      return buildTerminalCommand(ws.folder, ws.remoteHost, ws.env, rootPidPath);
    case "file":
      return { command: "", args: [], cwd: undefined };
    case "script": {
      // A remote invocation is rebuilt fresh from current env on every spawn
      // (rather than replaying scriptArgs, which baked in whatever env was
      // current when the pane was created) — see issue #422 part 2. A local
      // invocation has no such staleness problem (no env is baked into it),
      // and a pane from before this fix has no scriptInvocation to rebuild
      // from, so both fall back to replaying the stored spec verbatim.
      const rebuilt =
        ws.remoteHost && session.scriptInvocation
          ? buildScriptInvocation(session.name ?? "", session.scriptInvocation, {
              remoteHost: ws.remoteHost,
              folder: session.scriptFolder ?? ws.folder,
              runConfig: null,
              env: ws.env,
            })
          : null;
      return rebuilt ?? {
        command: session.scriptCommand ?? "",
        args: session.scriptArgs ?? [],
        cwd: session.scriptCwd,
      };
    }
    case "log": {
      const rebuilt =
        ws.remoteHost && session.logInvocation
          ? buildScriptInvocation(session.name ?? "", session.logInvocation, {
              remoteHost: ws.remoteHost,
              folder: session.logFolder ?? ws.folder,
              runConfig: null,
              env: ws.env,
            })
          : null;
      return rebuilt ?? {
        command: session.logCommand ?? "",
        args: session.logArgs ?? [],
        cwd: session.logCwd,
      };
    }
    case "agent":
      return buildCommand(
        sessionAgentId(session, ws.agentId),
        ws.folder,
        ws.remoteHost,
        remoteStatus,
        session.launchOptions,
        session.initialPrompt,
        resolveClaudeSessionArg(session),
        isMultiRoot(ws.folders) ? ws.combinedContext : undefined,
        ws.env,
        rootPidPath,
      );
  }
}
