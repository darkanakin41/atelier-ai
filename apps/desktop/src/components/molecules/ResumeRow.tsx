import { FolderKanban, History, LayoutGrid, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/lib/time";
import type { ResumeItem, ResumeKind } from "@/lib/resumeItems";

export type ResumeRowLayout = "table" | "compact" | "rail";

const KIND: Record<ResumeKind, { label: string; icon: LucideIcon; action: string }> = {
  workspace: { label: "Workspace", icon: LayoutGrid, action: "Open" },
  project: { label: "Project", icon: FolderKanban, action: "Open" },
  closed: { label: "Closed", icon: History, action: "Recreate" },
};

const GRID: Record<ResumeRowLayout, string> = {
  table: "grid-cols-[6rem_minmax(0,1fr)_8rem_minmax(0,10rem)_6rem_4.5rem]",
  compact: "grid-cols-[5.5rem_minmax(0,1fr)_6.5rem_5rem_4.5rem]",
  rail: "grid-cols-[minmax(0,1fr)_4.5rem]",
};

type Props = {
  item: ResumeItem;
  layout?: ResumeRowLayout;
  onOpen: () => void;
  // Closed rows only: Delete removes the entry from history.
  onDismiss?: () => void;
};

/** One recent workspace, project or closed workspace to get back to. */
export function ResumeRow({ item, layout = "table", onOpen, onDismiss }: Props) {
  const kind = KIND[item.kind];
  const Icon = kind.icon;
  const when = formatRelativeTime(item.lastAt);
  const subline = item.projectName;

  return (
    <li className="border-t border-border/60 first:border-t-0">
      <button
        type="button"
        onClick={onOpen}
        onKeyDown={(e) => {
          if (e.key === "Delete" && onDismiss) {
            e.preventDefault();
            onDismiss();
          }
        }}
        aria-label={`${kind.action} ${item.name}, ${kind.label.toLowerCase()}${item.projectName ? ` in ${item.projectName}` : ""} on ${item.machine}, ${when}`}
        className={cn(
          "group grid min-h-10 w-full items-center gap-3 px-3 py-1 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-ring",
          GRID[layout],
        )}
      >
        {layout === "rail" ? (
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-mono text-sm font-medium">{item.name}</span>
            <span className="truncate font-mono text-xs text-subtle-foreground">
              {[kind.label, item.projectName, item.machine].filter(Boolean).join(" · ")}
            </span>
          </span>
        ) : (
          <>
            <span className="inline-flex items-center gap-1 font-mono text-xs text-subtle-foreground">
              <Icon aria-hidden="true" className="size-3" />
              {kind.label}
            </span>
            {layout === "table" ? (
              <span className="flex min-w-0 items-baseline gap-3">
                <span className="truncate font-mono text-sm font-medium">{item.name}</span>
                {subline && <span className="truncate font-mono text-xs text-muted-foreground">{subline}</span>}
              </span>
            ) : (
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-mono text-sm font-medium">{item.name}</span>
                {subline && <span className="truncate font-mono text-xs text-subtle-foreground">{subline}</span>}
              </span>
            )}
            <span className="truncate font-mono text-xs text-subtle-foreground">{item.machine}</span>
            {layout === "table" && (
              <span className="truncate font-mono text-xs text-subtle-foreground">{item.detail}</span>
            )}
          </>
        )}
        <span className={cn("truncate font-mono text-xs text-subtle-foreground", layout === "rail" && "justify-self-end")}>
          {when}
        </span>
        {layout !== "rail" && (
          <span
            aria-hidden="true"
            className="justify-self-end rounded-md border border-border px-2 py-0.5 text-xs font-medium opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
          >
            {kind.action}
          </span>
        )}
      </button>
    </li>
  );
}
