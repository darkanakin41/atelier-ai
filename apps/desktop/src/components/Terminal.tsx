import { useEffect, useMemo, useRef, useState, useCallback, forwardRef, useImperativeHandle } from "react";
import { Terminal as XTerm, type IMarker } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { UnicodeGraphemesAddon } from "@xterm/addon-unicode-graphemes";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useWorkspaces } from "@/store/workspaces";
import { basename } from "@/lib/basename";
import { registerTerminalBuffer, registerTerminalInput } from "@/lib/terminalBufferRegistry";
import { toast } from "sonner";
import { ClipboardPaste, Copy, Eraser, Search, TextSelect } from "lucide-react";
import type { WebglAddon } from "@xterm/addon-webgl";
import { StatusDot } from "@/components/atoms/StatusDot";
import { RowContextMenu } from "@/components/molecules/RowContextMenu";
import { TerminalSearchBar } from "@/components/molecules/TerminalSearchBar";
import { RemoteConnectingOverlay } from "@/components/molecules/RemoteConnectingOverlay";
import { usePtySession } from "@/lib/usePtySession";
import tauriTransport from "@/lib/SessionManager";
import type { AgentId } from "@/lib/agents";
import type { Session } from "@/lib/workspaceTypes";
import type { SessionEvent } from "@/lib/sessionStatus";
import { attachWebglRenderer } from "@/lib/webglRenderer";
import { RendererPool } from "@/lib/rendererPool";
import { TERMINAL_FONT_STACK, DEFAULT_TERMINAL_FONT_SIZE } from "@/lib/terminalThemes";
import { useResolvedTheme } from "@/lib/useResolvedTheme";
import { decodeOsc52, formatOsc52ToastMessage } from "@/lib/osc52";
import { computeTerminalLinks, computeTerminalFileLinks, embeddedLinkTarget, splitLinkTarget, type LineReader } from "@/lib/terminalLinks";
import {
  enterCopyMode,
  reduceCopyMode,
  linesToReveal,
  selectionRange,
  mapCopyKey,
  INACTIVE,
  type CopyModeState,
} from "@/lib/copyMode";
import { isHeldKeyRepeat, isModifierKey } from "@/lib/heldKey";
import { useSettings } from "@/store/settings";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  SOFT_NEWLINE,
  isSoftNewline,
  isPasteShortcut,
  isCopySelectionShortcut,
  isTextPasteShortcut,
  fontZoomAction,
  isLinkActivation,
  linkOpenHint,
  consumeAppShortcut,
} from "@/lib/terminalInput";
import { IS_MAC, matchesShortcut, shortcutHint } from "@/lib/shortcuts";
import { copyText, pasteClipboard } from "@/lib/terminalClipboard";
import { zoomTerminalFontSize } from "@/lib/terminalPreferences";
import {
  buildSearchOptions,
  formatSearchStatus,
  isValidSearchQuery,
  DEFAULT_SEARCH_TOGGLES,
  type SearchResults,
  type SearchToggles,
} from "@/lib/terminalSearch";
import { registerPaneFocus } from "@/lib/paneFocusRegistry";
import { detectWindowsPty } from "@/lib/windowsPty";
import "@xterm/xterm/css/xterm.css";

// Shared, process-wide budget: the cap must be enforced across ALL mounted
// terminals (visible + hidden) to bound live WebGL contexts, so this is a
// singleton by design. WebView2 caps simultaneous contexts (~16); hidden panes
// release theirs. Overridable via the `rendererPool` prop for tests.
const DEFAULT_RENDERER_POOL = new RendererPool(16);

const WINDOWS_PTY = detectWindowsPty();

// Below the comfortable grid, TUIs like the Claude Code CLI wrap but stay
// readable, so the pane only shows its size. Below the readable one they
// garble, and a cover replaces the broken frame. See #235.
const COMFORTABLE_GRID = { cols: 60, rows: 20 };
const READABLE_GRID = { cols: 30, rows: 8 };
// Only "agent" and "terminal" panes run a full-screen TUI that can render
// unreadably below the thresholds above — a narrow/short "log" tail or
// "script" pane is normal and shouldn't be flagged.
const SIZE_SENSITIVE_KINDS = new Set<Session["kind"]>(["agent", "terminal"]);

export type TerminalHandle = {
  exportBuffer: () => string;
  focus: () => void;
  /** Inserts text at the cursor as if typed, without submitting — used for
   * e.g. dropping a file path from FileExplorer into the PTY input. */
  insertText: (text: string) => void;
};

