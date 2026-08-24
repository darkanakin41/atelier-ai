import { Folder, ChevronRight } from "lucide-react";
import { TruncatedText } from "@/components/atoms/TruncatedText";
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
          "group flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-surface-1",
          name === ".." && "text-subtle-foreground",
        )}
      >
        <Folder className="size-3 shrink-0 text-subtle-foreground group-hover:text-muted-foreground" />
        <TruncatedText value={name} className="flex-1 font-mono text-micro" />
        {name !== ".." && <ChevronRight className="size-2.5 shrink-0 text-faint-foreground" />}
      </button>
    </li>
  );
}
