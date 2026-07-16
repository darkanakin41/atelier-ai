import { useEffect } from "react";
import type { RefObject } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import { invoke } from "@tauri-apps/api/core";
import { AGENTS, type AgentId } from "./agents";
import tauriTransport from "./SessionManager";
import { PtyStreamer, toBase64, fromBase64 } from "./ptyStreaming";
import { classifyScreen } from "./classifyScreen";
import { statusTransport } from "./statusTransport";
import { sessionTitleTransport } from "./sessionTitleTransport";
import { activateLocalAccount, activateRemoteAccount } from "./claudeAccounts";
import type { SessionEvent } from "./sessionStatus";
import { detectDevServer } from "./devServerDetector";
import { isHoverMouseReport } from "./mouseReports";
import { useWorkspaces } from "@/store/workspaces";
import { useClaudeAccounts } from "@/store/claudeAccounts";

// Reclassify shortly after output settles. The screen itself reports whether
// the agent is still working (interrupt chrome / spinner / "still running"), so
// a brief, responsive debounce is safe — unlike chunk scraping, a pause no
// longer implies "done" while working chrome is on screen.
const CLASSIFY_DEBOUNCE_MS = 250;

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
  onTitle?: (title: string) => void;
  /** Live cwd (OSC 7), re-fired every time the shell reports a new one. */
  onCwdChange?: (cwd: string) => void;
  /** Fires once, when the shell wrapper's OSC 777 ready marker is seen. */
  onShellReady?: () => void;
};

function readScreen(term: XTerm): string {
  const buf = term.buffer.active;
  const start = buf.baseY;
  const lines: string[] = [];
  for (let i = start; i < start + term.rows; i++) {
    lines.push(buf.getLine(i)?.translateToString(true) ?? "");
  }
  return lines.join("\n");
}

export function usePtySession(
  sessionId: string,
  termRef: RefObject<XTerm | null>,
  options: Options,
) {
  useEffect(() => {
    // Address the Rust PTY session by a fresh per-mount id, NOT the React `ptyId`.
    // Under StrictMode the effect runs mount → cleanup → mount with the *same*
    // `ptyId`, so a shared key lets the first mount's teardown race the second
    // mount's spawn inside Tauri's unordered command pool: a late `kill`, or a
    // concurrent `pty_start` displacing the live entry, removes the session the
    // visible terminal is reading from — leaving it blank. Unique ids per mount
    // never collide, so neither path can touch the other instance.
    const ptySessionId = crypto.randomUUID();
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
    const streamer = new PtyStreamer(crypto.randomUUID());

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

      const scheduleClassify = () => {
        if (classifyTimer) clearTimeout(classifyTimer);
        classifyTimer = setTimeout(reclassify, CLASSIFY_DEBOUNCE_MS);
      };

      // Re-read each call since `deterministic` is set later, once the
      // install attempt below resolves.
      const shouldFallbackClassify = () =>
        !deterministic && AGENTS[options.agentId]?.capabilities.supportsScreenClassifyFallback;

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
        if (options.scrollbackId) {
          void invoke("scrollback_append", { id: options.scrollbackId, data: toBase64(bytes) }).catch(() => {});
        }
        if (shouldFallbackClassify()) scheduleClassify();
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
        tauriTransport.kill(ptySessionId);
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
          if (shouldFallbackClassify()) scheduleClassify();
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
        unStatus = statusTransport.onStatus(ptySessionId, (e) => options.onEvent?.(e as SessionEvent));
        if (options.remoteHost) {
          statusTransport.startRemote(ptySessionId, options.remoteHost, options.statusPath!);
        } else {
          localStatusFile = await statusTransport.startLocal(ptySessionId);
          if (disposed) return;
        }
      }

      if (options.onTitle && options.cwd && !options.remoteHost) {
        await sessionTitleTransport.start(ptySessionId, options.cwd);
        if (disposed) return;
        unTitle = sessionTitleTransport.onTitle(ptySessionId, (title) => {
          options.onTitle?.(title);
          sessionTitleTransport.stop(ptySessionId);
        });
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

      try {
        await tauriTransport.start(
          {
            id: ptySessionId,
            command: options.command,
            args: options.args,
            cwd: options.cwd,
            env: {
              ...(options.env ?? {}),
              ...(localStatusFile ? { ATELIER_STATUS_FILE: localStatusFile } : {}),
            },
            rows: term.rows,
            cols: term.cols,
          },
          onData,
        );
        if (disposed) return;
        ptyReady = true;
        // Flush input queued before the PTY existed (the cursor-position reply above,
        // plus any early keystrokes) so the TUI receives it and proceeds to draw.
        if (pendingInput.length) {
          tauriTransport.write(ptySessionId, pendingInput.join(""));
          pendingInput.length = 0;
        }
        resizeDisposable = term.onResize(({ rows, cols }) => {
          tauriTransport.resize(ptySessionId, rows, cols);
        });
        if (options.workspaceId) {
          void streamer.start(options.workspaceId);
        }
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
      if (deterministic) {
        if (options.remoteHost) statusTransport.stopRemote(ptySessionId);
        else statusTransport.stopLocal(ptySessionId);
      }
      tauriTransport.kill(ptySessionId);
      void streamer.close(null);
    };
    // `sessionId` (the ptyId) stays in the deps as the remount trigger even
    // though the body now addresses the PTY by `ptySessionId` — don't let an
    // exhaustive-deps autofix drop it. command/args/cwd/env are launch-time only.
  }, [sessionId]);
}
