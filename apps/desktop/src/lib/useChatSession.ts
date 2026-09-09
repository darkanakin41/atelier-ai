import { useCallback, useEffect, useRef, useState } from "react";
import chatTransport from "./ChatSessionManager";
import { buildChatCommand, type AgentId, type ClaudeSessionArg, type LaunchOptions } from "./agents";
import { parseChatEvent, extractModelIdentity } from "./chatEvents";
import { resolveChatPermissionMode } from "./permissionMode";
import { recordChatMessages, useChatMessages } from "@/store/chatMessages";

type Options = {
  agentId: AgentId;
  folder: string;
  claudeSessionId?: string;
  claudeSessionStarted?: boolean;
  /** Same launch options (model, plan mode) the terminal path already
   * resolves via resolveLaunchOptions — passed straight through to
   * buildChatCommand's --model/--permission-mode flags. */
  launch?: LaunchOptions;
  enabled?: boolean;
  /** Opt-in debug aid: opens a visible OS console tailing claude's own
   * `--debug-file` log for the turn — see ChatSessionManager.ts's
   * ChatStartParams.debugConsole and chat_debug_log.rs's
   * maybe_create_debug_log. Off by default. */
  debugConsole?: boolean;
  /** Fires once, the first time `send` actually launches with --session-id
   * (not --resume) — the caller's cue to persist claudeSessionStarted, the
   * same way Terminal's own onFirstSubmit does. Without this, a session
   * whose first-ever message was sent via chat mode (not terminal) can never
   * resume — every relaunch (a remount, a workspace switch, an app restart)
   * forgets it was already started and tries --session-id again against an
   * id claude already used, which fails instead of resuming. */
  onFirstSubmit?: () => void;
};

// Deliberately simpler than usePtySession.ts: no status-hook classification,
// no background-shell/dev-server tracking, no account-swap dance — none of
// those terminal-specific concerns (which exist to infer state from a
// screen) apply to a structured event stream.
//
// One `claude -p` invocation per TURN, not a persistent process kept open
// across the whole pane's lifetime — verified against a real run
// (2026-09-08): `-p` is a one-shot query mode; the process runs to
// completion (ending in a `result` event) and exits on its own, it does not
// stay resident waiting for more input. `send` below spawns a fresh
// `chat_start` per message, with `--resume` once this pane has launched at
// least once — the exact resume mechanics buildCommand's own Terminal path
// already uses.
//
// Sent as the user turn for "Approve & run" — every non-escalated send runs
// in plan mode (see buildChatCommand), so the reply just finished is a
// description, not an action. This literal text plus `escalate: true` is
// what actually lets it act.
const APPROVE_MESSAGE = "Yes, go ahead and make the changes you described.";

/** Records a client-synthesized "notice" (stopped, non-zero exit, rejected
 * start) — shared shape for the three call sites that need one, per this
 * repo's extract-immediately DRY rule. */
function recordNotice(sessionId: string, kind: string, text: string): void {
  const createdAt = Date.now();
  useChatMessages.getState().record(sessionId, {
    id: `${sessionId}:${createdAt}:${kind}`,
    role: "system",
    kind: "notice",
    text,
    raw: { type: `chat_${kind}`, message: text },
    createdAt,
  });
}

