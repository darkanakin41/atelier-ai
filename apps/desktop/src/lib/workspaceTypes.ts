import type { BackgroundSource, SessionStatus } from "@/lib/sessionStatus";
import type { LaunchOptions } from "@/lib/agents";

export type Session = {
  sessionId: string;
  kind: "agent" | "terminal" | "script" | "file" | "log";
  status: SessionStatus;
  // Background activity detected for this session (subagents, background
  // shells, workflows, monitors, artifact watches), independent of `status`.
  // Runtime-only — not persisted to the restore blueprint (a restart has no
  // live processes/subscriptions to report yet).
  backgroundActivity?: BackgroundSource[];
  // Independent axis from both `status` and `backgroundActivity` — a session
  // parked on an active ScheduleWakeup (Claude's own dynamic-loop tool) is
  // deliberately armed to resume later, not "working" or "at rest" in the
  // normal sense, and can co-occur with any primary status. Sourced from
  // Atelier's own hook-driven status file (same mechanism as
  // backgroundActivity), not inferred from screen text. Runtime-only — not
  // persisted to the restore blueprint, for the same reason
  // backgroundActivity isn't: a restart has no live schedule to report yet.
  scheduled?: boolean;
  flagged?: boolean; // persisted to the restore blueprint; cleared as undefined (not false) to keep blueprints clean
  muted?: boolean; // persisted to the restore blueprint; cleared as undefined (not false) to keep blueprints clean
  // Whether this pane's Chat tab (not Terminal) was last shown — only
  // meaningful for a chat-capable agent pane. Persisted to the restore
  // blueprint; cleared as undefined (not false) to keep blueprints clean.
  // Named distinctly from useChatSession's own per-turn "permission mode"
  // override (a different, unrelated "chat mode" concept) to avoid confusion.
  chatTabActive?: boolean;
  handoffNote?: string; // persisted to the restore blueprint; cleared as undefined (not "") to keep blueprints clean
  unread?: boolean;
  name?: string;
  epoch?: number;
  launchOptions?: LaunchOptions;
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
  // The managed Claude account (see store/claudeAccounts.ts) active when this
  // session was launched (agent-kind only) — stamped once the launch's account
  // swap succeeds. Persisted so per-account usage attribution survives a
  // restart; used to map this session's transcript file to an account.
  accountId?: string;
  // Local-only key for this pane's persisted scrollback file (see
  // lib/usePtySession.ts). Persisted to the restore blueprint so a restarted
  // app can find the same file; regenerated on reset so a reset pane starts
  // from an empty scrollback rather than replaying the killed process's output.
  scrollbackId?: string;
};

// The shape of a script/log invocation, shared by store/workspaces.ts's
// runScript/addLogSession actions and WorkspacePanel.tsx's runInvocation.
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
