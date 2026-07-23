import { useEffect } from "react";
import type { RefObject } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import { invoke } from "@tauri-apps/api/core";
import { AGENTS, type AgentId } from "./agents";
import tauriTransport from "./SessionManager";
import { PtyStreamer, fromBase64 } from "./ptyStreaming";
import { classifyScreen } from "./classifyScreen";
import { joinWrappedLines, parseSubagentTree, type BufferLine, type SubagentNode } from "./subagentTree";
import { statusTransport } from "./statusTransport";
import { applyStatusEvent, clearPendingTool } from "./statusEventCorrelation";
import { shouldStartStatusWatcher, shouldStopStatusWatcher } from "./statusWatcherLifecycle";
import { sessionTitleTransport } from "./sessionTitleTransport";
import { derivePtyBackendSessionId } from "./ptyBackendSessionId";
import { activateLocalAccount, activateRemoteAccount } from "./claudeAccounts";
import type { SessionEvent } from "./sessionStatus";
import { detectDevServer } from "./devServerDetector";
import { isHoverMouseReport } from "./mouseReports";
import { useWorkspaces } from "@/store/workspaces";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import { findLeafByPtyId } from "./paneTree";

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
// `${agentId}:${host}`. Once a launch has confirmed hooks are on disk for a
// given (agent, host) pair, subsequent launches skip the install round-trip —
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
  workspaceId?: string;
  /** Local scrollback persistence key — replayed on mount, appended to as output arrives. */
  scrollbackId?: string;
  agentId: AgentId;
  onExit?: (code: number) => void;
  onEvent?: (event: SessionEvent) => void;
  onFirstOutput?: () => void;
  remoteHost?: string;
  statusPath?: string;
  /** The managed Claude account to swap in (see store/claudeAccounts.ts)
   * before this session's PTY starts. Only applied for agent sessions. */
  accountId?: string;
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
  /** Debounced, re-derived from the full rendered scrollback on each classify
   * tick — see parseSubagentTree. Only invoked for Claude agent sessions. */
  onSubagentTree?: (nodes: SubagentNode[]) => void;
};

// True when `ptyId` still belongs to a leaf in some workspace's layout — i.e.
// this pane is unmounting only because its workspace became inactive (App.tsx
// no longer mounts inactive workspaces' pane trees), not because the session
// was actually closed/reset/removed. Closing, resetting (bumps epoch), and
// removing a workspace all drop the leaf from `layouts` immediately, so this
// check distinguishes "just backgrounded" (keep the Rust PTY alive) from
// "really gone" (kill it) without any extra prop plumbing.
function isPtySessionStillMounted(ptyId: string): boolean {
  return !!findLeafByPtyId(useWorkspaces.getState().layouts, ptyId);
}

function readScreen(term: XTerm): string {
  const buf = term.buffer.active;
  const start = buf.baseY;
  const lines: string[] = [];
  for (let i = start; i < start + term.rows; i++) {
    lines.push(buf.getLine(i)?.translateToString(true) ?? "");
  }
  return lines.join("\n");
}

