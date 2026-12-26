import { useEffect } from "react";
import type { RefObject } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { AGENTS, type AgentId } from "./agents";
import tauriTransport, { type OutputHandler } from "./SessionManager";
import { isParseError, parseError } from "./error";
import { base64ToBytes as fromBase64 } from "./dataUrlBase64";
import { classifyScreen, type ScreenStatus } from "./classifyScreen";
import { extractAttention } from "./extractAttention";
import { statusTransport } from "./statusTransport";
import { subscribePaneStatusEvents, clearPendingState } from "./statusEventCorrelation";
import { scheduleDone, cancelPendingDone, flushPendingDone } from "./statusDoneDebounce";
import { shouldStartStatusWatcher, shouldStopStatusWatcher } from "./statusWatcherLifecycle";
import { sessionTitleTransport } from "./sessionTitleTransport";
import type { SessionEvent } from "./sessionStatus";
import { createDevServerTracker } from "./devServerDetector";
import { startTracking, stopTracking } from "./backgroundShellDetector";
import {
  startTracking as startRemoteTracking,
  stopTracking as stopRemoteTracking,
} from "./remoteBackgroundShellDetector";
import { isHoverMouseReport } from "./mouseReports";
import { createPromptTracker } from "./promptTracker";
import { registerPromptAnswer, registerPromptGuard, type AnswerOutcome, type GuardedWrite, type GuardedWriteOutcome } from "./terminalBufferRegistry";
import { useWorkspaces } from "@/store/workspaces";
import { findSessionByPtyId } from "./paneTree";

// Reclassify shortly after output settles. The screen itself reports whether
// the agent is still working (interrupt chrome / spinner / "still running"), so
// a brief, responsive debounce is safe — unlike chunk scraping, a pause no
// longer implies "done" while working chrome is on screen.
const CLASSIFY_DEBOUNCE_MS = 250;

// Discovered Pi session ids are filenames read off disk (see pi_session.rs),
// then spliced as raw text into a pwsh -Command string — shape-validate first
// so a maliciously-named session file can't inject shell content. Pi's own
// ids are UUIDs; this pattern is deliberately loose (any hex/hyphen string)
// rather than a strict UUID regex, so a future Pi id format change doesn't
// silently break resume.
const PI_SESSION_ID_PATTERN = /^[0-9a-f-]{8,64}$/i;

// Per-app-session dedup of confirmed status-hook installs, keyed on
// `${agentId}:${host}:${configDir}`. Once a launch has confirmed hooks are on disk for a
// given (agent, host, config dir), subsequent launches skip the install round-trip —
// which for remote hosts costs 1-2 serial SSH hops before the terminal shows.
// In-memory only: re-confirming once per app restart is cheap and avoids the
// invalidation complexity of a persisted cache.
const confirmedIntegrations = new Set<string>();

// Test-only: reset the module-level dedup cache between tests so a Set entry
// from one test can't suppress the invoke in the next.
export function __resetStatusIntegrationCache() {
  confirmedIntegrations.clear();
}

type Options = {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  /** Written to the spawned process's stdin right after pty_start resolves —
   * how a remote ssh session receives its script instead of via argv (issue
   * #422). Never set for a local command. */
  stdin?: string;
  workspaceId?: string;
  /** The pane's stable Session.sessionId (distinct from the ptyId this hook is
   * keyed by) — needed to address the store's per-session backgroundActivity,
   * which survives an epoch bump that changes the ptyId. */
  sessionId?: string;
  /** Local scrollback persistence key — replayed on mount, appended to as output arrives. */
  scrollbackId?: string;
  /** True while recorded output is parsed, so its side effects can be ignored. */
  replayingRef?: RefObject<boolean>;
  agentId: AgentId;
  onExit?: (code: number | undefined) => void;
  onEvent?: (event: SessionEvent) => void;
  onFirstOutput?: () => void;
  remoteHost?: string;
  statusPath?: string;
  /** $HOME-relative marker path the remote launch script writes its own pid
   * into — root of the ppid chain remote background-shell detection walks
   * (see lib/statusFile.ts's remoteRootPidFilePath, lib/agents.ts). Only
   * meaningful when remoteHost is set. */
  rootPidPath?: string;
  /** The pane's CLAUDE_CONFIG_DIR (see lib/claudeProfiles.ts) — where Claude
   * keeps the settings.json the status hooks go into and the transcripts the
   * title watcher reads. Undefined = Claude's default ~/.claude. */
  claudeConfigDir?: string;
  enabled?: boolean;
  /** True only for `kind === "agent"` sessions; gates status-integration install/watch. */
  agentSession: boolean;
  /** Whether this pane's agent process has been launched at least once before —
   * gates whether discover-mode session resume (Pi) attempts a lookup at all. */
  agentSessionStarted?: boolean;
  onTitle?: (title: string) => void;
  /** Live cwd (OSC 7), re-fired every time the shell reports a new one. */
  onCwdChange?: (cwd: string) => void;
  /** Fires once, when the shell wrapper's OSC 777 ready marker is seen. */
  onShellReady?: () => void;
};

