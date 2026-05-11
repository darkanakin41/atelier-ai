import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Terminal } from "@/components/Terminal";
import type { Session } from "@/store/workspaces";

type Props = {
  session: Session;
  index: number;
  isActive: boolean;
  workspaceId: string;
  command: string;
  args: string[];
  cwd?: string;
  onFocus: () => void;
  onClose: () => void;
  onExit: () => void;
  onShortcut: (e: KeyboardEvent) => boolean;
};

export function SessionPane({
  session,
  index,
  isActive,
  command,
  args,
  cwd,
  onFocus,
  onClose,
  onExit,
  onShortcut,
}: Props) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: session.sessionId });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      onClick={onFocus}
      className={cn(
        "flex min-w-0 flex-1 flex-col overflow-hidden rounded-md border",
        isActive ? "border-ring/60" : "border-border/40",
        isDragging && "opacity-50",
      )}
    >
      {/* pane header */}
      <div
        className={cn(
          "flex h-7 shrink-0 items-center gap-1 px-1.5",
          isActive ? "bg-muted/60" : "bg-muted/20",
        )}
      >
        <button
          type="button"
          className="cursor-grab touch-none text-muted-foreground/50 hover:text-muted-foreground active:cursor-grabbing"
          {...attributes}
          {...listeners}
          tabIndex={-1}
        >
          <GripVertical className="size-3.5" />
        </button>

        <span className="flex-1 select-none font-mono text-xs text-muted-foreground">
          #{index + 1}
          {session.status === "exited" && (
            <span className="ml-1.5 text-muted-foreground/50">[exited]</span>
          )}
        </span>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          className="rounded p-0.5 text-muted-foreground/50 hover:bg-destructive/20 hover:text-destructive"
          tabIndex={-1}
          title="Close session"
        >
          <X className="size-3" />
        </button>
      </div>

      {/* terminal */}
      <div className="min-h-0 flex-1 bg-[#0a0a0a] p-1">
        <Terminal
          sessionId={session.sessionId}
          command={command}
          args={args}
          cwd={cwd}
          onExit={onExit}
          onShortcut={onShortcut}
        />
      </div>
    </div>
  );
}
