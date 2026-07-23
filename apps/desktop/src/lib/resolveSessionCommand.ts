import { buildCommand, buildTerminalCommand, type AgentId, type CommandSpec } from "@/lib/agents";
import { resolveClaudeSessionArg } from "@/lib/claudeSession";
import { isMultiRoot } from "@/lib/multiRootContext";
import type { Session } from "@/lib/workspaceTypes";

type WorkspaceCommandContext = {
  agentId: AgentId;
  folder: string;
  remoteHost?: string;
  // Secondary root folders (see store/workspaces.ts Workspace.folders) and
  // the pre-synthesized combined CLAUDE.md context for them (see
  // lib/multiRootContext.ts) — only used when folders.length > 1.
  folders?: string[];
  combinedContext?: string;
};

// Maps a pane's session kind to the command/args/cwd its PTY should launch with.
// watch/preview/file panes never spawn a process (empty command); script and
// log panes run their stored invocation; agent panes go through buildCommand
// (session resume, launch options, status file); terminal panes get the plain
// shell.
export function resolveSessionCommand(
  ws: WorkspaceCommandContext,
  session: Session,
  remoteStatus: string | undefined,
  backend?: { sessionId?: string; url?: string },
): CommandSpec {
  switch (session.kind) {
    case "terminal":
      return buildTerminalCommand(ws.folder, ws.remoteHost);
    case "watch":
    case "preview":
    case "file":
      return { command: "", args: [], cwd: undefined };
    case "script":
      return {
        command: session.scriptCommand ?? "",
        args: session.scriptArgs ?? [],
        cwd: session.scriptCwd,
      };
    case "log":
      return {
        command: session.logCommand ?? "",
        args: session.logArgs ?? [],
        cwd: session.logCwd,
      };
    case "agent":
      return buildCommand(
        ws.agentId,
        ws.folder,
        ws.remoteHost,
        remoteStatus,
        session.launchOptions,
        session.initialPrompt,
        resolveClaudeSessionArg(session),
        isMultiRoot(ws.folders) ? ws.combinedContext : undefined,
        backend,
      );
  }
}
