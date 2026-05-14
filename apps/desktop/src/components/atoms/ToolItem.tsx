import { Play } from "lucide-react";

type Props = {
  label: string;
  title?: string;
  onClick: () => void;
};

export function ToolItem({ label, title, onClick }: Props) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        title={title}
        className="group flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
      >
        <Play
          className="size-2.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
          style={{ color: "var(--amber)" }}
        />
        <span className="flex-1 truncate font-mono">{label}</span>
      </button>
    </li>
  );
}