type Screen = { text: string; wrapped: boolean[] };

function readScreen(term: XTerm): Screen {
  const buf = term.buffer.active;
  const start = buf.baseY;
  const lines: string[] = [];
  const wrapped: boolean[] = [];
  for (let i = start; i < start + term.rows; i++) {
    const line = buf.getLine(i);
    lines.push(line?.translateToString(true) ?? "");
    wrapped.push(line?.isWrapped ?? false);
  }
  return { text: lines.join("\n"), wrapped };
}

export function usePtySession(
  sessionId: string,
  termRef: RefObject<XTerm | null>,
  options: Options,
) {
  useEffect(() => {
    // Address the Rust PTY session by the stable `ptyId` (passed as `sessionId`) —
    // it must stay constant across a background-unmount/remount pair so the
    // remount can attach to the still-running session instead of spawning a
    // duplicate. Under StrictMode the effect runs mount → cleanup → mount with
    // this same id; the microtask yield below (before anything is spawned)
    // ensures the phantom (first) mount's cleanup runs before either an attach
    // or a pty_start goes out, so it can never race the live mount's session.
    const ptySessionId = sessionId;
    // A separate debounce key from the hook path's (which is keyed by bare
    // ptySessionId, see statusEventCorrelation.ts): the screen-classify
    // "done" and the hook-driven "done" are corroborating but independent
    // signals, and sharing one timer would let a hook event arriving mid-
    // window cancel a classify-scheduled done (or vice versa) out from
    // under `lastEmitted`, wedging the pane on a status it can no longer
    // retry. Each transport debounces against itself only.
    const classifyDoneKey = `${ptySessionId}:classify`;
    let disposed = false;
    let deterministic = false;
    let unlistenExit: (() => void) | undefined;
    let unlistenCwd: (() => void) | undefined;
    let unlistenReady: (() => void) | undefined;
    let writeDisposable: { dispose: () => void } | undefined;
    let resizeDisposable: { dispose: () => void } | undefined;
    let classifyTimer: ReturnType<typeof setTimeout> | undefined;
    let localStatusFile: string | undefined;
    let unStatus: (() => void) | undefined;
    let unTitle: (() => void) | undefined;
    let unregisterAnswer: (() => void) | undefined;
    let unregisterGuard: (() => void) | undefined;

    (async () => {
      // Yield one microtask so React StrictMode's synchronous effect cleanup
      // (mount → cleanup → mount) runs before we open any process. Without this,
      // the cleanup fires while pty_start is already in flight — the first SSH
      // connection is dropped the moment it produces output, leaving the terminal
      // blank. After the yield, disposed=true means this is the phantom mount; only
      // the live (second) mount sees disposed=false and proceeds to spawn.
      await Promise.resolve();
      if (disposed) return;
      if (options.enabled === false) return;

      const term = termRef.current;
      if (!term) return;

      // Attach before reading anything: the mark pty_attach reports is the
      // absolute scrollback offset published at the instant it swapped the
      // channel, so the replay can cover exactly the prefix up to it and
      // everything the channel delivers afterwards is live. Reading the snapshot
      // first and attaching second left every chunk emitted in between persisted
      // but never delivered — a hole in the byte stream, a torn TUI frame.
      // Chunks that arrive while the replay is still parsing are held in arrival
      // order (see the release below term.onData) so the visible stream stays
      // `prefix ++ tail` with no hole and no duplicate.
      let heldChunks: Parameters<OutputHandler>[] | undefined = [];
      let heldExit: (() => void) | undefined;
      let deliverLive: OutputHandler | undefined;
      const receive: OutputHandler = (...chunk) => {
        if (heldChunks) heldChunks.push(chunk);
        else deliverLive?.(...chunk);
      };

      // A backgrounded (unmounted-but-kept-alive) pane's PTY is still running in
      // Rust under this same stable id — attach the new channel to it instead of
      // spawning a duplicate child. `null` means no live session: the hook
      // replays the whole file and falls through to a real pty_start below.
      const mark = await tauriTransport.attach(ptySessionId, receive);
      if (disposed) return;
      const attached = mark !== null;

      let lastEmitted: ScreenStatus | undefined;
      // True once at least one real chunk has arrived via onData — set here
      // (rather than where it's actually assigned, in onData below) so
      // reclassifyBackstop's "working" corroboration branch can reference it
      // without a use-before-declaration hazard; see that branch's comment.
      let sawOutput = false;

      // Both debounce keys — used only at a genuine turn boundary (the user
      // submitting new input, see the "\r" handler below). Routine classify
      // ticks must NOT reach into the hook path's key: hooks own "done" for
      // a deterministic session (see reclassifyBackstop's comment below),
      // so an ordinary classify observation canceling a hook-confirmed,
      // already-committing "done" would drop a real transition.
      const cancelPendingDoneEverywhere = () => {
        cancelPendingDone(classifyDoneKey);
        cancelPendingDone(ptySessionId);
      };

      // Shared by both classify functions below. Either debounces a fresh
      // "done" (scheduleDone cancels any still-pending one for this key
      // itself) or cancels-then-emits synchronously — the cancel matters
      // even off the "done" path, since the classifier's own next tick is
      // exactly what must be able to invalidate a done it scheduled itself.
      const settleClassification = (status: "blocked" | "started" | "done") => {
        if (status === "done") {
          scheduleDone(classifyDoneKey, () => options.onEvent?.("done"));
        } else {
          cancelPendingDone(classifyDoneKey);
          options.onEvent?.(status);
        }
      };

      const promptTracker = createPromptTracker(
        findSessionByPtyId(useWorkspaces.getState().layouts, ptySessionId)?.attention,
      );

      // The blocked prompt's own details live only in the rendered buffer, so
      // capture them at the same moment the screen classifies as blocked and
      // clear them as soon as it no longer does.
      const syncAttention = (status: ScreenStatus, { text, wrapped }: Screen) => {
        const workspaceId = options.workspaceId;
        const sessionId = options.sessionId;
        if (!workspaceId || !sessionId) return;
        const capture = status === "blocked" ? extractAttention(text, wrapped) : null;
        useWorkspaces
          .getState()
          .setSessionAttention(workspaceId, sessionId, promptTracker.observe({ capture, cols: term.cols }));
      };

      // `act` checks the screen and writes in one tick, after everything already
      // received has been drawn. A prompt still on its way here is not seen.
      const withDrawnScreen = <T>(act: (screen: Screen) => T | Promise<T>) =>
        new Promise<T | "unavailable">((resolve) => {
          term.write("", () => resolve(disposed || !ptyReady ? "unavailable" : act(readScreen(term))));
        });

      const answerPrompt = (promptId: string, keystroke: string) =>
        withDrawnScreen<AnswerOutcome>((screen) => {
          syncAttention(classifyScreen(screen.text), screen);
          if (!promptTracker.canAnswer(promptId)) return "changed";
          term.input(keystroke);
          return "sent";
        });

      const guardPrompt = (write: GuardedWrite) =>
        withDrawnScreen<GuardedWriteOutcome>(async ({ text }) => {
          if (isClaudeAgentSession && classifyScreen(text) === "blocked") return "prompt";
          await write();
          return "sent";
        });

      // Shared by both classify functions: the mount-time seed tick (armed
      // right after scrollback replay, before any real PTY output or even
      // the async ensure_status_integration round-trip resolves) classifies
      // whatever replay wrote straight to the terminal — a stale snapshot of
      // the screen up to the app's last close, not this fresh process's
      // actual current state. Which function that seed tick reaches depends
      // on a race (classifyTick dispatches on `deterministic`, which isn't
      // set until ensure_status_integration resolves — slower over SSH), so
      // both must refuse to trust a "working" reading before real output has
      // arrived, not just reclassifyBackstop.
      const isUntrustedWorkingReading = (status: ScreenStatus) => status === "working" && !sawOutput;

      const reclassify = () => {
        const screen = readScreen(term);
        const status = classifyScreen(screen.text);
        if (isUntrustedWorkingReading(status)) return;
        // Capture on every trusted reading, not only on a status change: the
        // prompt's text/options can change while the pane stays blocked.
        syncAttention(status, screen);
        if (status === lastEmitted) return;
        lastEmitted = status;
        settleClassification(status === "working" ? "started" : status);
      };

      // The always-on backstop for a deterministic session: hooks alone are
      // structurally blind to two things. (1) Claude's hooks only fire
      // "blocked" for certain idle/background notification subtypes — an
      // inline interactive Yes/No permission prompt (the common case) never
      // triggers a Notification hook at all, so a deterministic session
      // would otherwise never leave "working" for it, and never leave
      // "blocked" once resolved either (approving/denying isn't a new turn,
      // so it likely never fires UserPromptSubmit/Stop). (2) Stop fires when
      // the root turn returns, but a dispatched subagent, a background
      // shell, or a background Workflow can keep running after that — the
      // screen keeps showing working/background chrome for as long as any
      // of that is live, so this corroborates toward "working" regardless of
      // what the hook path last said. Corroboration is one-directional: it
      // can only push toward "blocked"/"working", never declare "done"
      // itself — that stays hook-owned, so a passive "done" screen reading
      // (not a blocked-exit) is otherwise a no-op.
      // pendingBlockedExitDone is set only while a blocked-exit "done" this
      // function scheduled is still pending (not yet committed) — see the
      // silent third case below, which must substitute "started" for it
      // rather than just cancelling: resolving a permission prompt fires no
      // hook event either, so if this exit-from-blocked signal is discarded
      // outright nothing else will ever move the store off "blocked".
      let pendingBlockedExitDone = false;

      const reclassifyBackstop = () => {
        const screen = readScreen(term);
        const status = classifyScreen(screen.text);
        // Before the status comparison: a blocked pane can move on to another
        // prompt without ever leaving "blocked".
        if (!isUntrustedWorkingReading(status)) syncAttention(status, screen);
        if (status === lastEmitted) return;
        // See isUntrustedWorkingReading above. Unlike "blocked" (self-
        // correcting: a later real screen read can still exit it), a false
        // "started" here has no recovery path for a deterministic session —
        // only hooks can emit "done" — so treat it as if this tick never
        // happened rather than poisoning `lastEmitted`: a later, trustworthy
        // tick reading the exact same screen must still be free to
        // corroborate it.
        if (isUntrustedWorkingReading(status)) return;
        const wasBlocked = lastEmitted === "blocked";
        lastEmitted = status;
        if (status === "blocked") {
          pendingBlockedExitDone = false;
          settleClassification("blocked");
        } else if (wasBlocked) {
          if (status === "done") {
            pendingBlockedExitDone = true;
            scheduleDone(classifyDoneKey, () => {
              pendingBlockedExitDone = false;
              options.onEvent?.("done");
            });
          } else {
            pendingBlockedExitDone = false;
            settleClassification("started");
          }
        } else if (status === "working") {
          // Also clears a still-pending blocked-exit flag: without this, a
          // blocked→done(scheduled)→working sequence (a screen that resolves
          // straight into background/working chrome instead of the idle
          // composer) leaves pendingBlockedExitDone stuck true — a LATER,
          // genuinely passive "done" reading (the silent case below) would
          // then wrongly fire a substitute "started", violating the
          // documented one-directional-corroboration invariant.
          pendingBlockedExitDone = false;
          settleClassification("started");
        } else {
          cancelPendingDone(classifyDoneKey);
          // Defensive: every path that can move lastEmitted off "done"
          // (the "working" branch above, the wasBlocked-into-working branch,
          // the "\r" handler, and a hook-confirmed started/blocked) already
          // clears this flag first, so it should never actually be true by
          // the time a passive "done" reading reaches here. Left in place
          // rather than removed — it costs nothing and guards against a
          // future dispatch-path change reopening the gap it was written for.
          if (pendingBlockedExitDone) {
            pendingBlockedExitDone = false;
            options.onEvent?.("started");
          }
        }
      };

      // Gates reclassifyBackstop (see its comment above): only Claude agent
      // sessions need the screen-text corroboration.
      const isClaudeAgentSession = options.agentSession && options.agentId === "claude";

      const classifyTick = () => {
        if (shouldFallbackClassify()) reclassify();
        else if (deterministic && isClaudeAgentSession) reclassifyBackstop();
      };

      const scheduleClassify = () => {
        if (classifyTimer) clearTimeout(classifyTimer);
        classifyTimer = setTimeout(classifyTick, CLASSIFY_DEBOUNCE_MS);
      };

      // Re-read each call since `deterministic` is set later, once the
      // install attempt below resolves.
      const shouldFallbackClassify = () =>
        !deterministic && AGENTS[options.agentId]?.capabilities.supportsScreenClassifyFallback;

      const shouldScheduleClassify = () => shouldFallbackClassify() || isClaudeAgentSession;

      const textDecoder = new TextDecoder();
      const workspaceId = options.workspaceId;
      const trackDevServer = workspaceId
        ? createDevServerTracker(
            (url) => useWorkspaces.getState().setDetectedPreviewUrl(workspaceId, url),
            () => disposed,
          )
        : undefined;

      const onData: OutputHandler = (bytes, onParsed) => {
        // A channel message already in flight can arrive after cleanup has run
        // (disposed = true) but before `kill` stops the source — guard against
        // writing into an about-to-be-disposed xterm.
        if (disposed) return;
        if (!sawOutput) {
          sawOutput = true;
          options.onFirstOutput?.();
        }
        term.write(bytes, onParsed);
        promptTracker.noteOutput();
        if (shouldScheduleClassify()) scheduleClassify();
        trackDevServer?.(textDecoder.decode(bytes));
      };
      const handleExit = (exitCode: number | null) => {
        if (classifyTimer) clearTimeout(classifyTimer);
        cancelPendingDoneEverywhere(); // the process is gone — nothing pending can still be right
        pendingBlockedExitDone = false;
        term.writeln(exitCode === null ? "\r\n[process exited]" : `\r\n[process exited with code ${exitCode}]`);
        options.onExit?.(exitCode ?? undefined);
        // The Rust side now self-reaps its PtyMap entry the moment it detects
        // the child exited (before emitting this event) — calling kill here
        // would be a no-op that only leaks a pending-kill marker for an id
        // that will never start again.
      };
      unlistenExit = tauriTransport.onExit((id, exitCode) => {
        if (id !== ptySessionId || disposed) return;
        if (heldChunks) heldExit = () => handleExit(exitCode);
        else handleExit(exitCode);
      });
      unlistenCwd = tauriTransport.onCwd((id, cwd) => {
        if (id !== ptySessionId || disposed) return;
        options.onCwdChange?.(cwd);
      });
      unlistenReady = tauriTransport.onReady((id) => {
        if (id !== ptySessionId || disposed) return;
        options.onShellReady?.();
      });

      if (disposed) return;

      // Replay this pane's scrollback prefix before the channel's own live tail is
      // written — restores what was on screen before the app last closed or the
      // workspace was switched away from. `mark` bounds it to exactly what the
      // live session already had when the channel was swapped; without a live
      // session the whole file is the replay. Best-effort: a read failure just
      // leaves the pane blank, same as a pane that's never had output persisted.
      if (options.scrollbackId) {
        let replayed = false;
        try {
          const stored = await invoke<string>("scrollback_read", {
            id: options.scrollbackId,
            ...(mark === null ? {} : { upTo: mark }),
          });
          if (stored && !disposed) {
            // Wait for the *parse*, not just the call. xterm consumes the bytes
            // on a later tick, and while consuming them it answers every query
            // the recorded stream contains — `ESC[6n` DSR, `ESC[c` DA1, DECRQM,
            // colour probes — through onData. Those answers belong to a process
            // that already had them; forwarded to the one still running they
            // arrive as typed input, and a shell echoes them as literal junk at
            // the prompt (which gets persisted and re-answered next switch, so
            // it compounds). Nothing subscribes to onData yet at this point, so
            // finishing the parse before the subscription below is all it takes
            // for them to go nowhere.
            // This is an ordering fix, deliberately not a "replaying" drop-flag:
            // a gate that discards onData would also discard the reply to a
            // *live* startup query (Claude blocks on its initial DSR), so input
            // must be subscribed normally — and queued on pendingInput — as soon
            // as this resolves.
            const { replayingRef } = options;
            if (replayingRef) replayingRef.current = true;
            try {
              await new Promise<void>((resolve) => term.write(fromBase64(stored), () => resolve()));
              replayed = true;
            } finally {
              if (replayingRef) replayingRef.current = false;
            }
          }
        } catch {
          // best-effort
        }
        if (disposed) return;
        if (!attached) {
          const screen = readScreen(term);
          promptTracker.ignoreReplayed(extractAttention(screen.text, screen.wrapped));
          // The recorded program may have been killed with the alternate screen,
          // mouse reports or a hidden cursor on. The new one starts without them.
          if (replayed) {
            if (term.buffer.active.type === "alternate") term.write("\x1b[?1049l");
            term.write("\x1b[!p\x1b[?1000l\x1b[?1002l\x1b[?1003l");
          }
        }
      }

      // Forward everything xterm emits back to the PTY — attached BEFORE pty_start.
      // xterm replies to terminal queries asynchronously; the key one is the DSR
      // cursor-position request (`\x1b[6n`) a PTY sends on startup and that Claude
      // blocks on before drawing. The reply can fire before pty_start resolves, so
      // buffer anything emitted until the session exists, then flush — otherwise the
      // reply is dropped and the TUI hangs blank (intermittently, as a timing race).
      let ptyReady = false;
      const pendingInput: string[] = [];
      writeDisposable = term.onData((data) => {
        // Any-motion mouse tracking (mode 1003, common in TUIs for scroll/click
        // support) fires a report on every pixel of mouse movement. Over a
        // laggy remote pipe that flood can outrun the remote app's input
        // parser and leak fragments into its visible input line — drop pure
        // hover moves (no button held) at the source; clicks/drags/wheel pass
        // through untouched.
        if (isHoverMouseReport(data)) return;
        promptTracker.noteInput(data);
        if (ptyReady) tauriTransport.write(ptySessionId, data);
        else pendingInput.push(data);
        if (data === "\r" || data === "\r\n") {
          // Cancels the hook-path timer too, not just this pane's own — a
          // simplification: an Enter isn't always a genuine new turn (it
          // can be answering a permission form or a TUI menu, not just
          // submitting a fresh prompt), so this can cancel a hook "done"
          // that was actually correct. Not a wedge, though: "submitted"
          // below already forces the local status to "working" regardless,
          // and if the turn is in fact still going a later real Stop fires
          // again — this can only cost a display hiccup, not a lost done.
          lastEmitted = "working";
          cancelPendingDoneEverywhere();
          pendingBlockedExitDone = false;
          options.onEvent?.("submitted");
          if (shouldScheduleClassify()) scheduleClassify();
        }
      });

      if (options.sessionId) {
        unregisterAnswer = registerPromptAnswer(options.sessionId, answerPrompt);
        unregisterGuard = registerPromptGuard(options.sessionId, guardPrompt);
      }

      // Everything the channel delivered while the replay parsed is live, and
      // belongs after that prefix: delivered through the normal onData path (so
      // onFirstOutput/classify/dev-server side effects fire once, on delivery)
      // now that input is subscribed — a query in a held chunk is answered into
      // the running process, not lost.
      deliverLive = onData;
      heldChunks?.forEach((chunk) => onData(...chunk));
      heldChunks = undefined;

      // Scrollback replay writes directly into the terminal, bypassing onData —
      // schedule one tick so a restored pane's on-screen permission prompt seeds
      // `lastEmitted`, otherwise reclassifyBackstop can never detect the
      // transition *out* of "blocked" on this fresh mount.
      if (isClaudeAgentSession) scheduleClassify();
      heldExit?.();

      if (options.agentSession) {
        const integrationKey = `${options.agentId}:${options.remoteHost ?? "local"}:${options.claudeConfigDir ?? ""}`;
        if (confirmedIntegrations.has(integrationKey)) {
          deterministic = true; // already confirmed on disk this app session
        } else {
          try {
            await invoke("ensure_status_integration", {
              agentId: options.agentId,
              host: options.remoteHost ?? null,
              configDir: options.claudeConfigDir ?? null,
            });
            confirmedIntegrations.add(integrationKey);
            deterministic = true;
          } catch (e) {
            deterministic = false; // falls back to a generic minimal status (or classifyScreen for Claude)
            if (isParseError(e)) {
              toast.error("Couldn't add the status hooks. The settings file was left unchanged.", {
                id: integrationKey,
                description: parseError(e),
              });
            }
          }
          if (disposed) return;
        }
      }

      if (deterministic) {
        // Pane-local UI (onFirstSubmit and scroll-on-blocked via Terminal's
        // onEvent) needs the same correlated SessionEvent the store gets —
        // subscribed here rather than independently re-processing the raw
        // status-event stream, since correlation is single-owner (see
        // statusEventCorrelation.ts's note on pendingStateByPtyId): the
        // app-lifetime globalStatusListener is the sole caller of
        // applyStatusEvent, and fans the result out to any registered pane
        // listener, so this pane and the store can't observe diverging
        // correlation state for this session.
        unStatus = subscribePaneStatusEvents(ptySessionId, (sessionEvent) => {
          if (sessionEvent === "done") {
            // A hook "done" can commit after the classify path has already
            // locally observed a permission prompt still on screen (the
            // hook and classify debounce windows aren't synchronized) —
            // deliver it to the store (reduceStatus's own done-while-
            // blocked guard protects that side) but not to this pane, whose
            // own view still shows the prompt on screen.
            if (lastEmitted === "blocked") return;
            // Still resync lastEmitted so reclassifyBackstop's next tick
            // correctly sees "not working" (see its "working" corroboration
            // branch) instead of comparing against a stale pre-done value.
            lastEmitted = "done";
          } else {
            // A hook-confirmed non-done transition invalidates a still-
            // pending classify-scheduled done (see reclassify/
            // reclassifyBackstop) and resyncs lastEmitted so a later
            // classify tick isn't comparing against a stale value — the two
            // transports corroborate each other in both directions, not
            // just classify-cancels-hook.
            cancelPendingDone(classifyDoneKey);
            pendingBlockedExitDone = false;
            if (sessionEvent === "started") lastEmitted = "working";
            else if (sessionEvent === "blocked") lastEmitted = "blocked";
          }
          options.onEvent?.(sessionEvent);
        });
      }

      if (options.onTitle && options.cwd && !options.remoteHost) {
        await sessionTitleTransport.start(ptySessionId, options.cwd, options.claudeConfigDir);
        if (disposed) return;
        unTitle = sessionTitleTransport.onTitle(ptySessionId, (title) => {
          options.onTitle?.(title);
          sessionTitleTransport.stop(ptySessionId);
        });
      }

      // Once connected (fresh spawn or reattach), flush any input queued while
      // the PTY didn't exist yet and start watching resize/streaming.
      const onConnected = () => {
        ptyReady = true;
        if (pendingInput.length) {
          tauriTransport.write(ptySessionId, pendingInput.join(""));
          pendingInput.length = 0;
        }
        // Terminal.tsx's mount-time fitAddon.fit() already resized this fresh
        // xterm instance to the container before this async setup reached here,
        // so that resize fired with no onResize listener attached yet and was
        // lost. On a reattach (the common workspace-switch-back case) the
        // actual OS-level PTY is still sized for whatever it was last — the
        // shell/TUI inside it renders garbled at the stale size until a real
        // user resize happens to sync it. Send the current size now so
        // reattaching always syncs it immediately instead of waiting on that.
        tauriTransport.resize(ptySessionId, term.rows, term.cols);
        resizeDisposable = term.onResize(({ rows, cols }) => {
          tauriTransport.resize(ptySessionId, rows, cols);
        });
        // Both startTracking calls below are keyed by ptyId and idempotent,
        // not per-mount: a backgrounded (unmounted-but-kept-alive) pane's
        // process tree (local) or remote poll (SSH) must keep being tracked,
        // so this may re-fire on a later reattach's onConnected without
        // double-tracking — only the cleanup's `!stillMounted` branch below
        // ever calls stopTracking.
        if (options.workspaceId && options.sessionId) {
          const workspaceId = options.workspaceId;
          const paneSessionId = options.sessionId;
          const onShellActivity = (present: boolean) => {
            useWorkspaces.getState().setSessionBackgroundActivity(workspaceId, paneSessionId, "shell", present);
          };
          if (!options.remoteHost) {
            startTracking(ptySessionId, onShellActivity);
          } else if (options.rootPidPath) {
            startRemoteTracking(ptySessionId, options.remoteHost, options.rootPidPath, onShellActivity);
          }
        }
      };

      if (attached) {
        onConnected();
        return;
      }

      let launchArgs = options.args;
      const discoverFlag = AGENTS[options.agentId]?.capabilities.discoverSessionFlag;
      if (discoverFlag && options.agentSessionStarted && options.cwd && !options.remoteHost) {
        const discovered = await invoke<string | null>("discover_pi_session", { cwd: options.cwd });
        if (disposed) return;
        if (discovered && PI_SESSION_ID_PATTERN.test(discovered)) {
          launchArgs = [...options.args];
          launchArgs[launchArgs.length - 1] = `${launchArgs[launchArgs.length - 1]} ${discoverFlag} ${discovered}`;
        }
      }

      // Only a genuinely fresh PTY needs its own status watcher registered —
      // a reattach (the `attached` branch above, which already returned) means
      // the watcher from the original spawn is still running under this same
      // ptyId (see the cleanup below, which only stops it once the session is
      // really gone). Re-registering here on every reattach would both
      // re-truncate the status file (status_watch_start starts from an empty
      // file) and churn a watcher that's already live — see
      // shouldStartStatusWatcher's tests for the exact regression this guards.
      if (shouldStartStatusWatcher(deterministic, attached)) {
        if (options.remoteHost) {
          statusTransport.startRemote(ptySessionId, options.remoteHost, options.statusPath!);
        } else {
          localStatusFile = await statusTransport.startLocal(ptySessionId);
          if (disposed) return;
        }
      }

      try {
        await tauriTransport.start(
          {
            id: ptySessionId,
            command: options.command,
            args: launchArgs,
            cwd: options.cwd,
            env: {
              ...(options.env ?? {}),
              ...(localStatusFile ? { ATELIER_STATUS_FILE: localStatusFile } : {}),
            },
            rows: term.rows,
            cols: term.cols,
            scrollbackId: options.scrollbackId,
          },
          onData,
        );
        if (disposed) return;
        // The remote script/env-exports/launch line travel as stdin, not argv
        // (see agents.ts's remoteBashScript) — write it now, right after the
        // child starts reading, the same way user keystrokes are forwarded.
        if (options.stdin) tauriTransport.write(ptySessionId, options.stdin);
        onConnected();
      } catch (err) {
        term.writeln(`\r\n[failed to start pty: ${String(err)}]`);
      }
    })();

    return () => {
      disposed = true;
      if (classifyTimer) clearTimeout(classifyTimer);
      // Flush, don't cancel: the classify loop only runs while this pane's
      // term ref is alive, so nothing will ever observe this timer firing
      // later — but the pending "done" was a genuinely correct reading of
      // the screen at the time it was taken, and for a non-deterministic
      // (classifyScreen-only) session there is no other transport to
      // recover it. Discarding it outright would lose a real completion
      // that happened to land within the debounce window of a workspace
      // switch or pane close, not just an unconfirmed guess.
      flushPendingDone(classifyDoneKey);
      writeDisposable?.dispose();
      resizeDisposable?.dispose();
      unlistenExit?.();
      unlistenCwd?.();
      unlistenReady?.();
      unStatus?.();
      unTitle?.();
      unregisterAnswer?.();
      unregisterGuard?.();
      sessionTitleTransport.stop(ptySessionId);
      // Only stop the status watcher (and kill the Rust PTY, below) when this
      // session is really gone (closed, reset, or its workspace removed) — a
      // pane unmounting merely because its workspace was switched away from
      // must leave the child process AND its status watcher running, so
      // globalStatusListener keeps receiving status transitions for it. See
      // shouldStopStatusWatcher's tests for the exact regression this guards.
      // Closing or resetting a session, or removing its workspace, drops the leaf
      // from `layouts` at once, so a leaf still there means "only backgrounded".
      const session = findSessionByPtyId(useWorkspaces.getState().layouts, ptySessionId);
      const stillMounted = !!session;
      if (options.workspaceId && session?.attention) {
        useWorkspaces
          .getState()
          .setSessionAttention(options.workspaceId, session.sessionId, { ...session.attention, stale: true });
      }
      if (shouldStopStatusWatcher(deterministic, stillMounted)) {
        if (options.remoteHost) statusTransport.stopRemote(ptySessionId);
        else statusTransport.stopLocal(ptySessionId);
      }
      if (stillMounted) {
        tauriTransport.detach(ptySessionId);
      } else {
        // The session is genuinely gone — nothing hook-driven should still
        // be pending for it either (the classify-path timer was already
        // canceled above, unconditionally). Background-shell tracking is
        // ptyId-keyed and outlives this pane's own mount (see startTracking
        // above), so it's only torn down here too.
        clearPendingState(ptySessionId);
        stopTracking(ptySessionId);
        stopRemoteTracking(ptySessionId);
        tauriTransport.kill(ptySessionId);
      }
    };
    // `sessionId` (the ptyId) is both the remount trigger and the Rust session
    // key — command/args/cwd/env (and the rest of `options`) are launch-time
    // only and intentionally excluded, as is `termRef` (a stable ref object;
    // its `.current` is read at effect-run time, not tracked reactively).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);
}