type Props = {
  sessionId: string;
  ptyId: string;
  kind: Session["kind"];
  /** Local scrollback persistence key (see lib/usePtySession.ts). */
  scrollbackId?: string;
  workspaceId?: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  /** Written to the spawned process's stdin right after it starts (see
   * lib/usePtySession.ts) — how a remote ssh session receives its script
   * without exposing it to `ps` on the remote host. */
  stdin?: string;
  agentId: AgentId;
  /** Human-readable pane name, used to label the terminal for assistive tech. */
  label?: string;
  remoteHost?: string;
  statusPath?: string;
  /** $HOME-relative marker path the remote launch script writes its own pid
   * into — root of the ppid chain remote background-shell detection walks.
   * See lib/statusFile.ts's remoteRootPidFilePath. */
  rootPidPath?: string;
  /** The pane's CLAUDE_CONFIG_DIR — see lib/usePtySession.ts's Options.claudeConfigDir. */
  claudeConfigDir?: string;
  /** Whether this pane's agent process has been launched at least once before —
   * see lib/usePtySession.ts's Options.agentSessionStarted. */
  agentSessionStarted?: boolean;
  fontSize?: number;
  /** Whether this pane is currently on-screen; drives WebGL renderer acquisition. */
  visible: boolean;
  /** Override the shared WebGL renderer pool (tests only). */
  rendererPool?: RendererPool;
  onExit?: (exitCode: number | undefined, elapsedMs: number) => void;
  onEvent?: (event: SessionEvent) => void;
  /** Return true to intercept the key (prevents PTY forwarding). */
  onShortcut?: (e: KeyboardEvent) => boolean;
  onTitle?: (title: string) => void;
  onCwdChange?: (cwd: string) => void;
  /** Called once, when the shell wrapper's OSC 777 ready marker is seen. */
  onShellReady?: () => void;
  /** Called once, the first time a submitted turn actually completes (a
   * "submitted" event followed by "done" or "blocked") — used to mark a
   * Claude session as actually launched. A process that never received a
   * completed turn writes no resumable transcript, so neither "first PTY
   * output" nor a bare Enter keypress ("submitted" alone — which also fires
   * on an empty composer or a first-run menu selection) is a safe signal. */
  onFirstSubmit?: () => void;
};

