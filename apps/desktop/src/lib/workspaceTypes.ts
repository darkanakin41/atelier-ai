import type { BackgroundSource, SessionStatus } from "@/lib/sessionStatus";
import type { AgentId, LaunchOptions } from "@/lib/agents";

// The live blocked prompt Claude Code is waiting on, parsed from the terminal
// screen so the pane can surface it inline without re-reading the buffer.
export type SessionAttention = {
  // Names this one prompt. An answer carries it, and is refused when the pane
  // shows another prompt by then (see lib/promptTracker.ts).
  id: string;
  tool?: string;
  // Every row between the prompt's heading and its question, as drawn. Claude
  // prints its own description under the command, and nothing separates the two.
  command?: string;
  options: string[];
  summary: string;
  detail?: string;
  // False when any part of the prompt was not read for certain. Such a prompt
  // can only be answered in its own terminal.
  complete: boolean;
  capturedAt: number;
  // The pane is no longer mounted, so nobody knows if the prompt is still there.
  stale?: boolean;
};

export type Session = {
  sessionId: string;
  kind: "agent" | "terminal" | "script" | "file" | "log";
  status: SessionStatus;
  // Background activity detected for this session (subagents, background
  // shells, workflows, monitors, artifact watches), independent of `status`.
  // Runtime-only — not persisted to the restore blueprint (a restart has no
  // live processes/subscriptions to report yet).
  backgroundActivity?: BackgroundSource[];
  // The blocked prompt currently on screen — runtime-only, not persisted: a
  // restart has no live prompt to surface until a fresh screen read.
  attention?: SessionAttention;
  // Independent axis from both `status` and `backgroundActivity` — a session
  // parked on an active ScheduleWakeup (Claude's own dynamic-loop tool) is
  // deliberately armed to resume later, not "working" or "at rest" in the
  // normal sense, and can co-occur with any primary status. Sourced from
  // Atelier's own hook-driven status file (same mechanism as
  // backgroundActivity), not inferred from screen text. Runtime-only — not
  // persisted to the restore blueprint, for the same reason
  // backgroundActivity isn't: a restart has no live schedule to report yet.
  scheduled?: boolean;
  // A "done" that waits while a background shell runs: status stays
  // "working" until the shell exits. Runtime-only, like backgroundActivity.
  doneHeldByShell?: boolean;
  // The PTY's exit code once status is "exited". Runtime-only, cleared when
  // the session leaves "exited" (e.g. a reset).
  exitCode?: number;
  flagged?: boolean; // persisted to the restore blueprint; cleared as undefined (not false) to keep blueprints clean
  muted?: boolean; // persisted to the restore blueprint; cleared as undefined (not false) to keep blueprints clean
  handoffNote?: string; // persisted to the restore blueprint; cleared as undefined (not "") to keep blueprints clean
  // When this agent last finished a turn that nobody reviewed or dismissed yet.
  // Persisted to the restore blueprint; cleared as undefined.
  finishedAt?: number;
  // A turn was submitted to this process. Until then a "done" only says that the
  // agent started and waits, so it is not finished work. Runtime-only.
  turnStarted?: boolean;
  unread?: boolean;
  name?: string;
  epoch?: number;
  launchOptions?: LaunchOptions;
  // The agent this pane runs (agent-kind only), persisted to the restore
  // blueprint. The workspace's agentId is only the default for new panes.
  agentId?: AgentId;
  // Injected on first launch only; intentionally NOT persisted to the restore blueprint.
  initialPrompt?: string;
  // The tool invocation for a script-kind pane (an npm script, a make target,
  // or an ssh-wrapped remote invocation); only set when kind === "script".
  scriptCommand?: string;
  scriptArgs?: string[];
  scriptCwd?: string;
  // For a remote script pane, the raw invocation text and target folder (see
  // lib/buildScriptInvocation.ts) — lets resolveSessionCommand rebuild
  // scriptCommand/scriptArgs fresh from current env at every spawn instead of
  // replaying the env baked into scriptArgs at creation time (issue #422).
  // Undefined for a local script pane, which has no such staleness problem.
  scriptInvocation?: string;
  scriptFolder?: string;
  // The tool invocation for a log-kind pane (tailing a build/test log or a
  // watch command); only set when kind === "log". Read-only in the terminal —
  // no input is ever forwarded to it. Unlike script panes, the invocation is
  // persisted to the restore blueprint (see lib/sessionRestore.ts) so a log
  // pane relaunches across an app restart instead of being pruned.
  logCommand?: string;
  logArgs?: string[];
  logCwd?: string;
  // Same purpose as scriptInvocation/scriptFolder above, for a remote log pane.
  logInvocation?: string;
  logFolder?: string;
  // Absolute path to the file being viewed; only set when kind === "file".
  filePath?: string;
  // The Claude Code session UUID for this pane (agent-kind only); persisted to
  // the restore blueprint so app restart can --resume instead of starting fresh.
  claudeSessionId?: string;
  // Whether `claude` has actually been launched with claudeSessionId at least
  // once. Undefined/false means the next launch should use --session-id;
  // true means it should use --resume.
  claudeSessionStarted?: boolean;
  // Whether this pane's agent process has ever been launched before, for
  // agents that resolve their resumable session id by discovery rather than
  // Atelier pre-assigning one (see agents.ts's discoverSessionFlag). Generic
  // and agent-agnostic, unlike claudeSessionId/claudeSessionStarted.
  agentSessionStarted?: boolean;
  // The shell's live working directory (OSC 7), tracked as the shell reports
  // `cd`s. Runtime-only — NOT persisted to the restore blueprint (a restart
  // relaunches into the workspace's static `folder` and re-derives this).
  liveCwd?: string;
  // Whether the shell wrapper's OSC 777 ready marker has fired for this pane's
  // current PTY. Runtime-only, resets on relaunch.
  shellReady?: boolean;
  // Local-only key for this pane's persisted scrollback file (see
  // lib/usePtySession.ts). Persisted to the restore blueprint so a restarted
  // app can find the same file; regenerated on reset so a reset pane starts
  // from an empty scrollback rather than replaying the killed process's output.
  scrollbackId?: string;
};

