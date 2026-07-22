import { FileSearch } from "lucide-react";

export function CommandPaletteOutputSkeletonItem() {
  return (
    <div className="flex w-full items-start gap-3 px-4 py-2.5">
      <FileSearch className="mt-0.5 size-3 shrink-0 text-muted-foreground/20" />
      <span className="min-w-0 flex-1 space-y-1.5">
        <span className="block h-3 w-1/3 animate-pulse rounded bg-muted/25" />
        <span className="block h-2.5 w-2/3 animate-pulse rounded bg-muted/25" />
      </span>
    </div>
  );
}
