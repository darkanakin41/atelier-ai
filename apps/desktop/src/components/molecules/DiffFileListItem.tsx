import { FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import { GitStatusChip } from "@/components/atoms/GitStatusChip";
import { DiffStatCounts } from "@/components/atoms/DiffStatCounts";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { CONSOLE_ROW_DIVIDER, CONSOLE_ROW_TEXT } from "@/lib/consoleStyles";
import { RowContextMenu } from "@/components/molecules/RowContextMenu";

type Props = {
  path: string;
  status: string;
  selected: boolean;
  onSelect: () => void;
  onOpenFile?: () => void;
  added?: number;
  removed?: number;
};

export function DiffFileListItem({ path, status, selected, onSelect, onOpenFile, added, removed }: Props) {
  const button = (
    <button
      type="button"
      onClick={(e) => {
        if ((e.ctrlKey || e.metaKey) && onOpenFile) {
          onOpenFile();
          return;
        }
        onSelect();
      }}
      className={cn(
        "flex h-full w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-surface-2 hover:text-foreground",
        CONSOLE_ROW_TEXT,
        CONSOLE_ROW_DIVIDER,
        selected ? "bg-surface-2 text-foreground" : "text-muted-foreground",
      )}
    >
      <GitStatusChip status={status} />
      <TruncatedText value={path} className="min-w-0 flex-1 font-mono" />
      <DiffStatCounts added={added ?? 0} removed={removed ?? 0} className="shrink-0" />
    </button>
  );

  return (
    <RowContextMenu actions={onOpenFile ? [{ label: "Open file", icon: FileText, onClick: onOpenFile }] : undefined}>
      {button}
    </RowContextMenu>
  );
}
