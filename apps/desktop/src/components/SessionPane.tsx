import { useDraggable, useDroppable, useDndContext } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Download, X, RotateCcw, Maximize2, Minimize2, SplitSquareHorizontal, SplitSquareVertical, Bookmark, BookmarkCheck, Bell, BellOff, Pencil, StickyNote } from "lucide-react";
import { useEffect, useRef, memo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { cn } from "@/lib/utils";
import { FLAGGED_COLOR } from "@/lib/flagColors";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Terminal, type TerminalHandle } from "@/components/Terminal";
import { CodeViewer } from "@/components/organisms/CodeViewer";
import { StatusDot } from "@/components/atoms/StatusDot";
import { PaneIdentityBadge } from "@/components/atoms/PaneIdentityBadge";
import { PaneDropZone } from "@/components/atoms/PaneDropZone";
import { derivePaneIdentity } from "@/lib/paneIdentity";
import { ControlHandoffBar } from "@/components/organisms/ControlHandoffBar";
import { HandoffNoteBanner } from "@/components/molecules/HandoffNoteBanner";
import { useConfirm } from "@/lib/useConfirm";
import { useConfirmedPaneClose } from "@/lib/useConfirmedPaneClose";
import { computeDropZone } from "@/lib/dropZone";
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

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteDismissed, setNoteDismissed] = useState(false);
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

  const handleFlag = (e: React.MouseEvent) => {
    e.stopPropagation();
    onFlag?.(!session.flagged);
  };

  const handleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    onMute?.(!session.muted);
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
      ? { color: "var(--amber)", glow: "var(--amber-glow)" }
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
          style={{ background: "var(--amber)", boxShadow: "0 0 8px var(--amber-glow)" }}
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

      {/* Header */}
      <div
        className={cn(
          "flex h-7 shrink-0 items-center gap-1 px-1.5",
          isActive ? "bg-muted/50" : "bg-muted/15",
        )}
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
            style={{ color: isActive ? "var(--amber)" : undefined }}
          />
        ) : (
          <span
            className="group flex items-center select-none font-mono text-[10px] font-medium tracking-wider cursor-text"
            style={{ color: isActive ? "var(--amber)" : undefined }}
            onDoubleClick={() => { setDraft(label); setEditing(true); }}
            title="Double-click to rename"
          >
            {label}
            <Pencil className="size-2.5 ml-0.5 opacity-0 group-hover:opacity-40" />
          </span>
        )}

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
          onClick={(e) => { e.stopPropagation(); onSplit("vertical"); }}
          className="rounded p-0.5 text-muted-foreground/25 transition-colors hover:bg-muted/60 hover:text-foreground"
          tabIndex={-1}
          title="Split down"
        >
          <SplitSquareVertical className="size-3" />
        </button>
        <div className="w-px h-3 bg-border/40 mx-0.5 shrink-0" />
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onToggleFullscreen(); }}
          className="rounded p-0.5 text-muted-foreground/25 transition-colors hover:bg-muted/60 hover:text-foreground"
          tabIndex={-1}
          title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
        >
          {isFullscreen ? <Minimize2 className="size-3" /> : <Maximize2 className="size-3" />}
        </button>
        <div className="w-px h-3 bg-border/40 mx-0.5 shrink-0" />
        {session.kind !== "preview" && session.kind !== "file" && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); void confirmReset({ title: "Reset session?", description: "The running process will be killed and the pane cleared.", confirmLabel: "Reset", destructive: true }).then((ok) => { if (ok) onReset(); }); }}
            className="rounded p-0.5 text-muted-foreground/25 transition-colors hover:bg-muted/60 hover:text-foreground"
            tabIndex={-1}
            title="Reset session"
          >
            <RotateCcw className="size-3" />
          </button>
        )}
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
        {session.kind !== "preview" && session.kind !== "file" && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); void handleExport(); }}
            className="rounded p-0.5 text-muted-foreground/25 transition-colors hover:bg-muted/60 hover:text-foreground"
            tabIndex={-1}
            title="Export transcript"
          >
            <Download className="size-3" />
          </button>
        )}
        <button
          type="button"
          onClick={handleFlag}
          className={cn(
            "rounded p-0.5 transition-colors hover:bg-muted/60",
            session.flagged
              ? `${FLAGGED_COLOR} hover:text-sky-300`
              : "text-muted-foreground/50 hover:text-foreground",
          )}
          tabIndex={-1}
          title={session.flagged ? "Clear follow-up flag" : "Flag for follow-up"}
        >
          {session.flagged ? <BookmarkCheck className="size-3" /> : <Bookmark className="size-3" />}
        </button>

        <button
          type="button"
          onClick={handleMute}
          className={cn(
            "rounded p-0.5 transition-colors hover:bg-muted/60",
            session.muted
              ? `${FLAGGED_COLOR} hover:text-sky-300`
              : "text-muted-foreground/50 hover:text-foreground",
          )}
          tabIndex={-1}
          title={session.muted ? "Unmute notifications" : "Mute notifications"}
        >
          {session.muted ? <BellOff className="size-3" /> : <Bell className="size-3" />}
        </button>

        <Popover
          open={noteOpen}
          onOpenChange={(open) => {
            setNoteOpen(open);
            if (open) setNoteDraft(session.handoffNote ?? "");
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "rounded p-0.5 transition-colors hover:bg-muted/60",
                session.handoffNote
                  ? `${FLAGGED_COLOR} hover:text-sky-300`
                  : "text-muted-foreground/50 hover:text-foreground",
              )}
              tabIndex={-1}
              title={session.handoffNote ? "Edit handoff note" : "Add handoff note"}
            >
              <StickyNote className="size-3" />
            </button>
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
      </div>

      {/* Waiting-for-input banner — absolute overlay so toggling it never resizes
          the terminal (a height change would trigger fit() and jump the viewport). */}
      {session.status === "blocked" && (
        <div
          className="pointer-events-none absolute inset-x-0 top-7 z-20 flex items-center gap-1.5 px-2 py-1 font-mono text-[9px] tracking-widest"
          style={{
            borderBottom: "1px solid color-mix(in srgb, var(--amber) 45%, transparent)",
            background: "color-mix(in srgb, var(--amber) 22%, #0a0a0a)",
            color: "var(--amber)",
          }}
        >
          <span
            className="inline-block size-1.5 shrink-0 rounded-full pulse-running"
            style={{ backgroundColor: "var(--amber)", boxShadow: "0 0 4px var(--amber-glow)" }}
          />
          WAITING FOR INPUT
        </div>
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
          workspaceId={workspaceId}
          url={session.previewUrl ?? null}
          detectedUrl={previewDetectedUrl ?? null}
          visible={visible}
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
              onEvent={onEvent}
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
