import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Download, X } from "lucide-react";
import { useState, useRef, memo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { cn } from "@/lib/utils";
import { Terminal, type TerminalHandle } from "@/components/Terminal";
import type { Session } from "@/store/workspaces";

type Props = {
  session: Session;
  index: number;
  isActive: boolean;
  workspaceId: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  fontSize?: number;
  onFocus: () => void;
  onClose: () => void;
  onExit: () => void;
  onShortcut: (e: KeyboardEvent) => boolean;
  onRename?: (name: string) => void;
};

export const SessionPane = memo(function SessionPane({
  session,
  index,
  isActive,
  workspaceId,
  command,
  args,
  cwd,
  env,
  fontSize,
  onFocus,
  onClose,
  onExit,
  onShortcut,
  onRename,
}: Props) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: session.sessionId });

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const termRef = useRef<TerminalHandle | null>(null);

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

  const defaultLabel = session.kind === "terminal" ? "SHELL" : `#${String(index + 1).padStart(2, "0")}`;
  const label = session.name ?? defaultLabel;

  const exited = session.status === "exited";

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      onClick={onFocus}
      className={cn(
        "relative flex min-w-0 flex-1 flex-col overflow-hidden rounded border transition-colors",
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

      {/* Header */}
      <div
        className={cn(
          "flex h-7 shrink-0 items-center gap-1 px-1.5",
          isActive ? "bg-muted/50" : "bg-muted/15",
        )}
      >
        <button
          type="button"
          className="cursor-grab touch-none text-muted-foreground/25 hover:text-muted-foreground/60 active:cursor-grabbing"
          {...attributes}
          {...listeners}
          tabIndex={-1}
        >
          <GripVertical className="size-3" />
        </button>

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
            className="select-none font-mono text-[10px] font-medium tracking-wider"
            style={{ color: isActive ? "var(--amber)" : undefined }}
            onDoubleClick={() => { setDraft(label); setEditing(true); }}
            title="Double-click to rename"
          >
            {label}
          </span>
        )}

        {exited && (
          <span className="font-mono text-[9px] tracking-wide text-muted-foreground/30">
            EXITED
          </span>
        )}

        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); void handleExport(); }}
          className="ml-auto rounded p-0.5 text-muted-foreground/25 transition-colors hover:bg-muted/60 hover:text-foreground"
          tabIndex={-1}
          title="Export transcript"
        >
          <Download className="size-3" />
        </button>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onClose(); }}
          className="rounded p-0.5 text-muted-foreground/25 transition-colors hover:bg-destructive/15 hover:text-destructive/60"
          tabIndex={-1}
          title="Close session"
        >
          <X className="size-3" />
        </button>
      </div>

      {/* Terminal */}
      <div className="min-h-0 flex-1 bg-[#050811] p-0.5">
        <Terminal
          ref={termRef}
          sessionId={session.sessionId}
          workspaceId={workspaceId}
          command={command}
          args={args}
          cwd={cwd}
          env={env}
          fontSize={fontSize}
          onExit={onExit}
          onShortcut={onShortcut}
        />
      </div>
    </div>
  );
},
(prev, next) =>
  prev.session === next.session &&
  prev.isActive === next.isActive &&
  prev.command === next.command &&
  prev.env === next.env &&
  prev.fontSize === next.fontSize,
);

SessionPane.displayName = "SessionPane";
