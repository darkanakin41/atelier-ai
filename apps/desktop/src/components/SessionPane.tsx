import { useDraggable, useDroppable, useDndContext } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Download, X, MessageSquare, RotateCcw, SquareTerminal, Maximize2, Minimize2, SplitSquareHorizontal, SplitSquareVertical, Bookmark, BookmarkCheck, Bell, BellOff, Pencil, StickyNote, MoreHorizontal } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, memo } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { NEEDS_YOU } from "@/lib/blockedSessionLabel";
import { ATTENTION_BUTTON_CLASSES } from "@/lib/attentionButtonClasses";
import { copyText } from "@/lib/terminalClipboard";
import { answerPrompt } from "@/lib/terminalBufferRegistry";
import { attentionAnswers, hasTimeToRead, optionKeystroke } from "@/lib/attentionApproval";
import { isHeldKeyRepeat } from "@/lib/heldKey";
import { scrollUnread } from "@/lib/scrollUnread";
import { toastAnswerRefused } from "@/lib/toastAnswerRefused";
import { attentionOptionFromEvent, withShortcut } from "@/lib/shortcuts";
import { FLAGGED_COLOR } from "@/lib/flagColors";
import { writeTextFile } from "@/lib/localFile";
import { IconButton } from "@/components/atoms/IconButton";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Terminal, type TerminalHandle } from "@/components/Terminal";
import { ChatView } from "@/components/organisms/ChatView";
import { CodeViewer } from "@/components/organisms/CodeViewer";
import { isChatSession } from "@/lib/chat";
import { changeChatSetting } from "@/lib/chatSession";
import { useSettings } from "@/store/settings";
import { StatusBadge } from "@/components/molecules/StatusBadge";
import { PaneIdentityBadge } from "@/components/atoms/PaneIdentityBadge";
import { PaneDropZone } from "@/components/atoms/PaneDropZone";
import { derivePaneIdentity } from "@/lib/paneIdentity";
import { HandoffNoteBanner } from "@/components/molecules/HandoffNoteBanner";
import { PaneExitedBar } from "@/components/molecules/PaneExitedBar";
import { SessionStartingBadge } from "@/components/molecules/SessionStartingBadge";
import { SessionStatsChip } from "@/components/molecules/SessionStatsChip";
import { statsSessionId } from "@/lib/sessionStats";
import { useSessionStatsRefresh } from "@/lib/useSessionStatsRefresh";
import { useSessionStats } from "@/store/sessionStats";
import { useConfirm } from "@/lib/useConfirm";
import { useConfirmedPaneClose } from "@/lib/useConfirmedPaneClose";
import { useElementWidth } from "@/lib/useElementWidth";
import { useOverlayOpen } from "@/lib/useOverlayOpen";
import { computeDropZone } from "@/lib/dropZone";
import { FILE_DRAG_MIME, extractDroppedFilePath, quotePathForShell } from "@/lib/terminalInput";
import { useDragOverlay } from "@/lib/useDragOverlay";
import { useState } from "react";
import type { Session, SplitDirection } from "@/store/workspaces";
import { statusSpokenWord, type SessionEvent } from "@/lib/sessionStatus";
import { defaultSessionLabel } from "@/lib/sessionLabel";
import { agentShortLabel, canChat, type AgentId } from "@/lib/agents";
import { useWorkspaces } from "@/store/workspaces";
import { resolveWikilinkPath } from "@/lib/wikilinks";