export function useChatSession(sessionId: string, options: Options) {
  const hasLaunchedRef = useRef(!!options.claudeSessionStarted);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [working, setWorking] = useState(false);
  // True once any turn has completed — every non-escalated turn runs in
  // plan mode, so its reply is a proposal until "Approve & run" (or another
  // ordinary message) moves the conversation on. Reset false the instant a
  // new send goes out (escalated or not) so the affordance doesn't linger
  // stale while the next turn is in flight.
  const [awaitingApproval, setAwaitingApproval] = useState(false);
  // The real model id the CLI announced it's answering with (from its own
  // "model" bookkeeping attachment) — null until known. This is the only way
  // to know the actual model when the pane has no explicit `--model`
  // override and the CLI is using its own default; see ChatStatusStrip,
  // which falls back to this when the pane has no configured model at all.
  const [activeModel, setActiveModel] = useState<string | null>(null);
  // The "model" attachment is a one-time-per-conversation bootstrap event —
  // verified live (2026-09-09): it does NOT re-arrive on every resumed turn,
  // only the conversation's first-ever one. For any turn after the first in
  // THIS mount, the live onEvent extraction below never fires again, so
  // activeModel would stay null forever on a resumed conversation (the
  // "Pane default" label never resolving) without also recovering it from
  // history. `raw` on a hidden "system"-kind record is the full original
  // event object (see chatEvents.ts's HIDDEN_BOOKKEEPING_TYPES branch), so a
  // past model-attachment event — whether backfilled from the transcript
  // file or already sitting in the local persisted store from an earlier
  // live turn/app session — is still extractable from it. Subscribed (not a
  // one-off getState() read) so this also resolves the moment backfill's
  // async write lands, not just at mount.
  const sessionMessages = useChatMessages((s) => s.messages[sessionId]);
  useEffect(() => {
    if (!sessionMessages) return;
    for (const r of sessionMessages) {
      const modelId = extractModelIdentity(r.raw);
      if (modelId) {
        setActiveModel(modelId);
        return;
      }
    }
  }, [sessionMessages]);
  // `working` as React state drives the UI; `send` needs the current value,
  // not the one captured by the closure it was created in — same reason
  // optionsRef/hasLaunchedRef exist.
  const workingRef = useRef(false);
  // Set by stop() (never by the silent mode-switch/unmount kill, which
  // already unsubscribes onEvent first). killIfWorking's Rust-side kill is
  // asynchronous (a detached thread — see chat.rs), and the OS pipe can still
  // have already-buffered stdout the reader thread goes on draining and
  // emitting for a moment after the kill call returns; for a short reply the
  // whole turn can even finish inside that window. Without this guard the
  // onEvent handler keeps recording those events regardless, so a "stopped"
  // turn can still produce what looks like a normal complete answer —
  // reported live 2026-09-09. Reset at the start of the next send().
  const stoppedRef = useRef(false);
  // Whether the in-flight turn's assistant events have included a tool_use
  // block — "Approve & run" only makes sense when there's actually a
  // proposed action to run; a purely conversational reply (nothing to
  // execute) must not show it. Reset at the start of each send().
  const turnHasToolUseRef = useRef(false);
  // The permission mode THIS turn is actually running under — resolved once
  // at send() time via resolveChatPermissionMode (accounts for last-flag-wins
  // against launch.extraArgs, including a sticky "Accept edits"/"Bypass
  // permissions" choice from ChatStatusStrip, which otherwise silently wins
  // over `escalate`'s own acceptEdits). Only a turn that actually ran in
  // "plan" ever had anything withheld to approve — a turn already running
  // acceptEdits/bypassPermissions/anything else already executed, so
  // "Approve & run"'s "nothing above has executed" banner is a real lie for
  // it. Verified live 2026-09-09: this banner kept reappearing after every
  // escalated turn, and after every turn once a sticky non-plan mode was
  // selected — awaitingApproval was previously gated only on exit code and
  // tool_use presence, with no idea what mode the turn ran under.
  const turnModeRef = useRef<string>("plan");
  const messagesLoaded = useChatMessages((s) => s.loaded);

  // The persisted claudeSessionStarted flag can flip true from the Terminal
  // tab while this hook is mounted; without resyncing, the next chat send
  // would retry --session-id against an id claude has already used. One-way
  // only — a session never becomes un-started.
  useEffect(() => {
    if (options.claudeSessionStarted) hasLaunchedRef.current = true;
  }, [options.claudeSessionStarted]);

  // Backfill from claude's own transcript file when this session already has
  // history this local store has never seen — its prior turns happened in
  // Terminal mode, or an earlier chat-mode run in a since-closed app
  // instance. Without this, switching to Chat on an already-started
  // conversation looks empty even though the underlying conversation
  // (resumable via --resume) is real. Guarded on hasLaunchedRef (a transcript
  // can only exist once something has actually launched) and on the store
  // already being empty, so toggling modes repeatedly doesn't re-fetch every
  // time. Kept separate from the listener effect below so waiting on
  // hydration doesn't tear down (and kill) a live turn.
  useEffect(() => {
    if (options.enabled === false) return;
    // Before the store hydrates, `messages` is an empty map: the
    // already-has-history check would be meaningless and these records would
    // race load(), whichever resolves last discarding the other's work.
    if (!messagesLoaded) return;
    if (!hasLaunchedRef.current || !options.claudeSessionId) return;
    if (useChatMessages.getState().messages[sessionId]?.length) return;

    let disposed = false;
    // The transcript file is named after Claude's OWN session id
    // (claudeSessionId) — a UUID Claude mints/is assigned, completely
    // distinct from `sessionId` (Atelier's own pane identity, the id this
    // hook is keyed by). Passing `sessionId` here would silently never
    // match any file — confirmed as a real bug during review (2026-09-09):
    // the backfill never fired because it was searching for the wrong id.
    chatTransport
      .readTranscript(options.claudeSessionId)
      .then((lines) => {
        if (disposed) return;
        // Re-check emptiness here, not just before the fetch started:
        // recordChatMessages prepends its batch at the head (newest), so if
        // a live turn's send() (and the user message it records immediately,
        // synchronously) landed while this fetch — which walks all of
        // ~/.claude/projects and can take hundreds of ms — was in flight,
        // writing the batch now would insert the entire historical
        // conversation AFTER the message just sent, since it's newer than
        // this batch's `now`-based stamps. Bailing here instead of merging
        // is the same "don't guess, don't corrupt order" choice as the
        // store's own dedupe — reported live 2026-09-09.
        if (useChatMessages.getState().messages[sessionId]?.length) return;
        // A transcript line carries no timestamp of its own; `now + i` keeps
        // the batch ordered and plausible rather than stamping it 1970.
        const now = Date.now();
        recordChatMessages(
          sessionId,
          lines.flatMap((line, i) => parseChatEvent(sessionId, line, now + i)),
        );
      })
      .catch((err) => {
        console.warn(`[chat ${sessionId}] backfill`, err);
      });

    return () => {
      disposed = true;
    };
    // options.claudeSessionStarted is a dep (not just read via hasLaunchedRef)
    // so this effect re-runs the instant it flips true from the Terminal tab
    // while chat is open — without it, this effect wouldn't re-fire and the
    // backfill would be missed for that session until a remount.
  }, [sessionId, options.enabled, options.claudeSessionId, options.claudeSessionStarted, messagesLoaded]);

  // Kills an in-flight turn, if any — a no-op otherwise. chat_kill on an id
  // with no registered session marks a STICKY pending-kill
  // (pending_registry.rs) — correct for pty.rs, where a kill only ever races
  // a start already in flight, but calling it unconditionally on every
  // mode-switch/unmount (the common "opened Chat, sent nothing, switched
  // back" case, and every already-completed turn) leaves that flag armed and
  // silently rejects the pane's NEXT chat_start. Verified live (2026-09-09):
  // the rejected start never spawns a reader thread, so no chat-exit ever
  // follows and the composer stays stuck on "Claude is working…".
  //
  // Killing a genuinely in-flight turn also never produces a chat-exit (the
  // reader thread's self-reap finds no map entry and suppresses the event by
  // design — see chat.rs), so `working` is reset here directly instead of
  // waiting on onExit, which would otherwise never fire.
  //
  // `reason`, when given, records a visible marker so the user (having just
  // clicked Stop) sees why the reply cut off — the automatic kill on a mode
  // switch/unmount stays silent (no `reason`), matching its original,
  // already-tested behavior: "nothing should keep running" isn't a failure
  // worth narrating.
  const killIfWorking = useCallback((reason?: string) => {
    if (!workingRef.current) return;
    chatTransport.kill(sessionId);
    workingRef.current = false;
    setWorking(false);
    setAwaitingApproval(false);
    if (reason) {
      // Only the explicit stop() path — the silent mode-switch/unmount kill
      // already unsubscribes onEvent (see the cleanup effect below) before
      // calling this, so it can't race already-buffered stdout the way
      // stop() can.
      stoppedRef.current = true;
      recordNotice(sessionId, "stopped", reason);
    }
  }, [sessionId]);

  useEffect(() => {
    if (options.enabled === false) return;
    let disposed = false;

    const unEvent = chatTransport.onEvent((id, event) => {
      // stoppedRef: see its own comment — a stop() can race already-buffered
      // stdout the killed process's pipe still has queued, so this drops
      // anything that arrives after the user explicitly stopped this turn.
      if (id !== sessionId || disposed || stoppedRef.current) return;
      // Dev-only: raw events carry file contents, tool inputs and env values,
      // so they stay out of production logs. In dev they're deliberately loud
      // so a schema this app's parser doesn't yet recognize is visible in
      // devtools instead of silently vanishing (see chatEvents.ts's own doc
      // comment — the exact `claude -p --output-format stream-json` shape is
      // being verified incrementally against real runs).
      if (import.meta.env.DEV) console.debug(`[chat ${sessionId}] event`, event);
      const modelId = extractModelIdentity(event);
      if (modelId) setActiveModel(modelId);
      const records = parseChatEvent(sessionId, event);
      if (records.some((r) => r.kind === "tool_use")) turnHasToolUseRef.current = true;
      // One stream-json event can carry several content blocks (text + a
      // tool_use, say) — batched through recordChatMessages so a multi-block
      // event is one persisted write, not one full-map rewrite per block.
      recordChatMessages(sessionId, records);
    });
    const unStderr = chatTransport.onStderr((id, line) => {
      if (id !== sessionId || disposed) return;
      // Dev-only for the same reason as the event log above — stderr can
      // carry paths, tool output and auth details.
      if (import.meta.env.DEV) console.warn(`[chat ${sessionId}]`, line);
    });
    const unExit = chatTransport.onExit((id, code) => {
      // stoppedRef: same race as onEvent's own guard above — an exit event
      // for the turn stop() already killed can still be in flight (e.g. it
      // had already self-reaped server-side right as stop() was clicked).
      // Without this, a late exit could re-open "Approve & run" for a turn
      // that was stopped, or record a spurious "claude exited with code
      // null" notice right next to "Stopped by user." — reported live
      // 2026-09-09.
      if (id !== sessionId || disposed || stoppedRef.current) return;
      workingRef.current = false;
      setWorking(false);
      // Only a clean exit, with an actual proposed tool action, from a turn
      // that ran in plan mode has anything for "Approve & run" to approve.
      // A purely conversational reply (e.g. "tell me a joke") never has
      // anything to approve; a turn that ran under a sticky "Accept edits"/
      // "Bypass permissions" mode (or an already-escalated "Approve & run"
      // itself) already executed, so the banner's "nothing above has
      // executed" claim would be a lie for it too — both reported live
      // 2026-09-09. A crash, an auth failure, or a turn killed by a mode
      // switch must not offer "Approve & run" for a plan that doesn't exist
      // either — surface the failure in the thread instead, since stderr is
      // dev-only.
      if (code === 0) {
        if (turnHasToolUseRef.current && turnModeRef.current === "plan") setAwaitingApproval(true);
      } else {
        recordNotice(sessionId, "exit", code === null ? "claude was terminated" : `claude exited with code ${code}`);
      }
    });

    return () => {
      disposed = true;
      unEvent();
      unStderr();
      unExit();
      // Only kill if a turn is actually in flight — see killIfWorking's own
      // comment for why an unconditional kill is wrong here.
      killIfWorking();
    };
  }, [sessionId, options.enabled, killIfWorking]);

  const send = (text: string, escalate = false) => {
    if (optionsRef.current.enabled === false) return;
    // One turn at a time — a second send would spawn a `claude -p` that
    // races the in-flight one over the same session id.
    if (workingRef.current) return;
    stoppedRef.current = false;
    turnHasToolUseRef.current = false;
    useChatMessages.getState().record(sessionId, {
      id: `${sessionId}:${Date.now()}:user`,
      role: "user",
      kind: "text",
      text,
      raw: { type: "user", message: { role: "user", content: [{ type: "text", text }] } },
      createdAt: Date.now(),
    });

    const { agentId, folder, claudeSessionId, launch } = optionsRef.current;
    const claudeSession: ClaudeSessionArg | undefined = claudeSessionId
      ? { id: claudeSessionId, resume: hasLaunchedRef.current }
      : undefined;
    if (!hasLaunchedRef.current) optionsRef.current.onFirstSubmit?.();
    hasLaunchedRef.current = true;

    turnModeRef.current = resolveChatPermissionMode(launch?.extraArgs, escalate);
    const { command, args, cwd } = buildChatCommand(agentId, folder, text, claudeSession, launch, escalate);
    setAwaitingApproval(false);
    workingRef.current = true;
    setWorking(true);
    chatTransport.start({ id: sessionId, command, args, cwd, debugConsole: optionsRef.current.debugConsole }).catch((err) => {
      workingRef.current = false;
      setWorking(false);
      recordNotice(sessionId, "start_failed", "Failed to start — the reply never began.");
      console.error(`[chat_start ${sessionId}]`, err);
    });
  };

  const approve = () => send(APPROVE_MESSAGE, true);

  // Chat mode's equivalent of Terminal's Ctrl+C — there's no TTY here for a
  // real signal, so this kills the subprocess directly the same way a mode
  // switch/unmount already does, just user-triggered and narrated.
  const stop = () => killIfWorking("Stopped by user.");

  return { send, approve, stop, working, awaitingApproval, activeModel };
}
