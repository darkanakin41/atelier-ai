import { splitPath } from "@/lib/basename";
import { cn } from "@/lib/utils";

/** A file's name, then its directory. When room is short the directory is cut before the name is. */
export function FilePath({ path, className }: { path: string; className?: string }) {
  const { name, directory } = splitPath(path);
  return (
    <span title={path} className={cn("flex min-w-0 items-baseline gap-1.5 font-mono", className)}>
      <span className="truncate">{name}</span>
      {directory && <span className="min-w-0 shrink-[9999] truncate text-subtle-foreground">{directory}</span>}
    </span>
  );
}
