import { Folder, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = {
  name: string;
  onNavigate: () => void;
};

export function DirEntry({ name, onNavigate }: Props) {
  return (
    <li>
      <button
        type="button"
        onClick={onNavigate}
        className={cn(
          "group flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-muted/60",
          name === ".." && "text-muted-foreground/50",
        )}
      >
        <Folder className="size-3 shrink-0 text-muted-foreground/40 group-hover:text-muted-foreground" />
        <span className="flex-1 truncate font-mono text-[10px]">{name}</span>
        {name !== ".." && <ChevronRight className="size-2.5 shrink-0 text-muted-foreground/30" />}
      </button>
    </li>
  );
}