export const Terminal = forwardRef<TerminalHandle, Props>(function Terminal(
  { sessionId, ptyId, kind, scrollbackId, workspaceId, command, args, cwd, env, stdin, agentId, label, remoteHost, statusPath, rootPidPath, claudeConfigDir, agentSessionStarted, fontSize, visible, rendererPool = DEFAULT_RENDERER_POOL, onExit, onEvent, onShortcut, onTitle, onCwdChange, onShellReady, onFirstSubmit },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const terminalTheme = useResolvedTheme().theme;
  const screenReaderMode = useSettings((s) => s.screenReaderMode);
  const terminalScrollback = useSettings((s) => s.terminalScrollback);
  const copyRef = useRef<CopyModeState>(INACTIVE);
  const visibleRef = useRef(visible);
  const replayingRef = useRef(false);
  const [copyMode, setCopyMode] = useState(false);
  // Remote (SSH) sessions can sit blank for up to ~30s (ConnectTimeout) before the
  // first PTY byte; show a placeholder until the first output or the process exits.
  const [connecting, setConnecting] = useState(!!remoteHost);
  const [paneTooSmall, setPaneTooSmall] = useState(false);
  const [smallPaneSize, setSmallPaneSize] = useState<string | null>(null);
  // True once this pane has lost (or never got) its WebGL context — e.g. evicted
  // by RendererPool's cap (#495) or a GPU context loss — and is running on
  // xterm's slower DOM renderer instead.
  const [usingFallbackRenderer, setUsingFallbackRenderer] = useState(false);
  const startedAtRef = useRef(Date.now());
  const firstSubmitFiredRef = useRef(false);
  const turnPendingRef = useRef(false);
  const lastEventTypeRef = useRef<string | undefined>(undefined);

  // Shared by the imperative `insertText` handle and the `insert-text:${sessionId}`
  // window event below — both insert text at the cursor as if typed, without submitting.
  const insertText = useCallback((text: string) => {
    const term = xtermRef.current;
    if (!term) return;
    term.focus();
    term.input(text);
  }, []);

  useImperativeHandle(ref, () => ({
    exportBuffer: () => {
      const term = xtermRef.current;
      if (!term) return "";
      const buf = term.buffer.active;
      const lines: string[] = [];
      for (let i = 0; i < buf.length; i++) {
        lines.push(buf.getLine(i)?.translateToString(true) ?? "");
      }
      while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
      return lines.join("\n");
    },
    focus: () => { xtermRef.current?.focus(); },
    insertText,
  }), [insertText]);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchToggles, setSearchToggles] = useState<SearchToggles>(DEFAULT_SEARCH_TOGGLES);
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [hoveredLink, setHoveredLink] = useState<{
    host?: string;
    rest: string;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [searchFocusRequest, setSearchFocusRequest] = useState(0);
  const keepSearchFocusRef = useRef(false);
  const searchOpenRef = useRef(false);
  const onShortcutRef = useRef(onShortcut);

  useEffect(() => { visibleRef.current = visible; }, [visible]);
  useEffect(() => { searchOpenRef.current = searchOpen; }, [searchOpen]);
  useEffect(() => { onShortcutRef.current = onShortcut; }, [onShortcut]);

  const searchOptions = useMemo(
    () => buildSearchOptions(searchToggles, terminalTheme),
    [searchToggles, terminalTheme],
  );
  const searchable = !!searchQuery && isValidSearchQuery(searchQuery, searchToggles.regex);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery("");
    setSearchResults(null);
    searchRef.current?.clearDecorations();
    xtermRef.current?.focus();
  }, []);

  const openSearch = useCallback(() => {
    setSearchOpen(true);
    setSearchFocusRequest((n) => n + 1);
  }, []);

  const findNext = useCallback(() => {
    if (searchable) searchRef.current?.findNext(searchQuery, { ...searchOptions, incremental: false });
  }, [searchable, searchQuery, searchOptions]);

  const findPrev = useCallback(() => {
    if (searchable) searchRef.current?.findPrevious(searchQuery, searchOptions);
  }, [searchable, searchQuery, searchOptions]);

  const checkPaneSize = useCallback(() => {
    const term = xtermRef.current;
    if (!term) return;
    const isBelow = (grid: { cols: number; rows: number }) =>
      SIZE_SENSITIVE_KINDS.has(kind) && (term.cols < grid.cols || term.rows < grid.rows);
    setPaneTooSmall(isBelow(READABLE_GRID));
    setSmallPaneSize(isBelow(COMFORTABLE_GRID) ? `${term.cols}×${term.rows}` : null);
  }, [kind]);

  const fitToPane = useCallback(() => {
    // Without a layout box (a sibling of the fullscreen pane) FitAddon reads the
    // container's "100%" as 100 pixels, and the program redraws at 10 columns.
    if (containerRef.current?.checkVisibility?.() === false) return;
    fitRef.current?.fit();
    checkPaneSize();
  }, [checkPaneSize]);

  useEffect(() => {
    if (!containerRef.current) return;

    const openLink = (event: MouseEvent, url: string) => {
      if (isLinkActivation(event, IS_MAC)) void openUrl(url);
    };
    const showLinkTooltip = (event: MouseEvent, target: { host?: string; rest: string }) => {
      const rect = containerRef.current?.getBoundingClientRect();
      setHoveredLink({
        ...target,
        x: event.clientX - (rect?.left ?? 0),
        y: event.clientY - (rect?.top ?? 0),
        width: rect?.width ?? 0,
        height: rect?.height ?? 0,
      });
    };
    const hideLinkTooltip = () => setHoveredLink(null);

    const term = new XTerm({
      allowProposedApi: true,
      cursorBlink: true,
      fontFamily: TERMINAL_FONT_STACK,
      fontSize: fontSize ?? DEFAULT_TERMINAL_FONT_SIZE,
      theme: terminalTheme,
      minimumContrastRatio: 4.5,
      disableStdin: kind === "log",
      scrollback: terminalScrollback,
      // xterm.js defaults ED 2 (`\033[2J`, a plain "clear screen") to resetting
      // the visible rows in place rather than scrolling them into history —
      // content that hasn't scrolled off yet is destroyed, not just hidden.
      // A remote pane's launch script clears the screen once its setup echo
      // is done (see REMOTE_CLEAR_SCREEN in lib/agents.ts); this makes that
      // (and any other ED 2) push the erased rows into scrollback instead, so
      // ssh's own warnings printed just before it stay recoverable.
      scrollOnEraseInDisplay: true,
      screenReaderMode,
      // OSC 8 links. xterm drops any that aren't valid http(s) URLs before
      // calling these, the same schemes URL_REGEX accepts for plain text.
      linkHandler: {
        activate: (event, uri) => openLink(event, embeddedLinkTarget(uri)),
        hover: (event, uri) => showLinkTooltip(event, splitLinkTarget(uri)),
        leave: hideLinkTooltip,
      },
    });

    const fitAddon = new FitAddon();
    fitRef.current = fitAddon;
    const searchAddon = new SearchAddon();
    searchRef.current = searchAddon;

    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    const searchResultsSub = searchAddon.onDidChangeResults(setSearchResults);
    const selectionSub = term.onSelectionChange(() => setHasSelection(term.hasSelection()));

    // Stock WebLinksAddon only joins rows via xterm's own autowrap flag, which
    // app-inserted hard wraps (e.g. Claude Code wrapping a long URL to the pane
    // width with real newlines) never set — so a wrapped link would go
    // undetected. computeTerminalLinks reimplements the join logic to also
    // treat a row that fully fills the terminal width as a continuation.
    const linkProvider = term.registerLinkProvider({
      provideLinks: (y, callback) => {
        const getLine: LineReader = (i) => {
          const line = term.buffer.active.getLine(i);
          if (!line) return undefined;
          return { text: line.translateToString(true), isWrapped: line.isWrapped };
        };
        const links = computeTerminalLinks(y - 1, term.cols, getLine).map(({ range, text }) => ({
          range,
          text,
          activate: (event: MouseEvent) => openLink(event, text),
          hover: (event: MouseEvent) => showLinkTooltip(event, splitLinkTarget(text)),
          leave: hideLinkTooltip,
        }));
        const fileLinks =
          workspaceId && !remoteHost
            ? computeTerminalFileLinks(y - 1, term.cols, getLine).flatMap(({ range, text, path }) => {
                const dir = cwd?.replace(/[/\\]+$/, "");
                const resolved = path.startsWith("/")
                  ? path
                  : dir
                    ? `${dir}/${path.replace(/^\.\//, "")}`
                    : undefined;
                if (!resolved) return [];
                return [{
                  range,
                  text,
                  activate: (event: MouseEvent) => {
                    if (!isLinkActivation(event, IS_MAC)) return;
                    useWorkspaces.getState().openFile(workspaceId, { name: basename(resolved), path: resolved });
                  },
                  hover: (event: MouseEvent) => showLinkTooltip(event, { rest: text }),
                  leave: hideLinkTooltip,
                }];
              })
            : [];
        callback([...links, ...fileLinks]);
      },
    });

    const unregisterTerminalInput = registerTerminalInput(sessionId, (text) => {
      term.focus();
      term.input(text);
    });

    const unregisterTerminalBuffer = registerTerminalBuffer(sessionId, (maxLines) => {
      const buffer = term.buffer.active;
      const start = Math.max(0, buffer.length - maxLines);
      const lines: string[] = [];
      for (let i = start; i < buffer.length; i++) {
        lines.push(buffer.getLine(i)?.translateToString(true) ?? "");
      }
      return lines;
    });

    const unicodeAddon = new UnicodeGraphemesAddon();
    term.loadAddon(unicodeAddon);
    try {
      // UnicodeGraphemesAddon registers as "15-graphemes" (grapheme support on by default)
      term.unicode.activeVersion = "15-graphemes";
    } catch {
      // fall back to whatever version is available
    }

    // WebGL renderer is acquired through the pool (bounded live contexts) rather
    // than attached unconditionally — see the `visible`-driven effect below.
    // `ptyId` is stable for this component's lifetime: it embeds the epoch and
    // the React key includes the epoch, so a reset remounts the whole Terminal
    // rather than mutating ptyId in place. So the [sessionId] setup effect and
    // the [visible, ptyId] effect always agree on the key.
    let webglAddon: WebglAddon | null = null;
    rendererPool.register(ptyId, {
      onAcquire: () => {
        if (webglAddon) return;
        const addon = attachWebglRenderer(term);
        webglAddon = addon;
        setUsingFallbackRenderer(!addon);
        // On context loss the addon self-disposes; clear our ref so the next
        // acquire (a later show/focus) re-attaches instead of staying on DOM.
        addon?.onContextLoss(() => {
          if (webglAddon === addon) {
            webglAddon = null;
            setUsingFallbackRenderer(true);
          }
        });
        // fit() no-ops when rows/cols haven't changed (the common case on a
        // workspace switch), so it won't repaint a WebGL context whose first
        // frame attached stale/torn. Force the repaint directly instead of
        // waiting for an unrelated resize to force a refit.
        if (addon) term.refresh(0, term.rows - 1);
      },
      onEvict: () => {
        webglAddon?.dispose();
        webglAddon = null;
        setUsingFallbackRenderer(true);
      },
    });

    term.open(containerRef.current);
    xtermRef.current = term;
    fitToPane();

    void WINDOWS_PTY
      .then((windowsPty) => {
        if (windowsPty && xtermRef.current === term) term.options.windowsPty = windowsPty;
      })
      .catch(() => {});

    // The terminal's font (Geist Mono Variable) loads async via font-display:
    // swap, so the initial fit() above measures against the fallback font's
    // metrics. xterm never re-measures on its own when the swap happens
    // later — it only remeasures on an actual fontFamily/fontSize option
    // change — so without this the character grid stays sized to the
    // fallback font, producing misaligned glyphs until an unrelated resize
    // forces a refit. Toggle fontFamily to force a real value change once
    // the real font is confirmed loaded.
    document.fonts?.ready
      .then(() => {
        if (xtermRef.current !== term) return;
        const family = term.options.fontFamily;
        term.options.fontFamily = "";
        term.options.fontFamily = family;
        fitToPane();
        // This refit can change rows/cols after the PTY was already opened at
        // the pre-font-load size (see usePtySession's `rows: term.rows, cols:
        // term.cols` at spawn time). Unlike a user-driven resize, nothing else
        // notifies the PTY of this change — without it, a TUI that queries its
        // size and renders a fixed-height frame (e.g. an interactive picker)
        // can render fewer lines than the pane actually shows, and that output
        // is already flushed by the time any later resize fires, so it never
        // reappears.
        tauriTransport.resize(ptyId, term.rows, term.cols);
      })
      .catch(() => {});

    // Claude Code (and other modern TUIs) copy via OSC 52 rather than the OS
    // clipboard directly, so it works identically over local and remote/SSH
    // sessions. xterm.js doesn't act on OSC 52 by default, so without this
    // handler the sequence is parsed and silently dropped. This writes to the
    // OS clipboard for ANY OSC 52 sequence in the PTY stream (not just user
    // gestures) — the toast is the only signal a hostile/prompt-injected
    // sequence overwrote the clipboard, so keep it even though it fires on
    // legitimate copies too. A hidden pane never writes, nor does output that
    // is replayed: the user can't have copied it just now.
    const osc52Handler = term.parser.registerOscHandler(52, (data) => {
      const text = visibleRef.current && !replayingRef.current ? decodeOsc52(data) : null;
      if (text !== null) {
        void writeText(text)
          .then(() => { toast(formatOsc52ToastMessage(text)); })
          .catch(() => {});
      }
      return true;
    });

    // Rows are numbered from the oldest line kept, so they move once the history
    // is full. xterm's markers stay on their line.
    let cursorMarker: IMarker | undefined;
    let anchorMarker: IMarker | undefined;
    const markRow = (row: number) => {
      const { baseY, cursorY } = term.buffer.active;
      return term.registerMarker(row - baseY - cursorY);
    };
    // A marker is gone once its row is erased, as in a redraw.
    // shortcut: a line dropped from a full history looks the same, so a selection can
    // lose lines; tell them apart if users select while a lot is printed.
    const markedRow = (marker: IMarker | undefined, row: number) =>
      marker && !marker.isDisposed ? marker.line : row;
    const setCopyState = (state: CopyModeState) => {
      copyRef.current = state;
      cursorMarker?.dispose();
      anchorMarker?.dispose();
      cursorMarker = state.active ? markRow(state.cursor.row) : undefined;
      anchorMarker = state.anchor ? markRow(state.anchor.row) : undefined;
    };
    const currentCopyState = (): CopyModeState => {
      const { cursor, anchor } = copyRef.current;
      return {
        active: true,
        cursor: { ...cursor, row: markedRow(cursorMarker, cursor.row) },
        anchor: anchor && { ...anchor, row: markedRow(anchorMarker, anchor.row) },
      };
    };
    const copyGrid = () => ({ rows: term.buffer.active.length, cols: term.cols });
    const renderCopySelection = (state: CopyModeState) => {
      const { startRow, startCol, length } = selectionRange(state, copyGrid());
      term.select(startCol, startRow, length);
      const lines = linesToReveal(state.cursor.row, term.buffer.active.viewportY, term.rows);
      if (lines !== 0) term.scrollLines(lines);
    };

    const passesToProgram = (e: KeyboardEvent): boolean => {
      // F6 is the documented way out of the terminal (WCAG 2.1.2): hand focus
      // to the workspace list. Pressing F6 again there returns to the pane
      // (useGlobalShortcuts' focus-cycle).
      if (e.key === "F6" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        window.dispatchEvent(new Event("focus-sidebar"));
        return false;
      }

      if (copyRef.current.active) {
        const copies = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c";
        const action = copies ? "yank" : mapCopyKey(e.key);
        if (action) {
          if (action === "yank") {
            // xterm keeps the length of a selection whose first lines are dropped.
            if (copyRef.current.anchor) renderCopySelection(currentCopyState());
            copyText(term.getSelection());
          }
          const { state, exit } = reduceCopyMode(currentCopyState(), action, copyGrid());
          setCopyState(state);
          if (exit) {
            term.clearSelection();
            setCopyMode(false);
          } else {
            renderCopySelection(state);
          }
        }
        // xterm would still send the key from the keypress that follows, and the
        // pane would still answer its prompt with Alt+1…3.
        e.preventDefault();
        e.stopPropagation();
        return false;
      }

      if (matchesShortcut("copy-mode", e)) {
        e.preventDefault();
        const state = enterCopyMode(term.buffer.active.viewportY + term.rows - 1);
        setCopyState(state);
        setCopyMode(true);
        renderCopySelection(state);
        return false;
      }
      // Swallowed even with no selection: xterm would otherwise send Ctrl+C (\x03).
      if (isCopySelectionShortcut(e)) {
        e.preventDefault();
        copyText(term.getSelection());
        return false;
      }
      // preventDefault stops the browser's own paste event from pasting the
      // text a second time.
      const imagePaste = isPasteShortcut(e);
      if (imagePaste || isTextPasteShortcut(e)) {
        e.preventDefault();
        void pasteClipboard(term, { allowImage: imagePaste });
        return false;
      }
      const zoom = fontZoomAction(e);
      if (zoom) {
        e.preventDefault();
        const settings = useSettings.getState();
        void settings.update({ terminalFontSize: zoomTerminalFontSize(settings.terminalFontSize, zoom) });
        return false;
      }
      if (matchesShortcut("terminal-search", e)) {
        e.preventDefault();
        openSearch();
        return false;
      }
      if (e.key === "Escape") {
        if (searchOpenRef.current) {
          closeSearch();
          return false;
        }
        return true;
      }
      return !consumeAppShortcut(e, onShortcutRef.current);
    };

    // The program gets the repeats of a held key only when it got the first press.
    // Otherwise a key that ran a shortcut, or that moved focus here, would go on
    // typing: a held Enter would accept each prompt that shows.
    const container = containerRef.current;
    let typedKey: string | null = null;
    const forgetTypedKey = () => { typedKey = null; };
    container.addEventListener("focusout", forgetTypedKey);

    // xterm reads composed text from these events, apart from the key handler. One
    // composition is kept or dropped as a whole, or xterm would wait for its end.
    let dropsComposition = false;
    const dropComposedText = (e: Event) => {
      if (e.type === "compositionstart") dropsComposition = copyRef.current.active;
      const drops = e.type === "input" ? copyRef.current.active : dropsComposition;
      if (drops) e.stopPropagation();
    };
    const composedTextEvents = ["compositionstart", "compositionupdate", "compositionend", "input"];
    composedTextEvents.forEach((type) => container.addEventListener(type, dropComposedText, true));
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown") return true;
      if (!passesToProgram(e)) {
        typedKey = null;
        return false;
      }
      if (isModifierKey(e)) return true;
      // Kept apart from Enter: releasing Shift first must not submit the message.
      const softNewline = isSoftNewline(e);
      const key = softNewline ? "soft-newline" : e.code;
      if (!isHeldKeyRepeat(e)) typedKey = key;
      if (typedKey === key && !softNewline) return true;
      e.preventDefault();
      // Shift+Enter inserts a line break instead of submitting. xterm sends a
      // bare CR for it, which Claude treats as Enter, so emit the ESC+CR soft
      // newline its terminal-setup expects.
      if (typedKey === key) term.input(SOFT_NEWLINE);
      return false;
    });

    // Coalesce fit() to at most once per animation frame: a continuous drag
    // can fire the ResizeObserver callback multiple times before the next
    // paint, so without this fit() (a synchronous layout read + xterm
    // resize) runs unthrottled per event, which is real per-frame cost.
    // A live OS window-resize drag on Windows runs inside a modal message
    // loop that can suspend rAF entirely until the drag ends, which would
    // starve the fit and reproduce the stale-grid/torn-WebGL artifacts a
    // prior version of this code used a synchronous fit() to avoid — the
    // setTimeout fallback below bounds that stall so fit() still runs even
    // if rAF never fires mid-drag.
    let fitFrame: number | null = null;
    let fitTimer: ReturnType<typeof setTimeout> | null = null;
    const observer = new ResizeObserver(() => {
      if (fitFrame !== null || fitTimer !== null) return;
      const runFit = () => {
        if (fitFrame !== null) cancelAnimationFrame(fitFrame);
        if (fitTimer !== null) clearTimeout(fitTimer);
        fitFrame = null;
        fitTimer = null;
        fitToPane();
      };
      fitFrame = requestAnimationFrame(runFit);
      fitTimer = setTimeout(runFit, 32);
    });
    observer.observe(containerRef.current);

    const focusHandler = () => { term.focus(); rendererPool.touch(ptyId); };
    const unregisterPaneFocus = registerPaneFocus(sessionId, focusHandler);

    // Named equivalent of dragging a file from the explorer onto this pane
    // (see FileExplorer's "Insert into terminal" action) — the explorer has
    // no direct reference to the active pane's xterm instance, so it reaches
    // it through this session-scoped event instead, the same way the pane
    // focus registry above resolves a sessionId to its handler.
    const insertTextHandler = (e: Event) => {
      const text = (e as CustomEvent<string>).detail;
      if (text) insertText(text);
    };
    window.addEventListener(`insert-text:${sessionId}`, insertTextHandler);

    return () => {
      observer.disconnect();
      if (fitFrame !== null) cancelAnimationFrame(fitFrame);
      if (fitTimer !== null) clearTimeout(fitTimer);
      unregisterPaneFocus();
      unregisterTerminalBuffer();
      unregisterTerminalInput();
      window.removeEventListener(`insert-text:${sessionId}`, insertTextHandler);
      container.removeEventListener("focusout", forgetTypedKey);
      composedTextEvents.forEach((type) => container.removeEventListener(type, dropComposedText, true));
      rendererPool.unregister(ptyId);
      osc52Handler.dispose();
      linkProvider.dispose();
      searchResultsSub.dispose();
      selectionSub.dispose();
      webglAddon?.dispose();
      term.dispose();
      xtermRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
      copyRef.current = INACTIVE;
    };
    // Deliberately scoped to `sessionId` only: this constructs the xterm
    // instance once per pane and reads the other values (fontSize, kind,
    // terminalTheme, etc.) as their initial value at construction time —
    // adding them would tear down and rebuild the terminal (losing
    // scrollback/state) on every unrelated prop change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // Acquire a WebGL renderer while visible; release it (→ DOM fallback) when
  // hidden, so background workspaces/panes don't hold live GL contexts.
  useEffect(() => {
    if (visible) {
      rendererPool.acquire(ptyId);
    } else {
      rendererPool.release(ptyId);
      // Hiding always evicts (a hidden pane holds no context by design), which
      // would otherwise leave the fallback flag set from the eviction it just
      // triggered — flashing the indicator on the next show before the acquire
      // effect below has a chance to re-attach and clear it.
      setUsingFallbackRenderer(false);
    }
  }, [visible, ptyId, rendererPool]);

  usePtySession(ptyId, xtermRef, {
    command,
    args,
    cwd,
    env,
    stdin,
    workspaceId,
    sessionId,
    scrollbackId,
    agentId,
    remoteHost,
    statusPath,
    rootPidPath,
    claudeConfigDir,
    agentSessionStarted,
    agentSession: kind === "agent",
    replayingRef,
    onFirstOutput: () => setConnecting(false),
    onExit: (code) => {
      setConnecting(false);
      onExit?.(code, Date.now() - startedAtRef.current);
    },
    onEvent: (event) => {
      if (event === "submitted") {
        turnPendingRef.current = true;
      } else if (
        (event === "done" || event === "blocked") &&
        turnPendingRef.current &&
        !firstSubmitFiredRef.current
      ) {
        firstSubmitFiredRef.current = true;
        onFirstSubmit?.();
      }
      // xterm only auto-scrolls to bottom on new output while the viewport is
      // already pinned there, so a scrolled-up pane can enter "blocked" with
      // neither the composer bar nor the question visible. Re-pin on the
      // transition INTO blocked only — the hook path below isn't deduped
      // against repeats, and re-pinning on every repeat would yank a reading
      // human back down mid-read while the pane just sits there blocked.
      if (event === "blocked" && lastEventTypeRef.current !== "blocked" && !copyRef.current.active) {
        xtermRef.current?.scrollToBottom();
      }
      lastEventTypeRef.current = event;
      onEvent?.(event);
    },
    onTitle,
    onCwdChange,
    onShellReady,
  });

  // Live-apply theme changes to the existing terminal (no remount needed).
  useEffect(() => {
    const term = xtermRef.current;
    if (term) term.options.theme = terminalTheme;
  }, [terminalTheme]);

  // Live-apply the screen-reader-mode toggle (#292): flips xterm's live DOM
  // buffer mirror on/off without needing to remount the terminal.
  useEffect(() => {
    const term = xtermRef.current;
    if (term) term.options.screenReaderMode = screenReaderMode;
  }, [screenReaderMode]);

  // Same for font size: the setup effect only reads it once at mount, so
  // without this a Settings change would not reach already-open panes. The
  // refit is required — changing fontSize changes the cell metrics, so the
  // row/col grid must be recomputed for the new container fit. The equality
  // guard skips the mount pass, where the setup effect has already fit().
  useEffect(() => {
    const term = xtermRef.current;
    if (!term) return;
    const next = fontSize ?? DEFAULT_TERMINAL_FONT_SIZE;
    if (term.options.fontSize === next) return;
    term.options.fontSize = next;
    fitToPane();
  }, [fontSize, fitToPane]);

  useEffect(() => {
    const term = xtermRef.current;
    if (term && term.options.scrollback !== terminalScrollback) term.options.scrollback = terminalScrollback;
  }, [terminalScrollback]);

  useEffect(() => {
    if (searchable) {
      searchRef.current?.findNext(searchQuery, { ...searchOptions, incremental: true });
    } else {
      searchRef.current?.clearDecorations();
      setSearchResults(null);
    }
  }, [searchable, searchQuery, searchOptions]);

  const contextMenuActions = [
    {
      label: "Copy",
      icon: Copy,
      shortcut: shortcutHint("copy-selection"),
      disabled: !hasSelection,
      onClick: () => copyText(xtermRef.current?.getSelection() ?? ""),
    },
    {
      label: "Paste",
      icon: ClipboardPaste,
      shortcut: shortcutHint("paste"),
      disabled: kind === "log",
      onClick: () => {
        const term = xtermRef.current;
        if (term) void pasteClipboard(term, { allowImage: true });
      },
    },
    { label: "Select all", icon: TextSelect, onClick: () => xtermRef.current?.selectAll() },
    {
      label: "Search",
      icon: Search,
      shortcut: shortcutHint("terminal-search"),
      onClick: () => {
        keepSearchFocusRef.current = true;
        openSearch();
      },
    },
    { label: "Clear", icon: Eraser, onClick: () => xtermRef.current?.clear() },
  ];

  return (
    <div className="relative h-full w-full">
      {/* xterm renders its own canvas/DOM inside; role="application" tells
          screen readers to pass keystrokes straight through instead of
          intercepting them as browse-mode navigation. */}
      {/* focus-within, not focus-visible: focusing this host immediately hands
          focus to xterm's own (opacity-0) helper textarea inside it, so the host
          is only ever :focus-within and never :focus. The offset is negative
          because the host fills an overflow-hidden pane, which would clip a ring
          drawn outside the box. */}
      {/* role="application" is genuinely interactive (see comment above) — xterm's
          own hidden textarea handles all real keyboard interaction once focused,
          so no separate onKeyDown is needed here. jsx-a11y doesn't recognize
          "application" as an interactive role. */}
      {/* The open menu traps focus, so the find bar's mount-time focus bounces
          back to the menu item; then, once the exit animation ends, Radix
          restores focus to the trigger (xterm's textarea). Re-focus the input
          only after that, in place of the restore. */}
      <RowContextMenu
        actions={contextMenuActions}
        shown={visible}
        onCloseAutoFocus={(e) => {
          if (!keepSearchFocusRef.current) return;
          keepSearchFocusRef.current = false;
          e.preventDefault();
          setSearchFocusRequest((n) => n + 1);
        }}
      >
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events */}
        <div
          ref={containerRef}
          className="h-full w-full focus-within:outline-2 focus-within:outline-ring focus-within:-outline-offset-2"
          role="application"
          aria-label={label ? `Terminal: ${label}` : "Terminal"}
          aria-describedby={`terminal-focus-hint-${sessionId}`}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          onFocus={() => xtermRef.current?.focus()}
          onClick={() => xtermRef.current?.focus()}
          // Copied on mouseup rather than on every selection change, so a drag
          // writes the clipboard once instead of on every intermediate extent.
          onMouseUp={() => {
            const term = xtermRef.current;
            if (term && useSettings.getState().copyOnSelect && term.hasSelection()) copyText(term.getSelection());
          }}
        />
      </RowContextMenu>
      <span id={`terminal-focus-hint-${sessionId}`} className="sr-only">
        Press F6 to leave the terminal and focus the workspace list; press F6 again to return.
      </span>

      {hoveredLink && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-30 flex max-w-[80%] flex-col rounded-md bg-popover px-2 py-1 font-mono text-xs text-popover-foreground shadow-[var(--elevation-2)]"
          style={{
            ...(hoveredLink.y > hoveredLink.height / 2
              ? { bottom: hoveredLink.height - hoveredLink.y + 16 }
              : { top: hoveredLink.y + 16 }),
            ...(hoveredLink.x > hoveredLink.width / 2
              ? { right: hoveredLink.width - hoveredLink.x }
              : { left: hoveredLink.x }),
          }}
        >
          {hoveredLink.host && <span className="break-all">{hoveredLink.host}</span>}
          <span className="line-clamp-4 break-all">{hoveredLink.rest}</span>
          <span className="text-subtle-foreground">{linkOpenHint(IS_MAC)}</span>
        </div>
      )}

      {connecting && remoteHost && (
        <RemoteConnectingOverlay host={remoteHost} onCancel={() => tauriTransport.kill(ptyId)} />
      )}

      {paneTooSmall && !connecting && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/80 p-2 text-center">
          <span className="font-mono text-xs tracking-wide text-subtle-foreground">
            Pane too small to render reliably — resize for more room
          </span>
        </div>
      )}

      {smallPaneSize && !paneTooSmall && !connecting && !searchOpen && (
        <div className="pointer-events-none absolute right-3 top-1 z-10 rounded-sm bg-card/80 px-1 font-mono text-micro text-subtle-foreground">
          {smallPaneSize}
        </div>
      )}

      {visible && usingFallbackRenderer && (
        <div className="pointer-events-none absolute bottom-2 right-2 z-20">
          <StatusDot tone="muted" className="pointer-events-auto" label="Fallback renderer — this pane isn't using WebGL" />
        </div>
      )}

      {copyMode && (
        <div
          className="pointer-events-none absolute left-3 top-2 z-20 flex items-center gap-1.5 rounded-md bg-card/95 px-2 py-1 font-mono text-xs tracking-widest shadow-[var(--elevation-2)] backdrop-blur-sm"
          style={{
            color: "var(--primary)",
          }}
        >
          <StatusDot tone="primary" />
          COPY MODE · hjkl move · v select · y yank · esc exit
        </div>
      )}

      {searchOpen && (
        <TerminalSearchBar
          query={searchQuery}
          onQueryChange={setSearchQuery}
          status={formatSearchStatus(searchQuery, searchToggles.regex, searchResults)}
          hasResults={!!searchResults?.resultCount}
          toggles={searchToggles}
          onTogglesChange={setSearchToggles}
          onNext={findNext}
          onPrev={findPrev}
          onClose={closeSearch}
          focusRequest={searchFocusRequest}
        />
      )}
    </div>
  );
});
