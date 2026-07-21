import { StickyNote, X } from "lucide-react";

type Props = {
  note: string | undefined;
  onDismiss: () => void;
};

export function HandoffNoteBanner({ note, onDismiss }: Props) {
  if (!note) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-sky-400/30 bg-sky-400/10 px-2 py-1">
      <StickyNote className="size-3 shrink-0 text-sky-400" />
      <span className="flex-1 truncate font-mono text-[9px] text-sky-100/80" role="status">
        {note}
      </span>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 font-mono text-[9px] text-muted-foreground/40 transition-colors hover:text-foreground"
        aria-label="Dismiss handoff note"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}