// The shape of a script invocation, shared by store/workspaces.ts's
// runScript action and the command palette's scripts mode.
export type PaneCommandSpec = {
  name: string;
  command: string;
  args: string[];
  cwd: string | undefined;
  // Written to the spawned process's stdin right after start — see
  // agents.ts's CommandSpec.stdin. Only set for a remote invocation.
  stdin?: string;
  // The raw invocation text (an npm script's run line, a make target, a typed
  // log command) and the folder it targets — only set for a remote
  // invocation, so resolveSessionCommand can rebuild this spec fresh from
  // current env at every spawn instead of replaying a baked-in one. See
  // Session.scriptInvocation/logInvocation.
  invocation?: string;
  folder?: string;
};

export type SplitDirection = "horizontal" | "vertical";

export type DropZone = "top" | "bottom" | "left" | "right" | "center";

export type LeafNode = {
  id: string;
  type: "leaf";
  session: Session;
};

export type SplitNode = {
  id: string;
  type: "split";
  direction: SplitDirection;
  // children.length >= 2; sizes is parallel to children and sums to 1.
  children: PaneNode[];
  sizes: number[];
};

export type PaneNode = LeafNode | SplitNode;

export type WorkspaceLayout = {
  root: PaneNode | null;
  activeSessionId: string;
};

// Stable key addressing a session's live PTY, shared by the frontend (as the
// React key + Rust session id) and the Rust-side PtyMap. Bumping `epoch` (a
// reset) changes this id, so a reset always addresses a fresh PTY rather than
// the old (killed) one.
export function ptyIdFor(session: Pick<Session, "sessionId" | "epoch">): string {
  return `${session.sessionId}:${session.epoch ?? 0}`;
}
