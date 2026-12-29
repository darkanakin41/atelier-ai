import { memo, useState } from "react";
import { Ban, Check, ChevronDown, ChevronRight, X } from "lucide-react";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import type { ChatToolEntry as ToolEntry } from "@/lib/chat";
import { revealHiddenCharacters } from "@/lib/hiddenCharacters";
import { cn } from "@/lib/utils";

const STATES = {
  running: { word: "running", icon: <LoadingSpinner className="size-3" /> },
  done: { word: "done", icon: <Check className="size-3 text-pulse" aria-hidden="true" /> },
  failed: { word: "failed", icon: <X className="size-3 text-destructive" aria-hidden="true" /> },
  stopped: { word: "stopped", icon: <Ban className="size-3 text-subtle-foreground" aria-hidden="true" /> },
};

export const ChatToolEntry = memo(function ChatToolEntry({ entry }: { entry: ToolEntry }) {
  const [open, setOpen] = useState(false);
  const { word, icon } = STATES[entry.state];
  const Chevron = open ? ChevronDown : ChevronRight;
  const firstLine = entry.summary || entry.detail.split("\n", 1)[0];
  return (
    <div className={cn("rounded-md border border-border/60 bg-muted/20 text-xs", entry.subagent && "ml-4")}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-7 w-full items-center gap-2 px-2 text-left focus-ring"
      >
        <Chevron className="size-3 shrink-0 text-subtle-foreground" aria-hidden="true" />
        <span className="shrink-0 font-mono font-medium text-foreground">{entry.tool}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{firstLine}</span>
        {entry.subagent && <span className="shrink-0 text-subtle-foreground">subagent</span>}
        <span className="shrink-0">{icon}</span>
        <span className="sr-only">{word}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-1 border-t border-border/60 p-2 font-mono select-text">
          <pre className="max-h-64 overflow-auto break-words whitespace-pre-wrap text-foreground">{revealHiddenCharacters(entry.detail)}</pre>
          {entry.output && (
            <pre className="max-h-64 overflow-auto border-t border-border/40 pt-1 break-words whitespace-pre-wrap text-muted-foreground">
              {entry.output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
});
