import { StickyNote, X } from "lucide-react";

type Props = {
  note: string | undefined;
  onDismiss: () => void;
};

export function HandoffNoteBanner({ note, onDismiss }: Props) {
  if (!note) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-sky/30 bg-sky/10 px-2 py-1">
      <StickyNote className="size-3 shrink-0 text-sky" />
      <span className="flex-1 truncate font-mono text-[9px] text-foreground" role="status">
        {note}
      </span>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 font-mono text-[9px] text-subtle-foreground transition-colors hover:text-foreground"
        aria-label="Dismiss handoff note"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}
