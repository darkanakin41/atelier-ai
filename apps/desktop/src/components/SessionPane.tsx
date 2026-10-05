import { useDraggable, useDroppable, useDndContext } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Download, X, RotateCcw, Maximize2, Minimize2, SplitSquareHorizontal, SplitSquareVertical, Bookmark, BookmarkCheck, Bell, BellOff, Pencil, StickyNote, MoreHorizontal, SquareTerminal, MessageSquare } from "lucide-react";
import { useEffect, useMemo, useRef, memo } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { cn } from "@/lib/utils";
import { writeTextFile } from "@/lib/localFile";
import { IconButton } from "@/components/atoms/IconButton";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Terminal, type TerminalHandle } from "@/components/Terminal";
import { CodeViewer } from "@/components/organisms/CodeViewer";
import { ChatThread } from "@/components/organisms/ChatThread";
import { PermissionGate } from "@/components/organisms/PermissionGate";
import { StatusBadge } from "@/components/molecules/StatusBadge";
import { ChatComposer } from "@/components/organisms/ChatComposer";
import { ChatStatusStrip } from "@/components/molecules/ChatStatusStrip";
import { PaneTabRail } from "@/components/molecules/PaneTabRail";
import { basename } from "@/lib/basename";
import { PaneIdentityBadge } from "@/components/atoms/PaneIdentityBadge";
import { PaneDropZone } from "@/components/atoms/PaneDropZone";
import { derivePaneIdentity } from "@/lib/paneIdentity";
import { HandoffNoteBanner } from "@/components/molecules/HandoffNoteBanner";
import { SessionStartingBadge } from "@/components/molecules/SessionStartingBadge";
import { OverflowMenuItem } from "@/components/molecules/OverflowMenuItem";
import { useConfirm } from "@/lib/useConfirm";
import { useConfirmedPaneClose } from "@/lib/useConfirmedPaneClose";
import { computeDropZone } from "@/lib/dropZone";
import { FILE_DRAG_MIME, extractDroppedFilePath, quotePathForShell } from "@/lib/terminalInput";
import { useDragOverlay } from "@/lib/useDragOverlay";
import { useState } from "react";
import type { Session, SplitDirection } from "@/store/workspaces";
import type { SessionEvent } from "@/lib/sessionStatus";
import { defaultSessionLabel } from "@/lib/sessionLabel";
import { AGENTS, type AgentId } from "@/lib/agents";
import { useWorkspaces } from "@/store/workspaces";
import { resolveWikilinkPath } from "@/lib/wikilinks";
import { useChatSession } from "@/lib/useChatSession";
import { useGitRepoInfo } from "@/lib/gitRepoInfo";
import { useUsageWarning } from "@/lib/useUsageWarning";
import tauriTransport from "@/lib/SessionManager";

type Props = {
  session: Session;
  index: number;
  isActive: boolean;
  workspaceId: string;
  ptyId: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  stdin?: string;
  agentId: AgentId;
  remoteHost?: string;
  statusPath?: string;
  rootPidPath?: string;
  accountId?: string;
  fontSize?: number;
  onFocus: () => void;
  onClose: () => void;
  onExit: (exitCode: number, elapsedMs: number) => void;
  onReset: () => void;
  onToggleFullscreen: () => void;
  onSplit: (direction: SplitDirection) => void;
  isFullscreen: boolean;
  hidden: boolean;
  visible: boolean;
  onShortcut: (e: KeyboardEvent) => boolean;
  onRename?: (name: string) => void;
  onFlag?: (flagged: boolean) => void;
  onMute?: (muted: boolean) => void;
  onSetHandoffNote?: (note: string) => void;
  onEvent?: (event: SessionEvent) => void;
  onTitleDetected?: (title: string) => void;
  onCwdChange?: (cwd: string) => void;
  onShellReady?: () => void;
  onFirstSubmit?: () => void;
};

