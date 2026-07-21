import { cn } from "@/lib/utils";
import { GitStatusChip } from "@/components/atoms/GitStatusChip";
import { CONSOLE_ROW_DIVIDER, CONSOLE_ROW_TEXT } from "@/lib/consoleStyles";

type Props = {
  path: string;
  status: string;
  selected: boolean;
  onSelect: () => void;
};

export function DiffFileListItem({ path, status, selected, onSelect }: Props) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex h-full w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-muted/40 hover:text-foreground",
        CONSOLE_ROW_TEXT,
        CONSOLE_ROW_DIVIDER,
        selected ? "bg-muted/40 text-foreground" : "text-muted-foreground/40",
      )}
    >
      <GitStatusChip status={status} />
      <span className="min-w-0 flex-1 truncate font-mono">{path}</span>
    </button>
  );
}
