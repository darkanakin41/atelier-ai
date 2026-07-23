import { useDraggable, useDroppable, useDndContext } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Download, X, RotateCcw, Maximize2, Minimize2, SplitSquareHorizontal, SplitSquareVertical, Bookmark, BookmarkCheck, Bell, BellOff, Pencil, StickyNote, MoreHorizontal } from "lucide-react";
import { useEffect, useRef, memo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Terminal, type TerminalHandle } from "@/components/Terminal";
import { CodeViewer } from "@/components/organisms/CodeViewer";
import { PermissionGate } from "@/components/organisms/PermissionGate";
import { StatusDot } from "@/components/atoms/StatusDot";
import { PaneIdentityBadge } from "@/components/atoms/PaneIdentityBadge";
import { PaneDropZone } from "@/components/atoms/PaneDropZone";
import { derivePaneIdentity } from "@/lib/paneIdentity";
import { ControlHandoffBar } from "@/components/organisms/ControlHandoffBar";
import { HandoffNoteBanner } from "@/components/molecules/HandoffNoteBanner";
import { OverflowMenuItem } from "@/components/molecules/OverflowMenuItem";
import { useConfirm } from "@/lib/useConfirm";
import { useConfirmedPaneClose } from "@/lib/useConfirmedPaneClose";
import { computeDropZone } from "@/lib/dropZone";
import { FILE_DRAG_MIME, extractDroppedFilePath, quotePathForShell } from "@/lib/terminalInput";
import { useState } from "react";
import type { Session, SplitDirection } from "@/store/workspaces";
import type { SessionEvent } from "@/lib/sessionStatus";
import type { AgentId } from "@/lib/agents";
import type { ControlState } from "@/lib/usePtyWatch";
import { useMachine } from "@/store/machine";
import { useBackend } from "@/store/backend";
import { useWorkspaces } from "@/store/workspaces";
import { PreviewPaneBody } from "@/components/organisms/PreviewPaneBody";
import { resolveWikilinkPath } from "@/lib/wikilinks";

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
  agentId: AgentId;
  remoteHost?: string;
  statusPath?: string;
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
  agentId,
  remoteHost,
  statusPath,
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

  const [fileDragOver, setFileDragOver] = useState(false);
  // dragenter/dragleave bubble from child elements as the cursor crosses them;
  // a depth counter keeps the overlay stable until the drag truly leaves the pane.
  const fileDragDepth = useRef(0);

  const [editing, setEditing] = useState(false);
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
  const [controlState, setControlState] = useState<ControlState | null>(null);
  const [controlBusy, setControlBusy] = useState(false);
  const myMachineId = useMachine((s) => s.machineId);
  const backendClient = useBackend((s) => s.client);
  const openPreviewPane = useWorkspaces((s) => s.openPreviewPane);
  const previewDetectedUrl = useWorkspaces((s) => s.previewDetections[workspaceId]);
  const workspaceFolder = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.folder);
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
    await invoke("write_text_file", { path, content });
  };

  const isFileDrag = (e: React.DragEvent) => e.dataTransfer.types.includes(FILE_DRAG_MIME);

  const handleFileDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };

  const handleFileDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(e)) return;
    fileDragDepth.current += 1;
    setFileDragOver(true);
  };

  const handleFileDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(e)) return;
    fileDragDepth.current -= 1;
    if (fileDragDepth.current <= 0) {
      fileDragDepth.current = 0;
      setFileDragOver(false);
    }
  };

  const handleFileDrop = (e: React.DragEvent<HTMLDivElement>) => {
    const path = extractDroppedFilePath(e.dataTransfer);
    fileDragDepth.current = 0;
    setFileDragOver(false);
    if (!path) return;
    e.preventDefault();
    termRef.current?.insertText(quotePathForShell(path));
  };

  const handleSaveNote = () => {
    onSetHandoffNote?.(noteDraft);
    setNoteOpen(false);
  };

  const changeControl = async (targetMachineId: string | null | undefined) => {
    if (!session.watchSessionId || !targetMachineId) return;
    setControlBusy(true);
    try {
      await backendClient.takeControl(session.watchSessionId, targetMachineId);
    } catch {
      // best-effort — a controlChanged/controlDenied frame over the watch
      // socket is the source of truth for whether this actually took effect.
    } finally {
      setControlBusy(false);
    }
  };

  // "Release control" reuses take-control naming the session's owner — there
  // is no separate release endpoint.
  const handleTakeControl = () => changeControl(myMachineId);
  const handleReleaseControl = () => changeControl(controlState?.ownerMachineId);

  const defaultLabel =
    session.kind === "terminal"
      ? "SHELL"
      : session.kind === "watch"
        ? "WATCH"
        : session.kind === "script"
          ? "TOOL"
          : session.kind === "log"
            ? "LOG"
            : session.kind === "preview"
              ? "PREVIEW"
              : session.kind === "file"
                ? "FILE"
                : `#${String(index + 1).padStart(2, "0")}`;
  const label = session.name ?? defaultLabel;

  const identity = derivePaneIdentity(session.linkedTicket?.key, session.liveCwd);

  const ring =
    session.status === "blocked"
      ? { color: "var(--primary)", glow: "var(--primary-glow)" }
      : session.status === "done"
      ? { color: "var(--sky)", glow: "var(--sky-glow)" }
      : null;

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        ...(ring ? { boxShadow: `inset 0 0 0 1px ${ring.color}, 0 0 8px ${ring.glow}` } : {}),
      }}
      data-status-ring={ring ? session.status : undefined}
      onClick={onFocus}
      onDragOver={handleFileDragOver}
      onDragEnter={handleFileDragEnter}
      onDragLeave={handleFileDragLeave}
      onDrop={handleFileDrop}
      className={cn(
        "min-w-0 flex-1 flex-col overflow-hidden rounded border transition-colors",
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
          doesn't compete with the status ring/dot conventions. */}
      {identity && (
        <div
          className="absolute inset-y-0 left-0 z-10 w-[3px]"
          style={{ backgroundColor: identity.color }}
        />
      )}

      {dropZone && <PaneDropZone zone={dropZone} />}
      {fileDragOver && <PaneDropZone zone="center" />}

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
        <button
          type="button"
          className={cn(
            "touch-none text-muted-foreground/25 hover:text-muted-foreground/60",
            isFullscreen ? "cursor-default" : "cursor-grab active:cursor-grabbing",
          )}
          {...(!isFullscreen ? attributes : {})}
          {...(!isFullscreen ? listeners : {})}
          tabIndex={-1}
        >
          <GripVertical className="size-3" />
        </button>

        <StatusDot status={session.status} />

        <PaneIdentityBadge
          identity={identity}
          onClick={
            session.linkedTicket
              ? () => void openUrl(session.linkedTicket!.url)
              : undefined
          }
          title={session.linkedTicket ? `Open ${session.linkedTicket.key}` : undefined}
        />

        {session.status !== "idle" && (
          <span className="text-[10px] font-mono uppercase tracking-[0.12em] text-muted-foreground/60 select-none">
            {session.status}
          </span>
        )}

        {editing ? (
          <input
            id={`session-label-${session.sessionId}`}
            aria-label="Session name"
            autoFocus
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
            className="w-16 bg-transparent font-mono text-[10px] font-medium tracking-wider outline-none"
            style={{ color: isActive ? "var(--primary)" : undefined }}
          />
        ) : (
          <span
            className="group flex items-center select-none font-mono text-[10px] font-medium tracking-wider cursor-text"
            style={{ color: isActive ? "var(--primary)" : undefined }}
            onDoubleClick={() => { setDraft(label); setEditing(true); }}
            title="Double-click to rename"
          >
            {label}
            <Pencil className="size-2.5 ml-0.5 opacity-0 group-hover:opacity-40" />
          </span>
        )}

        {/* Only the 3 actions used mid-flow stay always-visible; everything
            else lives in the overflow menu below so the header never
            reflows as a pane resizes. */}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onSplit("horizontal"); }}
          className="ml-auto rounded p-0.5 text-muted-foreground/25 transition-colors hover:bg-muted/60 hover:text-foreground"
          tabIndex={-1}
          title="Split right"
        >
          <SplitSquareHorizontal className="size-3" />
        </button>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onToggleFullscreen(); }}
          className="rounded p-0.5 text-muted-foreground/25 transition-colors hover:bg-muted/60 hover:text-foreground"
          tabIndex={-1}
          title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
        >
          {isFullscreen ? <Minimize2 className="size-3" /> : <Maximize2 className="size-3" />}
        </button>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); requestClose(session.status, onClose); }}
          className="rounded p-0.5 text-muted-foreground/25 transition-colors hover:bg-destructive/15 hover:text-destructive/60"
          tabIndex={-1}
          title="Close session"
        >
          <X className="size-3" />
        </button>
        <div className="w-px h-3 bg-border/40 mx-0.5 shrink-0" />

        <Popover open={overflowOpen} onOpenChange={setOverflowOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              onClick={(e) => e.stopPropagation()}
              className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground/25 transition-colors hover:bg-muted/60 hover:text-foreground"
              tabIndex={-1}
              title="More actions"
            >
              <MoreHorizontal className="size-3" />
            </button>
          </PopoverTrigger>
          <PopoverContent onClick={(e) => e.stopPropagation()} className="w-44 p-1" align="end">
            <OverflowMenuItem
              icon={SplitSquareVertical}
              label="Split down"
              onClick={() => { setOverflowOpen(false); onSplit("vertical"); }}
            />
            {session.kind !== "preview" && session.kind !== "file" && (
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
                  className="font-mono text-[10px] tracking-wider text-muted-foreground/70 uppercase"
                >
                  Handoff note
                </label>
                <textarea
                  id={`handoff-note-${session.sessionId}`}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  rows={3}
                  placeholder="What's left, what to watch for…"
                  className="w-full resize-none rounded border border-border/40 bg-background p-1.5 text-xs outline-none focus:border-border"
                />
                <button
                  type="button"
                  onClick={handleSaveNote}
                  className="self-end rounded border border-border/40 px-2 py-0.5 text-[10px] font-medium transition-colors hover:bg-muted/60"
                >
                  Save
                </button>
              </PopoverContent>
            </Popover>
          </PopoverContent>
        </Popover>
      </div>

      {/* Permission gate — absolute overlay so toggling it never resizes the
          terminal (a height change would trigger fit() and jump the viewport). */}
      {session.status === "blocked" && !permissionDismissed && (
        <PermissionGate
          ptyId={ptyId}
          toolName={pendingTool?.toolName}
          toolTarget={pendingTool?.toolTarget}
          getScreen={() => termRef.current?.getVisibleScreen() ?? ""}
          onResolved={() => setPermissionDismissed(true)}
        />
      )}

      {session.kind === "watch" && controlState && (
        <ControlHandoffBar
          isController={controlState.isController}
          canTakeControl={!!myMachineId}
          busy={controlBusy}
          onTakeControl={() => void handleTakeControl()}
          onReleaseControl={() => void handleReleaseControl()}
        />
      )}

      <HandoffNoteBanner
        note={noteDismissed ? undefined : session.handoffNote}
        onDismiss={() => setNoteDismissed(true)}
      />

      {session.kind === "preview" ? (
        <PreviewPaneBody
          paneId={session.sessionId}
          workspaceId={workspaceId}
          url={session.previewUrl ?? null}
          detectedUrl={previewDetectedUrl ?? null}
          visible={visible}
          remoteHost={remoteHost}
          onOpenUrl={(url) => openPreviewPane(workspaceId, url)}
        />
      ) : (
        <div className="min-h-0 flex-1 bg-[#050811] p-0.5">
          {session.kind === "file" ? (
            <CodeViewer
              filename={session.name ?? ""}
              path={session.filePath ?? ""}
              remoteHost={remoteHost}
              hideHeader
              onWikilinkClick={
                workspaceFolder
                  ? (relPath) => {
                      const resolved = resolveWikilinkPath(workspaceFolder, relPath);
                      if (resolved) openFile(workspaceId, resolved);
                    }
                  : undefined
              }
            />
          ) : (
            <Terminal
              ref={termRef}
              sessionId={session.sessionId}
              ptyId={ptyId}
              kind={session.kind}
              watchSessionId={session.watchSessionId}
              scrollbackId={session.scrollbackId}
              workspaceId={workspaceId}
              command={command}
              args={args}
              cwd={cwd}
              env={env}
              agentId={agentId}
              remoteHost={remoteHost}
              statusPath={statusPath}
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
              onControlChange={setControlState}
              onFirstSubmit={onFirstSubmit}
            />
          )}
        </div>
      )}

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
  prev.accountId === next.accountId &&
  prev.fontSize === next.fontSize,
);

SessionPane.displayName = "SessionPane";
