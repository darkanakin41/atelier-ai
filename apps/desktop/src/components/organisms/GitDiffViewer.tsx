import { useState } from "react";
import { RefreshCw, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/atoms/EmptyState";

type Status = "idle" | "loading" | "done" | "error";

export type Props = {
  status: Status;
  diff: string | null;
  error: string | null;
  onRefresh: () => void;
};

type LineKind = "context" | "added" | "removed";
type DiffLine = { kind: LineKind; content: string };
type DiffHunk = { header: string; lines: DiffLine[] };
type DiffFile = {
  path: string;
  fileStatus: "modified" | "added" | "deleted" | "renamed";
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
  binary: boolean;
};

function parseDiff(raw: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let hunk: DiffHunk | null = null;

  for (const line of raw.split("\n")) {
    if (line.startsWith("diff --git ")) {
      if (file) files.push(file);
      const match = line.match(/^diff --git a\/(.+) b\/(.+)$/);
      file = {
        path: match ? match[2] : line.slice(11),
        fileStatus: "modified",
        hunks: [],
        additions: 0,
        deletions: 0,
        binary: false,
      };
      hunk = null;
    } else if (!file) {
      continue;
    } else if (line.startsWith("new file")) {
      file.fileStatus = "added";
    } else if (line.startsWith("deleted file")) {
      file.fileStatus = "deleted";
    } else if (line.startsWith("rename ")) {
      file.fileStatus = "renamed";
    } else if (line.startsWith("Binary files")) {
      file.binary = true;
    } else if (line.startsWith("@@ ")) {
      hunk = { header: line, lines: [] };
      file.hunks.push(hunk);
    } else if (hunk) {
      if (line.startsWith("+")) {
        hunk.lines.push({ kind: "added", content: line.slice(1) });
        file.additions++;
      } else if (line.startsWith("-")) {
        hunk.lines.push({ kind: "removed", content: line.slice(1) });
        file.deletions++;
      } else if (line.startsWith(" ")) {
        hunk.lines.push({ kind: "context", content: line.slice(1) });
      }
    }
  }
  if (file) files.push(file);
  return files;
}

const FILE_STATUS_LABEL = { modified: "M", added: "A", deleted: "D", renamed: "R" } as const;
const FILE_STATUS_CLASS = {
  modified: "text-[var(--amber)]",
  added: "text-[oklch(0.72_0.19_148)]",
  deleted: "text-destructive/70",
  renamed: "text-muted-foreground/60",
} as const;

const LINE_CLASS: Record<LineKind, string> = {
  added: "bg-[oklch(0.72_0.19_148/10%)] text-[oklch(0.72_0.19_148)]",
  removed: "bg-destructive/10 text-destructive/80",
  context: "text-muted-foreground/50",
};

export function GitDiffViewer({ status, diff, error, onRefresh }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const files = status === "done" && diff ? parseDiff(diff) : [];

  function toggle(path: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(path) ? next.delete(path) : next.add(path);
      return next;
    });
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-1.5">
        <span className="font-mono text-[9px] font-medium tracking-[0.15em] uppercase text-muted-foreground/50">
          {status === "done"
            ? `${files.length} file${files.length !== 1 ? "s" : ""} changed`
            : "git diff HEAD"}
        </span>
        <button
          type="button"
          onClick={onRefresh}
          disabled={status === "loading"}
          className="rounded p-0.5 text-muted-foreground/40 transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-30"
          title="Refresh diff"
          aria-label="Refresh diff"
        >
          <RefreshCw className={cn("size-3", status === "loading" && "animate-spin")} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {(status === "idle" || status === "loading") && (
          <p className="px-3 py-3 font-mono text-[10px] tracking-widest text-muted-foreground/30">
            {status === "loading" ? "LOADING…" : ""}
          </p>
        )}
        {status === "error" && (
          <p className="px-3 py-3 font-mono text-[10px] text-destructive/60">{error}</p>
        )}
        {status === "done" && files.length === 0 && (
          <EmptyState message="No changes." className="px-3 py-3" />
        )}

        {files.map((file) => {
          const isExpanded = expanded.has(file.path);
          const filename = file.path.split("/").pop() ?? file.path;
          return (
            <div key={file.path} className="border-b border-border/30 last:border-0">
              {/* File header row */}
              <button
                type="button"
                onClick={() => toggle(file.path)}
                className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left transition-colors hover:bg-muted/30"
              >
                <ChevronRight
                  className={cn(
                    "size-2.5 shrink-0 text-muted-foreground/40 transition-transform",
                    isExpanded && "rotate-90",
                  )}
                />
                <span className={cn("shrink-0 font-mono text-[10px] font-bold", FILE_STATUS_CLASS[file.fileStatus])}>
                  {FILE_STATUS_LABEL[file.fileStatus]}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-foreground/80" title={file.path}>
                  {filename}
                </span>
                {file.additions > 0 && (
                  <span className="shrink-0 font-mono text-[9px] text-[oklch(0.72_0.19_148)]">
                    +{file.additions}
                  </span>
                )}
                {file.deletions > 0 && (
                  <span className="shrink-0 font-mono text-[9px] text-destructive/70">
                    -{file.deletions}
                  </span>
                )}
              </button>

              {/* Expanded diff */}
              {isExpanded && (
                <div className="pb-1">
                  {file.binary ? (
                    <p className="px-5 py-1.5 font-mono text-[9px] text-muted-foreground/40">Binary file</p>
                  ) : file.hunks.length === 0 ? (
                    <p className="px-5 py-1.5 font-mono text-[9px] text-muted-foreground/40">No changes</p>
                  ) : (
                    file.hunks.map((hunk, hi) => (
                      <div key={hi} className="mt-0.5">
                        {/* Hunk position — strip the @@ markers, keep the function name hint if present */}
                        <div
                          className="px-4 py-0.5 font-mono text-[9px] opacity-50"
                          style={{ color: "var(--amber)" }}
                        >
                          {hunk.header.replace(/^@@[^@]+@@\s*/, "") || hunk.header}
                        </div>
                        {hunk.lines.map((line, li) => (
                          <div
                            key={li}
                            className={cn(
                              "whitespace-pre-wrap break-all px-4 font-mono text-[10px] leading-snug",
                              LINE_CLASS[line.kind],
                            )}
                          >
                            {line.content || " "}
                          </div>
                        ))}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