export const SessionPane = memo(function SessionPane({
  session,
  index,
  isActive,
  workspaceId,
  ptyId,
  command,
  args,
  cwd,
  env,
  stdin,
  agentId,
  remoteHost,
  statusPath,
  rootPidPath,
  accountId,
  fontSize,
  onFocus,
  onClose,
  onExit,
  onReset,
  onToggleFullscreen,
  onSplit,
  isFullscreen,
  hidden,
  visible,
  onShortcut,
  onRename,
  onFlag,
  onMute,
  onSetHandoffNote,
  onEvent,
  onTitleDetected,
  onCwdChange,
  onShellReady,
  onFirstSubmit,
}: Props) {
  // Roving tabindex across the header's 6 controls (drag handle, split right,
  // split down, fullscreen, close, more actions) so Tab reaches the header as
  // a single stop while Left/Right arrow keys move within it — the header
  // never becomes 6 separate tab stops competing with the embedded terminal.
  const HEADER_CONTROL_COUNT = 6;
  const headerControlRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [rovingHeaderIndex, setRovingHeaderIndex] = useState(0);
  // Stable per-index setters (rather than a fresh closure per render) so React
  // doesn't detach/reattach every header control's ref on every re-render.
  const setHeaderControlRefs = useMemo(
    () =>
      Array.from({ length: HEADER_CONTROL_COUNT }, (_, i) => (el: HTMLButtonElement | null) => {
        headerControlRefs.current[i] = el;
      }),
    [],
  );
  const handleHeaderControlKeyDown = (i: number) => (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    // Ctrl+Alt+ArrowRight is the global split-pane shortcut (useGlobalShortcuts);
    // don't also steal it to move the roving tab stop when a header control has focus.
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    const next = e.key === "ArrowRight" ? (i + 1) % HEADER_CONTROL_COUNT : (i - 1 + HEADER_CONTROL_COUNT) % HEADER_CONTROL_COUNT;
    setRovingHeaderIndex(next);
    headerControlRefs.current[next]?.focus();
  };
  // Shared prop triple every header control needs to participate in the
  // roving-tabindex group — spread onto each IconButton.
  const rovingTabProps = (i: number) => ({
    ref: setHeaderControlRefs[i],
    tabIndex: rovingHeaderIndex === i ? 0 : -1,
    onFocus: () => setRovingHeaderIndex(i),
    onKeyDown: handleHeaderControlKeyDown(i),
  });

  const draggable = useDraggable({ id: session.sessionId });
  const droppable = useDroppable({ id: session.sessionId });
  const { attributes, listeners, transform, isDragging } = draggable;
  const setNodeRef = (el: HTMLElement | null) => {
    draggable.setNodeRef(el);
    droppable.setNodeRef(el);
  };

  const { active, over } = useDndContext();
  const isDropTarget = !!over && over.id === session.sessionId && active?.id !== session.sessionId;
  const translated = active?.rect.current.translated;
  const dropZone = isDropTarget && translated ? computeDropZone(over.rect, translated) : null;

  const fileDrag = useDragOverlay();

  const [editing, setEditing] = useState(false);
  const editingInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) editingInputRef.current?.focus();
  }, [editing]);
  const [draft, setDraft] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteDismissed, setNoteDismissed] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  // Detail for the currently blocked prompt (if the status hooks captured
  // it) — kept in local pane state rather than the workspace store, since
  // it's ephemeral UI detail, not persisted session data. Only an
  // object-form "blocked" event carries detail; every other event (including
  // a plain-string "blocked" from the classifyScreen fallback) clears it, so
  // a stale tool/target can't linger into the next prompt.
  const [pendingTool, setPendingTool] = useState<{ toolName?: string; toolTarget?: string } | undefined>();
  // Set the moment the human answers via PermissionGate's own buttons, so the
  // bar disappears immediately rather than waiting on the terminal to
  // re-render and get reclassified (which may lag, or — if Claude's hooks
  // never fire a transition for this specific resolution — never happen at
  // all). Reset on every fresh "blocked" so a later prompt isn't pre-dismissed.
  const [permissionDismissed, setPermissionDismissed] = useState(false);
  const handleEvent = (event: SessionEvent) => {
    if (typeof event === "object" && event.type === "blocked") {
      setPendingTool({ toolName: event.toolName, toolTarget: event.toolTarget });
    } else {
      setPendingTool(undefined);
    }
    if (event === "blocked" || (typeof event === "object" && event.type === "blocked")) {
      setPermissionDismissed(false);
    }
    onEvent?.(event);
  };
  useEffect(() => setNoteDismissed(false), [session.handoffNote]);
  const termRef = useRef<TerminalHandle | null>(null);

  // Chat mode (see the chat-session-mode design note): a second tab next to
  // Terminal, spawning `claude -p --output-format stream-json` per turn
  // instead of the interactive TUI. Which tab is active is persisted
  // (Session.chatTabActive, see below) and so is the underlying claude
  // session-id resume state (markClaudeSessionStarted below), so a
  // conversation started in chat mode resumes correctly, on the tab it was
  // last shown on, even after a remount/restart. See useChatSession.ts's own
  // doc comment for remaining parity gaps vs. the terminal path.
  const chatCapable = session.kind === "agent" && !remoteHost && !!AGENTS[agentId]?.capabilities.supportsChatMode;
  // Restored from the persisted session field on mount so a pane reopens on
  // whichever tab was last shown, instead of always starting on Terminal.
  const [paneMode, setPaneMode] = useState<"terminal" | "chat">(session.chatTabActive ? "chat" : "terminal");
  const markClaudeSessionStarted = useWorkspaces((s) => s.markClaudeSessionStarted);
  const setChatTabActive = useWorkspaces((s) => s.setChatTabActive);
  // Live, chat-mode-only, per-pane override — not persisted, not the
  // workspace default. Every chat turn is a fresh `claude -p` spawn (unlike
  // Terminal's one long-lived process), so a new model takes effect on the
  // very next send with no relaunch needed. `undefined` = "use the pane's
  // configured model" (session.launchOptions?.model).
  const [chatModelOverride, setChatModelOverride] = useState<string | undefined>(undefined);
  const chatModel = chatModelOverride ?? session.launchOptions?.model;
  // Same shape as chatModelOverride: live, chat-mode-only, per-pane, not
  // persisted. `undefined` = the pane's standing default (buildChatCommand's
  // own "--permission-mode plan" unless a per-turn "Approve & run" escalates
  // just that one turn). Set, it's appended AFTER the pane's own extraArgs
  // below, so it wins over both that default and any --permission-mode the
  // user typed into Extra arguments (last-flag-wins, same as the CLI itself).
  const [chatModeOverride, setChatModeOverride] = useState<string | undefined>(undefined);
  // Live, chat-mode-only, per-pane, not persisted — never on unless the user
  // explicitly flips it in ChatStatusStrip. Just a boolean passed through to
  // useChatSession/chat_start (debugConsole below) — chat_debug_log.rs itself
  // splices `--debug-file <path>` into the turn's `claude` command LINE (not
  // this pane's args array) when this is on, rather than this pane appending
  // a raw `--debug` flag: `-d, --debug [filter]` takes an OPTIONAL argument,
  // so appended here (right before extraArgs' own trailing positional
  // prompt) it would swallow the prompt itself as its filter value —
  // verified live 2026-09-09 against the real CLI.
  const [chatDebugConsole, setChatDebugConsole] = useState(false);
  const chatExtraArgs = [session.launchOptions?.extraArgs, chatModeOverride ? `--permission-mode ${chatModeOverride}` : undefined]
    .filter(Boolean)
    .join(" ") || undefined;
  const { send: sendChat, approve: approveChat, stop: stopChat, working: chatWorking, awaitingApproval: chatAwaitingApproval, activeModel: chatActiveModel } = useChatSession(session.sessionId, {
    agentId,
    folder: cwd ?? "",
    claudeSessionId: session.claudeSessionId,
    claudeSessionStarted: session.claudeSessionStarted,
    launch: { ...session.launchOptions, model: chatModel, extraArgs: chatExtraArgs },
    enabled: chatCapable && paneMode === "chat",
    debugConsole: chatDebugConsole,
    onFirstSubmit: () => markClaudeSessionStarted(workspaceId, session.sessionId),
  });
  // Whether the PermissionGate is currently rendered for this pane. Tracked
  // separately (rather than restoring focus only from the gate's own
  // onResolved) so focus returns to the terminal on ANY path the gate can
  // disappear by — the human answering directly in the terminal, the agent
  // getting cancelled, a hook never firing — not just a click on the gate's
  // own buttons. Restoring is skipped for a pane that isn't active, since
  // this pane's terminal was never where the human's focus was in the first
  // place.
  const permissionGateVisible = session.status === "blocked" && !permissionDismissed;
  const wasPermissionGateVisibleRef = useRef(permissionGateVisible);
  useEffect(() => {
    if (wasPermissionGateVisibleRef.current && !permissionGateVisible && isActive) {
      termRef.current?.focus();
    }
    wasPermissionGateVisibleRef.current = permissionGateVisible;
  }, [permissionGateVisible, isActive]);
  const workspaceFolder = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.folder);
  // Only fetched while the Chat tab is actually open — a chat-capable pane
  // that never opens Chat shouldn't pay for git-status probing it never
  // shows. Local-only (chatCapable already excludes remoteHost sessions).
  const chatGitInfo = useGitRepoInfo(chatCapable && paneMode === "chat" ? workspaceFolder : undefined);
  // Whichever machine the active workspace runs on — same indicator the
  // app's own global usage badge (App.tsx) already computes; reused rather
  // than re-deriving it here. Gated the same way as chatGitInfo above (only
  // while Chat is actually open) — otherwise every pane, including file
  // panes and non-chat-capable agents, would run this hook's IPC polling and
  // listeners regardless of whether anything ever shows the badge (found
  // live 2026-09-09).
  const chatUsage = useUsageWarning(chatCapable && paneMode === "chat");
  const openFile = useWorkspaces((s) => s.openFile);
  const { confirm: confirmReset, confirmDialogJsx: resetConfirmDialogJsx } = useConfirm();
  const { requestClose, confirmDialogJsx: closeConfirmDialogJsx } = useConfirmedPaneClose();

  const handleExport = async () => {
    const content = termRef.current?.exportBuffer();
    if (!content) return;
    const sanitized = label.replace(/[^a-z0-9_-]/gi, "_");
    const path = await save({
      defaultPath: `${sanitized}_transcript.txt`,
      filters: [{ name: "Text", extensions: ["txt", "log"] }],
    });
    if (!path) return;
    await writeTextFile(path, content);
  };

  const isFileDrag = (e: React.DragEvent) => e.dataTransfer.types.includes(FILE_DRAG_MIME);

  const handleFileDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };

  const handleFileDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(e)) return;
    fileDrag.enter();
  };

  const handleFileDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(e)) return;
    fileDrag.leave();
  };

  const handleFileDrop = (e: React.DragEvent<HTMLDivElement>) => {
    const path = extractDroppedFilePath(e.dataTransfer);
    fileDrag.reset();
    if (!path) return;
    e.preventDefault();
    termRef.current?.insertText(quotePathForShell(path));
  };

  const handleSaveNote = () => {
    onSetHandoffNote?.(noteDraft);
    setNoteOpen(false);
  };

  const defaultLabel = defaultSessionLabel(session.kind, index);
  const label = session.name ?? defaultLabel;

  const identity = derivePaneIdentity(session.liveCwd);

  const isAttachHoverTarget = useWorkspaces((s) => s.attachHoverPtyId === ptyId);

  const statusRing =
    session.status === "blocked"
      ? { color: "var(--primary)", glow: "var(--primary-glow)" }
      : session.status === "done"
      ? { color: "var(--sky)", glow: "var(--sky-glow)" }
      : null;
  const ring = isAttachHoverTarget
    ? { color: "var(--signal-amber)", glow: "var(--signal-amber-glow)" }
    : statusRing;

  return (
    // Click-anywhere-to-focus-this-pane convenience wrapper, not itself the
    // interactive control — keyboard users reach the real controls inside via
    // Tab, so a keyboard-equivalent for the wrapper's own click isn't meaningful.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <div
      ref={setNodeRef}
      tabIndex={-1}
      data-pane-focus-wrapper={session.sessionId}
      style={{
        transform: CSS.Translate.toString(transform),
        ...(ring ? { boxShadow: `inset 0 0 0 1px ${ring.color}, 0 0 8px ${ring.glow}` } : {}),
      }}
      data-status-ring={statusRing ? session.status : undefined}
      data-attach-hover-target={isAttachHoverTarget ? "true" : undefined}
      role="group"
      aria-label={`Pane ${label}, ${session.status}`}
      onClick={onFocus}
      onDragOver={handleFileDragOver}
      onDragEnter={handleFileDragEnter}
      onDragLeave={handleFileDragLeave}
      onDrop={handleFileDrop}
      className={cn(
        "min-w-0 flex-1 flex-col overflow-hidden rounded-md border transition-colors",
        hidden ? "hidden" : "flex",
        // Fullscreen escapes the tile tree: nested wrappers/dividers in PaneTreeView
        // can't be collapsed by hiding siblings, so overlay the whole workspace area.
        isFullscreen ? "absolute inset-0 z-50" : "relative",
        isActive ? "border-border/60" : "border-border/20",
        isDragging && "opacity-40",
      )}
    >
      {/* Active top-glow line */}
      {isActive && (
        <div
          className="absolute inset-x-0 top-0 z-10 h-px"
          style={{ background: "var(--primary)", boxShadow: "0 0 8px var(--primary-glow)" }}
        />
      )}

      {/* Derived pane identity accent — a thin edge strip, never a fill, so it
          doesn't compete with the status ring/dot conventions. Decorative
          only: the same identity is always exposed as visible text via
          PaneIdentityBadge in the header, so this strip never carries the
          identity through hue alone. */}
      {identity && (
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-0 z-10 w-[3px]"
          style={{ backgroundColor: identity.color }}
        />
      )}

      {dropZone && <PaneDropZone zone={dropZone} />}
      {fileDrag.active && <PaneDropZone zone="center" />}

      {/* Header */}
      <div
        className={cn(
          "flex h-7 shrink-0 items-center gap-1 px-1.5",
          isActive ? "bg-muted/50" : "bg-muted/15",
        )}
        style={{
          // Opacity alone (bg-muted/50 vs /15) is a subtle signal across a
          // multi-pane grid — an accent border on the focused pane's header
          // makes focus legible at a glance, in addition to the pane-wide
          // top-glow line above.
          borderBottom: isActive ? "1px solid color-mix(in srgb, var(--primary) 55%, transparent)" : "1px solid transparent",
        }}
      >
        <IconButton
          icon={GripVertical}
          label="Drag to reorder pane"
          size="sm"
          className={cn(
            "touch-none p-0 hover:bg-transparent after:-inset-2",
            isFullscreen ? "cursor-default" : "cursor-grab active:cursor-grabbing",
          )}
          {...(!isFullscreen ? attributes : {})}
          {...(!isFullscreen ? listeners : {})}
          {...rovingTabProps(0)}
          onKeyDown={(e) => {
            // dnd-kit's own listeners.onKeyDown (when a KeyboardSensor is
            // configured) must run first — the roving-tabindex handler below
            // would otherwise silently shadow it, since it's spread after
            // listeners and JSX props are last-write-wins.
            const dragKeyDown = listeners?.onKeyDown as ((e: React.KeyboardEvent<HTMLButtonElement>) => void) | undefined;
            if (!isFullscreen) dragKeyDown?.(e);
            if (!e.defaultPrevented) handleHeaderControlKeyDown(0)(e);
          }}
        />

        <StatusBadge status={session.status} backgroundActivity={session.backgroundActivity} scheduled={session.scheduled} />

        <PaneIdentityBadge identity={identity} />

        {session.status !== "idle" && (
          <span className="text-micro font-mono uppercase tracking-[0.12em] text-muted-foreground select-none">
            {session.status}
          </span>
        )}

        {/* Drops on "exited" too, so a launch failure before the ready marker doesn't get stuck showing "starting". */}
        {(session.kind === "agent" || session.kind === "terminal") &&
          !session.shellReady &&
          session.status !== "exited" && <SessionStartingBadge remote={!!remoteHost} />}

        {editing ? (
          <input
            id={`session-label-${session.sessionId}`}
            aria-label="Session name"
            ref={editingInputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              const trimmed = draft.trim();
              onRename?.(trimmed === defaultLabel ? "" : trimmed);
              setEditing(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.currentTarget.blur(); }
              if (e.key === "Escape") { setEditing(false); }
              e.stopPropagation();
            }}
            className="w-16 bg-transparent font-mono text-micro font-medium tracking-wider outline-none"
            style={{ color: isActive ? "var(--primary)" : undefined }}
          />
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="group flex items-center select-none font-mono text-micro font-medium tracking-wider cursor-text"
                style={{ color: isActive ? "var(--primary)" : undefined }}
                onDoubleClick={() => { setDraft(label); setEditing(true); }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    // A button's default Enter activation fires a synthetic
                    // click, which would bubble to the pane wrapper's onClick
                    // (focus-this-pane) — suppress it so entering rename mode
                    // doesn't also trigger a pane-focus/refocus race that
                    // steals focus back off the input that's about to mount.
                    e.preventDefault();
                    e.stopPropagation();
                    setDraft(label);
                    setEditing(true);
                  }
                }}
              >
                {label}
                <Pencil className="size-2.5 ml-0.5 opacity-0 group-hover:opacity-40" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Double-click (or Enter) to rename</TooltipContent>
          </Tooltip>
        )}

        {/* Split right and split down are the same action in a different
            direction, so both stay always-visible at the same interaction
            level; only the less-frequent actions live in the overflow menu
            below so the always-visible cluster stays small as a pane resizes. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <IconButton
              icon={SplitSquareHorizontal}
              label="Split right"
              size="sm"
              onClick={(e) => { e.stopPropagation(); onSplit("horizontal"); }}
              className="ml-auto"
              {...rovingTabProps(1)}
            />
          </TooltipTrigger>
          <TooltipContent>Split right</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <IconButton
              icon={SplitSquareVertical}
              label="Split down"
              size="sm"
              onClick={(e) => { e.stopPropagation(); onSplit("vertical"); }}
              {...rovingTabProps(2)}
            />
          </TooltipTrigger>
          <TooltipContent>Split down</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <IconButton
              icon={isFullscreen ? Minimize2 : Maximize2}
              label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              size="sm"
              onClick={(e) => { e.stopPropagation(); onToggleFullscreen(); }}
              {...rovingTabProps(3)}
            />
          </TooltipTrigger>
          <TooltipContent>{isFullscreen ? "Exit fullscreen" : "Fullscreen"}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <IconButton
              icon={X}
              label="Close session"
              size="sm"
              onClick={(e) => { e.stopPropagation(); requestClose(session.status, onClose); }}
              className="hover:bg-destructive/15 hover:text-destructive"
              {...rovingTabProps(4)}
            />
          </TooltipTrigger>
          <TooltipContent>Close session</TooltipContent>
        </Tooltip>
        <div className="w-px h-3 bg-border/40 mx-0.5 shrink-0" />

        <Popover open={overflowOpen} onOpenChange={setOverflowOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <IconButton
                  icon={MoreHorizontal}
                  label="More actions"
                  size="sm"
                  onClick={(e) => e.stopPropagation()}
                  {...rovingTabProps(5)}
                />
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent>More actions</TooltipContent>
          </Tooltip>
          <PopoverContent onClick={(e) => e.stopPropagation()} className="w-44 p-1" align="end">
            {session.kind !== "file" && (
              <>
                <OverflowMenuItem
                  icon={RotateCcw}
                  label="Reset session"
                  onClick={() => { setOverflowOpen(false); void confirmReset({ title: "Reset session?", description: "The running process will be killed and the pane cleared.", confirmLabel: "Reset", destructive: true }).then((ok) => { if (ok) onReset(); }); }}
                />
                <OverflowMenuItem
                  icon={Download}
                  label="Export transcript"
                  onClick={() => { setOverflowOpen(false); void handleExport(); }}
                />
              </>
            )}
            <OverflowMenuItem
              icon={session.flagged ? BookmarkCheck : Bookmark}
              label={session.flagged ? "Clear follow-up flag" : "Flag for follow-up"}
              active={session.flagged}
              onClick={() => { setOverflowOpen(false); onFlag?.(!session.flagged); }}
            />
            <OverflowMenuItem
              icon={session.muted ? BellOff : Bell}
              label={session.muted ? "Unmute notifications" : "Mute notifications"}
              active={session.muted}
              onClick={() => { setOverflowOpen(false); onMute?.(!session.muted); }}
            />
            <Popover
              open={noteOpen}
              onOpenChange={(open) => {
                // Note: intentionally does NOT close the overflow menu — its
                // PopoverContent is this popover's parent in the tree, so
                // closing it here would unmount the note editor before it
                // could open.
                setNoteOpen(open);
                if (open) setNoteDraft(session.handoffNote ?? "");
              }}
            >
              <PopoverTrigger asChild>
                <OverflowMenuItem
                  icon={StickyNote}
                  label={session.handoffNote ? "Edit handoff note" : "Add handoff note"}
                  active={!!session.handoffNote}
                />
              </PopoverTrigger>
              <PopoverContent onClick={(e) => e.stopPropagation()} className="w-64" align="end">
                <label
                  htmlFor={`handoff-note-${session.sessionId}`}
                  className="font-mono text-micro tracking-wider text-muted-foreground uppercase"
                >
                  Handoff note
                </label>
                {/* eslint-disable-next-line jsx-a11y/control-has-associated-label -- labelled via the sibling <label htmlFor>/id pair above; the rule only recognizes nested/aria-label associations */}
                <textarea
                  id={`handoff-note-${session.sessionId}`}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  rows={3}
                  placeholder="What's left, what to watch for…"
                  className="w-full resize-none rounded-md border border-border/40 bg-background p-1.5 text-xs outline-none focus:border-border"
                />
                <button
                  type="button"
                  onClick={handleSaveNote}
                  className="self-end rounded-md border border-border/40 px-2 py-0.5 text-micro font-medium transition-colors hover:bg-surface-1"
                >
                  Save
                </button>
              </PopoverContent>
            </Popover>
          </PopoverContent>
        </Popover>
      </div>

      <HandoffNoteBanner
        note={noteDismissed ? undefined : session.handoffNote}
        onDismiss={() => setNoteDismissed(true)}
      />

      <div className="flex min-h-0 flex-1 flex-col bg-background">
        {chatCapable && (
          <PaneTabRail
            tabs={[
              { id: "terminal", label: "Terminal", icon: SquareTerminal },
              { id: "chat", label: "Chat", icon: MessageSquare },
            ]}
            activeTab={paneMode}
            onSelect={(tab) => {
              // Only one live process per session (see the chat-session-mode
              // design note) — Terminal's own pty and chat_start's subprocess
              // must never run concurrently against the same claudeSessionId,
              // or the two transports fork the conversation. Explicitly
              // killing here (rather than relying on Terminal's unmount,
              // which the layout-tree "still mounted, just backgrounded"
              // check would treat as a pane-background, NOT a real kill) is
              // what makes entering Chat actually stop the terminal's TUI.
              // Re-entering Terminal remounts it fresh below; chat's own
              // subprocess is killed by useChatSession's effect cleanup the
              // same way once `enabled` flips false.
              if (tab === "chat" && paneMode === "terminal") tauriTransport.kill(ptyId);
              setPaneMode(tab as "terminal" | "chat");
              setChatTabActive(workspaceId, session.sessionId, tab === "chat");
            }}
          />
        )}
        <div className="relative min-h-0 flex-1 p-0.5">
          {/* Permission gate — absolute overlay so toggling it never resizes
              the terminal (a height change would trigger fit() and jump the
              viewport). Scoped to THIS content region (below the header and,
              for a chat-capable pane, below PaneTabRail too) rather than the
              whole pane — anchoring it to the pane root instead used to sit
              the banner right on top of the tab rail's buttons even while
              still in Terminal mode, blocking the click to switch tabs
              (reported live 2026-09-09). Terminal-only: session.status
              "blocked" is a PTY/tool-permission concept chat mode doesn't use
              (its own gating is the per-turn plan mode + "Approve & run"
              banner, in-flow inside ChatComposer, not a floating overlay). */}
          {permissionGateVisible && paneMode === "terminal" && (
            <PermissionGate
              ptyId={ptyId}
              toolName={pendingTool?.toolName}
              toolTarget={pendingTool?.toolTarget}
              isActive={isActive}
              getScreen={() => termRef.current?.getVisibleScreen() ?? ""}
              onResolved={() => setPermissionDismissed(true)}
            />
          )}
          {session.kind === "file" ? (
            <CodeViewer
              sessionId={session.sessionId}
              filename={session.name ?? ""}
              path={session.filePath ?? ""}
              folder={workspaceFolder}
              remoteHost={remoteHost}
              hideHeader
              onClose={() => requestClose(session.status, onClose)}
              onWikilinkClick={
                workspaceFolder
                  ? (relPath) => {
                      const resolved = resolveWikilinkPath(workspaceFolder, relPath);
                      if (resolved) openFile(workspaceId, resolved);
                    }
                  : undefined
              }
            />
          ) : chatCapable && paneMode === "chat" ? (
            <div className="flex h-full min-h-0 flex-col">
              <ChatStatusStrip
                projectName={workspaceFolder ? basename(workspaceFolder) : "workspace"}
                model={chatModel ?? chatActiveModel ?? undefined}
                extraArgs={chatExtraArgs}
                onModelChange={setChatModelOverride}
                onModeChange={setChatModeOverride}
                gitInfo={chatGitInfo}
                usage={chatUsage}
                debugConsole={chatDebugConsole}
                onDebugConsoleChange={setChatDebugConsole}
              />
              <ChatThread sessionId={session.sessionId} working={chatWorking} />
              <ChatComposer
                onSend={sendChat}
                disabled={chatWorking}
                awaitingApproval={chatAwaitingApproval}
                onApprove={approveChat}
                working={chatWorking}
                onStop={stopChat}
                folder={workspaceFolder}
              />
            </div>
          ) : (
            <Terminal
              ref={termRef}
              sessionId={session.sessionId}
              ptyId={ptyId}
              kind={session.kind}
              scrollbackId={session.scrollbackId}
              workspaceId={workspaceId}
              command={command}
              args={args}
              cwd={cwd}
              env={env}
              stdin={stdin}
              agentId={agentId}
              label={label}
              remoteHost={remoteHost}
              statusPath={statusPath}
              rootPidPath={rootPidPath}
              accountId={accountId}
              agentSessionStarted={session.agentSessionStarted}
              fontSize={fontSize}
              visible={visible}
              onExit={onExit}
              onEvent={handleEvent}
              onShortcut={onShortcut}
              onTitle={onTitleDetected}
              onCwdChange={onCwdChange}
              onShellReady={onShellReady}
              onFirstSubmit={onFirstSubmit}
            />
          )}
        </div>
      </div>

      {resetConfirmDialogJsx}
      {closeConfirmDialogJsx}
    </div>
  );
},
(prev, next) =>
  prev.session === next.session &&
  prev.isActive === next.isActive &&
  prev.isFullscreen === next.isFullscreen &&
  prev.hidden === next.hidden &&
  prev.visible === next.visible &&
  prev.ptyId === next.ptyId &&
  prev.command === next.command &&
  prev.env === next.env &&
  prev.agentId === next.agentId &&
  prev.remoteHost === next.remoteHost &&
  prev.statusPath === next.statusPath &&
  prev.rootPidPath === next.rootPidPath &&
  prev.accountId === next.accountId &&
  prev.fontSize === next.fontSize,
);

SessionPane.displayName = "SessionPane";
