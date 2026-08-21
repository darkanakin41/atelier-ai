import { Play } from "lucide-react";
import { cn } from "@/lib/utils";
import { CONSOLE_ROW_DIVIDER, CONSOLE_ROW_TEXT } from "@/lib/consoleStyles";

type Props = {
  label: string;
  title?: string;
  onClick: () => void;
};

export function ToolItem({ label, title, onClick }: Props) {
  return (
    <li className={CONSOLE_ROW_DIVIDER}>
      <button
        type="button"
        onClick={onClick}
        title={title}
        className={cn(
          "group flex w-full items-center gap-2.5 px-3 py-2 text-left text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground",
          CONSOLE_ROW_TEXT,
        )}
      >
        <Play
          className="size-2.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
          style={{ color: "var(--primary)" }}
        />
        <span className="flex-1 truncate font-mono">{label}</span>
      </button>
    </li>
  );
}