// Subagent spawn/complete markers can scroll off the viewport long before
// the pane is closed, so tracking them needs the whole scrollback, not just
// readScreen's visible rows. Rows xterm marks as wrapped (a narrow pane
// wrapping one logical line onto several rows) are rejoined via
// joinWrappedLines so SPAWN_RE sees the Task line whole.
function readFullBuffer(term: XTerm): string {
  const buf = term.buffer.active;
  const lines: BufferLine[] = [];
  for (let i = 0; i < buf.length; i++) {
    const line = buf.getLine(i);
    lines.push({ text: line?.translateToString(true) ?? "", isWrapped: line?.isWrapped ?? false });
  }
  return joinWrappedLines(lines);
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
    // Deterministic, not crypto.randomUUID(): statusEventBackendPush.ts (and
    // eventually the remote launch command, which needs this id before the
    // PTY even exists) independently derive the same value from ptySessionId
    // — see ptyBackendSessionId.ts. ptySessionId already changes across a
    // reset (epoch bump), so this still gets a fresh id per real relaunch.
    const streamer = new PtyStreamer(derivePtyBackendSessionId(ptySessionId));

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

      // Replay this pane's local scrollback (if any) before the live process's
      // own output starts arriving — restores what was on screen before the
      // app last closed. Best-effort: a read failure just leaves the pane blank,
      // same as a pane that's never had output persisted.
      if (options.scrollbackId) {
        try {
          const stored = await invoke<string>("scrollback_read", { id: options.scrollbackId });
          if (stored && !disposed) term.write(fromBase64(stored));
        } catch {
          // best-effort
        }
        if (disposed) return;
      }

      let lastEmitted: "working" | "blocked" | "done" | undefined;

      const reclassify = () => {
        const status = classifyScreen(readScreen(term));
        if (status === lastEmitted) return;
        lastEmitted = status;
        options.onEvent?.(
          status === "blocked" ? "blocked" : status === "done" ? "done" : "started",
        );
      };

      // Claude's hooks only fire "blocked" for certain idle/background
      // notification subtypes — an inline interactive Yes/No permission
      // prompt (the common case) never triggers a Notification hook at all,
      // so a deterministic session would otherwise never leave "working" for
      // it. This mirrors reclassify()'s screen read but only ever emits
      // transitions into/out of "blocked", leaving working-vs-done fully
      // owned by the hooks. The "out of blocked" half matters just as much as
      // "into": resolving a permission prompt isn't a new turn, so it likely
      // never fires UserPromptSubmit/Stop either — without this, approving or
      // denying would leave the pane stuck showing "blocked" forever even
      // after the prompt visibly clears from the screen.
      const reclassifyBlockedOnly = () => {
        const status = classifyScreen(readScreen(term));
        if (status === lastEmitted) return;
        const wasBlocked = lastEmitted === "blocked";
        lastEmitted = status;
        if (status === "blocked" && !wasBlocked) {
          options.onEvent?.("blocked");
        } else if (wasBlocked && status !== "blocked") {
          options.onEvent?.(status === "done" ? "done" : "started");
        }
      };

      // Claude's hooks (see commands::status_integration) only cover
      // UserPromptSubmit/Stop/Notification — no subagent-level event — so
      // Task-tool spawns/completions are read off the same rendered screen
      // classifyScreen already relies on, independent of whether deterministic
      // status hooks are installed.
      const trackSubagents = options.agentSession && options.agentId === "claude";
      const scanSubagents = () => {
        options.onSubagentTree?.(parseSubagentTree(readFullBuffer(term)));
      };

      const classifyTick = () => {
        if (shouldFallbackClassify()) reclassify();
        else if (deterministic && trackSubagents) reclassifyBlockedOnly();
        if (trackSubagents) scanSubagents();
      };

      const scheduleClassify = () => {
        if (classifyTimer) clearTimeout(classifyTimer);
        classifyTimer = setTimeout(classifyTick, CLASSIFY_DEBOUNCE_MS);
      };

      // Re-read each call since `deterministic` is set later, once the
      // install attempt below resolves.
      const shouldFallbackClassify = () =>
        !deterministic && AGENTS[options.agentId]?.capabilities.supportsScreenClassifyFallback;

      const shouldScheduleClassify = () => shouldFallbackClassify() || trackSubagents;

      // Scrollback replay above writes directly into the terminal, bypassing
      // onData — schedule one tick so a restored pane's already-present Task
      // markers populate the tree without waiting for new output.
      if (trackSubagents) scheduleClassify();

      const textDecoder = new TextDecoder();
      let detectionTail = "";          // rolling tail of last ~200 decoded chars
      let sawOutput = false;

      const onData = (bytes: Uint8Array) => {
        // A channel message already in flight can arrive after cleanup has run
        // (disposed = true) but before `kill` stops the source — guard against
        // writing into an about-to-be-disposed xterm.
        if (disposed) return;
        if (!sawOutput) {
          sawOutput = true;
          options.onFirstOutput?.();
        }
        term.write(bytes);
        streamer.forward(bytes);
        if (shouldScheduleClassify()) scheduleClassify();
        if (options.workspaceId) {
          const chunk = textDecoder.decode(bytes);
          // Keep a short tail so URLs split across chunk boundaries are still detected
          const haystack = detectionTail + chunk;
          const detected = detectDevServer(haystack);
          if (detected) useWorkspaces.getState().setDetectedPreviewUrl(options.workspaceId, detected);
          detectionTail = haystack.length > 200 ? haystack.slice(-200) : haystack;
        }
      };
      unlistenExit = tauriTransport.onExit((id, exitCode) => {
        if (id !== ptySessionId || disposed) return;
        if (classifyTimer) clearTimeout(classifyTimer);
        const code = exitCode ?? 0;
        term.writeln(`\r\n[process exited with code ${code}]`);
        options.onExit?.(code);
        void streamer.close(exitCode);
        // The Rust side now self-reaps its PtyMap entry the moment it detects
        // the child exited (before emitting this event) — calling kill here
        // would be a no-op that only leaks a pending-kill marker for an id
        // that will never start again.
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
        if (ptyReady) tauriTransport.write(ptySessionId, data);
        else pendingInput.push(data);
        if (data === "\r" || data === "\r\n") {
          lastEmitted = "working";
          options.onEvent?.("submitted");
          if (shouldScheduleClassify()) scheduleClassify();
        }
      });

      if (options.agentSession) {
        const integrationKey = `${options.agentId}:${options.remoteHost ?? "local"}`;
        if (confirmedIntegrations.has(integrationKey)) {
          deterministic = true; // already confirmed on disk this app session
        } else {
          try {
            await invoke("ensure_status_integration", {
              agentId: options.agentId,
              host: options.remoteHost ?? null,
            });
            confirmedIntegrations.add(integrationKey);
            deterministic = true;
          } catch {
            deterministic = false; // falls back to a generic minimal status (or classifyScreen for Claude)
          }
          if (disposed) return;
        }
      }

      if (deterministic) {
        // "tool" (from the PreToolUse hook relay) fires for every tool call,
        // not just ones needing permission — cache its detail and attach it
        // to the *next* "blocked" event rather than treating it as a status
        // transition on its own (see status_integration.rs's CLAUDE_HOOKS).
        // This subscription only drives pane-local UI (PermissionGate detail,
        // onFirstSubmit via Terminal's onEvent) while mounted. Correlation
        // shares its pendingTool cache (keyed by ptyId, see
        // statusEventCorrelation.ts) with the app-lifetime globalStatusListener,
        // which independently drives the store's canonical status even while
        // this pane is unmounted — a single shared cache means the two can't
        // disagree on whether a tool call is currently pending for this session.
        unStatus = statusTransport.onStatus(ptySessionId, (e, detail) => {
          const sessionEvent = applyStatusEvent(ptySessionId, e, detail);
          if (sessionEvent) options.onEvent?.(sessionEvent);
        });
      }

      if (options.onTitle && options.cwd && !options.remoteHost) {
        await sessionTitleTransport.start(ptySessionId, options.cwd);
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
        if (options.workspaceId) {
          void streamer.start(options.workspaceId);
        }
      };

      // A backgrounded (unmounted-but-kept-alive) pane's PTY is still running in
      // Rust under this same stable id — attach the new channel to it instead of
      // spawning a duplicate child. Only a session that was never live, or was
      // genuinely killed (close/reset/workspace removal), falls through to a
      // real pty_start below.
      const attached = await tauriTransport.attach(ptySessionId, onData);
      if (disposed) return;

      if (attached) {
        onConnected();
        return;
      }

      if (options.agentSession && options.accountId) {
        try {
          await (options.remoteHost
            ? activateRemoteAccount(options.remoteHost, options.accountId)
            : activateLocalAccount(options.accountId));
          if (disposed) return;
          void useClaudeAccounts.getState().setHostActiveAccount(options.remoteHost ?? "local", options.accountId);
        } catch (err) {
          term.writeln(`\r\n[failed to switch Claude account: ${String(err)}]`);
          return;
        }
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
        onConnected();
      } catch (err) {
        term.writeln(`\r\n[failed to start pty: ${String(err)}]`);
      }
    })();

    return () => {
      disposed = true;
      if (classifyTimer) clearTimeout(classifyTimer);
      writeDisposable?.dispose();
      resizeDisposable?.dispose();
      unlistenExit?.();
      unlistenCwd?.();
      unlistenReady?.();
      unStatus?.();
      unTitle?.();
      sessionTitleTransport.stop(ptySessionId);
      // Only stop the status watcher (and kill the Rust PTY, below) when this
      // session is really gone (closed, reset, or its workspace removed) — a
      // pane unmounting merely because its workspace was switched away from
      // must leave the child process AND its status watcher running, so
      // globalStatusListener keeps receiving status transitions for it. See
      // shouldStopStatusWatcher's tests for the exact regression this guards.
      const stillMounted = isPtySessionStillMounted(ptySessionId);
      if (shouldStopStatusWatcher(deterministic, stillMounted)) {
        if (options.remoteHost) statusTransport.stopRemote(ptySessionId);
        else statusTransport.stopLocal(ptySessionId);
        clearPendingTool(ptySessionId);
      }
      if (!stillMounted) {
        tauriTransport.kill(ptySessionId);
      }
      void streamer.close(null);
    };
    // `sessionId` (the ptyId) is both the remount trigger and the Rust session
    // key — command/args/cwd/env are launch-time only and intentionally excluded.
  }, [sessionId]);
}