// Below this, 24px buttons for every action would leave the title less than about 70px.
const NARROW_HEADER_PX = 240;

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
  claudeConfigDir?: string;
  /** What a new chat sends by itself. A terminal gets it in its command line. */
  firstMessage?: string;
  fontSize?: number;
  onFocus: () => void;
  onClose: () => void;
  onExit: (exitCode: number | undefined, elapsedMs: number) => void;
  onReset: () => void;
  /** Same conversation in a new process: as a chat, or in the agent's terminal UI. */
  onRelaunch?: (chat: boolean) => void;
  onToggleFullscreen: () => void;
  onSplit: (direction: SplitDirection) => void;
  isFullscreen: boolean;
  hidden: boolean;
  visible: boolean;
  /** A review or a page is over the panes. */
  covered: boolean;
  /** False while the pane is only kept alive for a quick return to its workspace. */
  inActiveWorkspace: boolean;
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
  claudeConfigDir,
  firstMessage,
  fontSize,
  onFocus,
  onClose,
  onExit,
  onReset,
  onRelaunch,
  onToggleFullscreen,
  onSplit,
  isFullscreen,
  hidden,
  visible,
  covered,
  inActiveWorkspace,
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
  const [headerRef, headerWidth] = useElementWidth<HTMLDivElement>();
  const narrow = headerWidth !== null && headerWidth < NARROW_HEADER_PX;
  // Roving tabindex across the header's 6 controls (drag handle, split right,
  // split down, fullscreen, close, more actions) so Tab reaches the header as
  // a single stop while Left/Right arrow keys move within it — the header
  // never becomes 6 separate tab stops competing with the embedded terminal.
  const HEADER_CONTROL_COUNT = 6;
  const MORE_ACTIONS_INDEX = 5;
  const headerControlRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const detachedFocusedControlRef = useRef<HTMLButtonElement | null>(null);
  const [rovingHeaderIndex, setRovingHeaderIndex] = useState(0);
  // Stable per-index setters (rather than a fresh closure per render) so React
  // doesn't detach/reattach every header control's ref on every re-render.
  const setHeaderControlRefs = useMemo(
    () =>
      Array.from({ length: HEADER_CONTROL_COUNT }, (_, i) => (el: HTMLButtonElement | null) => {
        // React clears a ref just before it removes the element, which still has the focus then.
        const previous = headerControlRefs.current[i];
        if (!el && previous === document.activeElement) detachedFocusedControlRef.current = previous;
        headerControlRefs.current[i] = el;
      }),
    [],
  );
  const handleHeaderControlKeyDown = (i: number) => (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    // Ctrl+Alt+ArrowRight is the global pane-focus shortcut (useGlobalShortcuts);
    // don't also steal it to move the roving tab stop when a header control has focus.
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    const step = e.key === "ArrowRight" ? 1 : HEADER_CONTROL_COUNT - 1;
    let next = (i + step) % HEADER_CONTROL_COUNT;
    while (!headerControlRefs.current[next]) next = (next + step) % HEADER_CONTROL_COUNT;
    setRovingHeaderIndex(next);
    headerControlRefs.current[next]?.focus();
  };
  // A narrow header moves controls 1 to 3 into its menu, so they can't hold the tab stop.
  const tabStop = narrow && rovingHeaderIndex >= 1 && rovingHeaderIndex <= 3 ? 0 : rovingHeaderIndex;
  // Shared prop triple every header control needs to participate in the
  // roving-tabindex group — spread onto each IconButton.
  const rovingTabProps = (i: number) => ({
    ref: setHeaderControlRefs[i],
    tabIndex: tabStop === i ? 0 : -1,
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
  const [noteOpen, setNoteOpen] = useOverlayOpen(inActiveWorkspace);
  const [moreOpen, setMoreOpen] = useOverlayOpen(inActiveWorkspace);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteDismissed, setNoteDismissed] = useState(false);
  const [cardDismissed, setCardDismissed] = useState(false);
  const noteRequestedRef = useRef(false);
  const noteInteractedOutsideRef = useRef(false);
  const menuInteractedOutsideRef = useRef(false);
  const [moreTooltipOpen, setMoreTooltipOpen] = useState(false);
  const suppressMoreTooltipRef = useRef(false);
  useEffect(() => setNoteDismissed(false), [session.handoffNote]);
  // Not tied to the prompt: closing the card gives rows back to the terminal, so
  // the same prompt can be read again under another id, or be unread for a moment.
  useEffect(() => {
    if (session.status !== "blocked") setCardDismissed(false);
  }, [session.status]);
  const termRef = useRef<TerminalHandle | null>(null);

  const workspaceFolder = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.folder);
  const openFile = useWorkspaces((s) => s.openFile);
  const { confirm: confirmReset, confirmDialogJsx: resetConfirmDialogJsx } = useConfirm(inActiveWorkspace);
  const { requestClose, confirmDialogJsx: closeConfirmDialogJsx } = useConfirmedPaneClose(inActiveWorkspace);

  const handleRelaunch = async () => {
    const busy = session.status === "working" || session.status === "blocked";
    const sure =
      !busy ||
      (await confirmReset({
        title: isChat ? "Open in terminal?" : "Open as chat?",
        description: `${agentShortLabel(agentId)} is working. This stops its current step. The conversation goes on in the new view.`,
        confirmLabel: isChat ? "Open in terminal" : "Open as chat",
      }));
    if (sure) onRelaunch?.(!isChat);
  };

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

  // Focus returning to "More actions" after its menu or the note popover
  // closes would otherwise pop the button's focus-triggered tooltip.
  const focusMoreActionsQuietly = () => {
    suppressMoreTooltipRef.current = true;
    headerControlRefs.current[MORE_ACTIONS_INDEX]?.focus();
    suppressMoreTooltipRef.current = false;
  };

  // A header that becomes narrow removes three buttons, one of which may have the focus.
  useLayoutEffect(() => {
    const detached = detachedFocusedControlRef.current;
    detachedFocusedControlRef.current = null;
    if (detached && !detached.isConnected) focusMoreActionsQuietly();
  });

  const handleSaveNote = () => {
    onSetHandoffNote?.(noteDraft);
    setNoteOpen(false);
  };

  const isChat = isChatSession(session);
  const chatSessions = useSettings((s) => s.chatSessions);
  const canOpenAsChat =
    chatSessions && !isChat && session.kind === "agent" && !!session.claudeSessionId && canChat(agentId, remoteHost);
  const defaultLabel = defaultSessionLabel(session.kind, index);
  const label = session.name ?? defaultLabel;

  const identity = derivePaneIdentity(session.liveCwd);

  const isAttachHoverTarget = useWorkspaces((s) => s.attachHoverPtyId === ptyId);

  const statsId = statsSessionId(session, agentId);
  useSessionStatsRefresh(inActiveWorkspace ? statsId : undefined, remoteHost, session.status, claudeConfigDir);
  const stats = useSessionStats((s) => (statsId ? s.byId[statsId] : undefined));

  const statusRing =
    session.status === "blocked"
      ? { color: "var(--signal-amber)", glow: "var(--signal-amber-glow)" }
      : session.status === "done"
      ? { color: "var(--sky)", glow: "var(--sky-glow)" }
      : null;

  const attention = session.status === "blocked" && !session.attention?.stale ? session.attention : undefined;
  const attentionCommand = attention?.command;
  // Only a prompt that was read to the end can be answered from here.
  const answerableOptions = attention?.complete ? attention.options : [];
  const attentionOptions = answerableOptions.slice(0, 3);
  const answers = attention ? attentionAnswers(attention) : [];
  const commandBoxRef = useRef<HTMLDivElement>(null);
  const commandTextRef = useRef<HTMLElement>(null);
  const promptId = attention?.id;

  // The card takes rows from the terminal, which can push the top of the prompt
  // off screen and make its reading incomplete. If the card then shrank, the rows
  // would come back, the reading would complete, and the two would alternate for
  // ever. So the card never shrinks while the pane stays blocked.
  const cardRef = useRef<HTMLDivElement>(null);
  const tallestCardRef = useRef(0);
  useLayoutEffect(() => {
    if (!attention) tallestCardRef.current = 0;
    if (!cardRef.current) return;
    tallestCardRef.current = Math.max(tallestCardRef.current, cardRef.current.offsetHeight);
    cardRef.current.style.minHeight = `${tallestCardRef.current}px`;
  }, [attention]);

  const promptShownAtRef = useRef(0);
  useLayoutEffect(() => {
    promptShownAtRef.current = performance.now();
  }, [promptId, visible, covered]);

  const answerOption = useCallback(
    async (keystroke: string) => {
      if (!promptId || !hasTimeToRead(promptShownAtRef.current)) return;
      if (commandTextRef.current && commandBoxRef.current && scrollUnread(commandTextRef.current, commandBoxRef.current)) {
        toast("There is more to read", { description: "Read the command to its end, then answer." });
        return;
      }
      const outcome = await answerPrompt(session.sessionId, promptId, keystroke);
      if (outcome !== "sent") toastAnswerRefused(outcome);
      termRef.current?.focus();
    },
    [promptId, session.sessionId],
  );

  // A key that does not answer is still claimed: the program would get ESC and a
  // digit, and ESC can cancel its prompt.
  const answerAttentionFromKey = (event: KeyboardEvent): boolean => {
    const optionNumber = attentionOptionFromEvent(event);
    if (optionNumber === null || !attention) return false;
    if (isHeldKeyRepeat(event)) return true;
    if (optionNumber <= attentionOptions.length) void answerOption(optionKeystroke(optionNumber - 1));
    return true;
  };

  // Covers focus on the pane outside its terminal (e.g. the permission card).
  // The terminal stops the keys it handles from reaching the window, and offers
  // them through onShortcut below instead. Only the focused pane answers, so
  // split panes can't all submit at once.
  useEffect(() => {
    if (!isActive || attentionOptions.length === 0) return;
    const handler = (event: KeyboardEvent) => {
      const wrapper = document.querySelector(`[data-pane-focus-wrapper="${session.sessionId}"]`);
      if (!wrapper?.contains(document.activeElement)) return;
      if (answerAttentionFromKey(event)) event.preventDefault();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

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
        ...(statusRing ? { boxShadow: `inset 0 0 0 1px ${statusRing.color}, 0 0 8px ${statusRing.glow}` } : {}),
        // A dashed outline (not a status-ring colour) so an attach target
        // can't be mistaken for a blocked/done pane.
        ...(isAttachHoverTarget ? { outline: "2px dashed var(--primary)", outlineOffset: "-2px" } : {}),
      }}
      data-status-ring={statusRing ? session.status : undefined}
      data-attach-hover-target={isAttachHoverTarget ? "true" : undefined}
      role="group"
      aria-label={`Pane ${label}, ${statusSpokenWord(session.status)}`}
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
        ref={headerRef}
        className={cn(
          "@container flex h-7 shrink-0 items-center gap-1 pr-1 pl-0.5",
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
            "touch-none hover:bg-transparent",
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

        <StatusBadge status={session.status} exitCode={session.exitCode} backgroundActivity={session.backgroundActivity} scheduled={session.scheduled} />

        <PaneIdentityBadge identity={identity} />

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
            className="min-w-16 max-w-64 flex-1 bg-transparent font-mono text-xs font-medium tracking-wider px-1 focus-ring"
            style={{ color: isActive ? "var(--primary)" : undefined }}
          />
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="group flex min-w-0 items-center select-none font-mono text-xs font-medium tracking-wider cursor-text"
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
                <span className="truncate">{label}</span>
                {!narrow && <Pencil className="size-2.5 ml-0.5 shrink-0 opacity-0 group-hover:opacity-40" />}
              </button>
            </TooltipTrigger>
            <TooltipContent className="flex-col items-start gap-0.5">
              <span className="font-medium break-words">{label}</span>
              <span>Double-click (or Enter) to rename</span>
            </TooltipContent>
          </Tooltip>
        )}

        {stats && <SessionStatsChip stats={stats} working={session.status === "working"} className="hidden @md:inline-flex" />}

        <div className={cn("ml-auto flex shrink-0 items-center", narrow && editing && "hidden")}>
          {/* Split right and split down are the same action in a different
              direction, so both stay at the same interaction level: buttons, or
              menu items in a header too narrow for them. Only the less-frequent
              actions always live in the overflow menu below. */}
          {!narrow && (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <IconButton
                    icon={SplitSquareHorizontal}
                    label="Split right"
                    size="sm"
                    onClick={(e) => { e.stopPropagation(); onSplit("horizontal"); }}
                    {...rovingTabProps(1)}
                  />
                </TooltipTrigger>
                <TooltipContent>{withShortcut("Split right", "split-right")}</TooltipContent>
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
                <TooltipContent>{withShortcut("Split down", "split-down")}</TooltipContent>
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
                <TooltipContent>{withShortcut(isFullscreen ? "Exit fullscreen" : "Fullscreen", "fullscreen-pane")}</TooltipContent>
              </Tooltip>
            </>
          )}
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
            <TooltipContent>{withShortcut("Close session", "close-pane")}</TooltipContent>
          </Tooltip>
          {!narrow && <div className="w-px h-3 bg-border/40 mx-0.5 shrink-0" />}

          <Popover open={noteOpen} onOpenChange={setNoteOpen}>
            <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
              <Tooltip
                open={moreTooltipOpen}
                onOpenChange={(open) => setMoreTooltipOpen(open && !suppressMoreTooltipRef.current)}
              >
                <PopoverAnchor asChild>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <IconButton
                        icon={MoreHorizontal}
                        label="More actions"
                        size="sm"
                        onClick={(e) => e.stopPropagation()}
                        {...rovingTabProps(MORE_ACTIONS_INDEX)}
                      />
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                </PopoverAnchor>
                <TooltipContent>More actions</TooltipContent>
              </Tooltip>
              <DropdownMenuContent
                onClick={(e) => e.stopPropagation()}
                // The handoff-note popover anchors to the trigger; returning
                // focus there after the menu closes would count as a focus-outside
                // and dismiss the popover the instant it opens.
                // Mirrors Radix's own guard (which preventDefault disables): the
                // modal menu blocks outside left-clicks, but a right/ctrl-click
                // opens another context menu that should keep focus.
                onInteractOutside={(e) => {
                  const original = e.detail.originalEvent;
                  if ("button" in original && (original.button === 2 || (original.button === 0 && original.ctrlKey))) {
                    menuInteractedOutsideRef.current = true;
                  }
                }}
                onCloseAutoFocus={(e) => {
                  e.preventDefault();
                  if (!noteRequestedRef.current && !menuInteractedOutsideRef.current) focusMoreActionsQuietly();
                  noteRequestedRef.current = false;
                  menuInteractedOutsideRef.current = false;
                }}
                className="w-44"
                align="end"
              >
                {narrow && (
                  <>
                    <DropdownMenuItem onSelect={() => onSplit("horizontal")}>
                      <SplitSquareHorizontal className="size-3" />
                      Split right
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => onSplit("vertical")}>
                      <SplitSquareVertical className="size-3" />
                      Split down
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={onToggleFullscreen}>
                      {isFullscreen ? <Minimize2 className="size-3" /> : <Maximize2 className="size-3" />}
                      {isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                    </DropdownMenuItem>
                  </>
                )}
                {(isChat || canOpenAsChat) && (
                  <DropdownMenuItem onSelect={() => void handleRelaunch()}>
                    {isChat ? <SquareTerminal className="size-3" /> : <MessageSquare className="size-3" />}
                    {isChat ? "Open in terminal" : "Open as chat"}
                  </DropdownMenuItem>
                )}
                {session.kind !== "file" && (
                  <>
                    <DropdownMenuItem
                      onSelect={() => void confirmReset({ title: "Reset session?", description: "The running process will be killed and the pane cleared.", confirmLabel: "Reset", destructive: true }).then((ok) => { if (ok) onReset(); })}
                    >
                      <RotateCcw className="size-3" />
                      Reset session
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void handleExport()}>
                      <Download className="size-3" />
                      Export transcript
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuItem
                  className={cn(session.flagged && FLAGGED_COLOR)}
                  onSelect={() => onFlag?.(!session.flagged)}
                >
                  {session.flagged ? <BookmarkCheck className="size-3" /> : <Bookmark className="size-3" />}
                  {session.flagged ? "Clear follow-up flag" : "Flag for follow-up"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className={cn(session.muted && FLAGGED_COLOR)}
                  onSelect={() => onMute?.(!session.muted)}
                >
                  {session.muted ? <Bell className="size-3" /> : <BellOff className="size-3" />}
                  {session.muted ? "Unmute notifications" : "Mute notifications"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className={cn(session.handoffNote && FLAGGED_COLOR)}
                  onSelect={() => {
                    noteRequestedRef.current = true;
                    setNoteDraft(session.handoffNote ?? "");
                    setNoteOpen(true);
                  }}
                >
                  <StickyNote className="size-3" />
                  {session.handoffNote ? "Edit handoff note" : "Add handoff note"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <PopoverContent
              onClick={(e) => e.stopPropagation()}
              onInteractOutside={() => { noteInteractedOutsideRef.current = true; }}
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                if (!noteInteractedOutsideRef.current) focusMoreActionsQuietly();
                noteInteractedOutsideRef.current = false;
              }}
              className="w-64"
              align="end"
            >
              <label
                htmlFor={`handoff-note-${session.sessionId}`}
                className="font-mono text-xs tracking-wider text-muted-foreground uppercase"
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
                className="w-full resize-none rounded-md border border-border/40 bg-background p-1.5 text-xs focus-ring"
              />
              <button
                type="button"
                onClick={handleSaveNote}
                className="self-end rounded-md border border-border/40 px-2 py-0.5 text-xs font-medium transition-colors hover:bg-surface-1"
              >
                Save
              </button>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      <HandoffNoteBanner
        note={noteDismissed ? undefined : session.handoffNote}
        onDismiss={() => setNoteDismissed(true)}
      />

      {session.status === "exited" && session.kind !== "file" && !isChat && (
        <PaneExitedBar exitCode={session.exitCode} onRestart={onReset} onClose={onClose} />
      )}

      <div className="flex min-h-0 flex-1 flex-col bg-background">
        {attention && !cardDismissed && (
          <div
            ref={cardRef}
            role="region"
            aria-label={NEEDS_YOU}
            className="mx-1 mt-1 flex shrink-0 flex-col gap-1.5 rounded-md border border-signal-amber/40 bg-signal-amber/10 px-2 py-1.5"
          >
            <div className="flex items-center gap-1.5">
              <span
                className={cn(
                  ATTENTION_BUTTON_CLASSES,
                  "shrink-0 rounded-sm px-1.5 py-px text-[10px] uppercase tracking-wider",
                )}
              >
                {attention.tool ?? "Permission"}
              </span>
              <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={attention.summary}>
                {attention.summary}
              </span>
              <IconButton
                icon={X}
                label="Dismiss permission details"
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  setCardDismissed(true);
                }}
                className="-my-1 -mr-1"
              />
            </div>
            {attentionCommand && (
              <div
                key={attention.id}
                ref={commandBoxRef}
                className="max-h-24 shrink-0 overflow-y-auto rounded-sm bg-background/60 px-1.5 py-0.5"
              >
                <code
                  ref={commandTextRef}
                  className="block select-text font-mono text-xs break-all whitespace-pre-wrap text-foreground"
                >
                  {attentionCommand}
                </code>
              </div>
            )}
            {!attention.complete && (
              <p className="text-xs text-signal-amber">
                Atelier did not read all of this prompt. Read and answer it in the terminal.
              </p>
            )}
            {answerableOptions.length > 0 && (
              <div className="flex flex-wrap gap-1" role="group" aria-label="Permission choices">
                {answerableOptions.map((option, i) => {
                  const shortcut = i < attentionOptions.length ? `Alt+${i + 1}` : undefined;
                  return (
                    <button
                      // A new button for each prompt, as in AttentionQueue.
                      key={`${promptId}:${i}`}
                      type="button"
                      aria-keyshortcuts={shortcut}
                      aria-label={`${i + 1}. ${option}${shortcut ? ` (${shortcut})` : ""}`}
                      title={option}
                      // A held Enter would click again and again: scroll a long command, then answer it.
                      onKeyDown={(e) => { if (e.key === "Enter" && isHeldKeyRepeat(e.nativeEvent)) e.preventDefault(); }}
                      onClick={(e) => {
                        e.stopPropagation();
                        void answerOption(optionKeystroke(i));
                      }}
                      className={cn(
                        "flex min-h-7 min-w-0 items-center gap-1.5 rounded-md border px-1.5 py-px text-left font-mono text-xs transition-colors",
                        answers[i]?.kind === "deny" &&
                          "border-destructive/50 bg-destructive/10 text-destructive hover:bg-destructive/20",
                        answers[i]?.kind === "allow" &&
                          "border-signal-amber/50 bg-signal-amber/15 text-signal-amber hover:bg-signal-amber/25",
                        !answers[i] &&
                          "border-border text-muted-foreground hover:bg-surface-1 hover:text-foreground",
                      )}
                    >
                      <span className="shrink-0 text-micro text-foreground">{shortcut ?? i + 1}</span>
                      <span className="min-w-0 break-words">{option}</span>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  termRef.current?.focus();
                }}
                className="shrink-0 rounded-md border border-signal-amber/40 px-1.5 py-px font-mono text-xs font-medium text-signal-amber transition-colors hover:bg-signal-amber-glow"
              >
                Focus terminal
              </button>
              {attentionCommand && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    copyText(attentionCommand);
                  }}
                  className="shrink-0 rounded-md border border-signal-amber/40 px-1.5 py-px font-mono text-xs font-medium text-signal-amber transition-colors hover:bg-signal-amber-glow"
                >
                  Copy prompt text
                </button>
              )}
            </div>
          </div>
        )}
        <div className="relative min-h-0 flex-1 p-0.5">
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
          ) : isChat ? (
            <ChatView
              ref={termRef}
              launch={{ session, agentId, cwd: cwd ?? "", host: remoteHost, env, configDir: claudeConfigDir, firstMessage }}
              visible={visible && !covered}
              onShortcut={onShortcut}
              onResume={() => onRelaunch?.(true)}
              onOpenInTerminal={() => void handleRelaunch()}
              onSetting={(setting) => void changeChatSetting(ptyId, setting)}
            />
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
              claudeConfigDir={claudeConfigDir}
              agentSessionStarted={session.agentSessionStarted}
              fontSize={fontSize}
              visible={visible}
              onExit={onExit}
              onEvent={onEvent}
              onShortcut={(e) => onShortcut(e) || answerAttentionFromKey(e)}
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
  prev.covered === next.covered &&
  prev.inActiveWorkspace === next.inActiveWorkspace &&
  prev.ptyId === next.ptyId &&
  prev.command === next.command &&
  prev.env === next.env &&
  prev.agentId === next.agentId &&
  prev.remoteHost === next.remoteHost &&
  prev.statusPath === next.statusPath &&
  prev.rootPidPath === next.rootPidPath &&
  prev.claudeConfigDir === next.claudeConfigDir &&
  prev.fontSize === next.fontSize,
);

SessionPane.displayName = "SessionPane";
