import { cn } from "@/lib/utils";

type Props = {
  path: string;
  status: string;
  selected: boolean;
  onSelect: () => void;
};

export function DiffFileListItem({ path, status, selected, onSelect }: Props) {
  const color =
    status === "A" ? "oklch(0.72 0.19 148)" :
    status === "D" ? "var(--destructive)" :
    status === "?" ? "var(--muted-foreground)" :
    "var(--amber)";

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex h-full w-full items-center gap-2 rounded px-3 py-1.5 text-left transition-colors hover:bg-muted/60 hover:text-foreground",
        selected ? "bg-muted/40 text-foreground" : "text-muted-foreground/40",
      )}
    >
      <span className="shrink-0 font-mono text-[9px] font-bold leading-none" style={{ color }}>
        {status}
      </span>
      <span className="min-w-0 flex-1 truncate font-mono text-[10px]">{path}</span>
    </button>
  );
}
