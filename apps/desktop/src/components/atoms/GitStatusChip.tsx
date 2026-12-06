import { cn } from "@/lib/utils";
import { Chip } from "@/components/atoms/Chip";

type Props = {
  status: string;
  className?: string;
};

const WORD_CODES: Record<string, string> = {
  added: "A",
  new: "A",
  untracked: "?",
  modified: "M",
  changed: "M",
  deleted: "D",
  removed: "D",
  renamed: "R",
  copied: "C",
  typechange: "T",
  typechanged: "T",
  unmerged: "U",
  conflicted: "U",
  conflict: "U",
};

const CODE_WORDS: Record<string, string> = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "type changed",
  U: "conflict",
  "?": "untracked",
};

/** Collapse a porcelain code or a word status ("modified") to one letter. */
export function gitStatusCode(status: string): string {
  const trimmed = status.trim();
  if (trimmed.length === 1) return trimmed.toUpperCase();
  return WORD_CODES[trimmed.toLowerCase()] ?? (trimmed[0]?.toUpperCase() ?? "?");
}

function colorFor(code: string) {
  if (code === "A") return "var(--pulse)";
  if (code === "D" || code === "U") return "var(--destructive)";
  if (code === "?") return "var(--muted-foreground)";
  return "var(--primary)";
}

/** Git status as a chip (form + color), not color-only text — reused by
 * FileExplorer and DiffFileListItem so both read the same status the same way. */
export function GitStatusChip({ status, className }: Props) {
  const code = gitStatusCode(status);
  const color = colorFor(code);
  const word = CODE_WORDS[code] ?? status;
  return (
    <Chip
      tone="custom"
      variant="filled"
      shape="square"
      aria-label={word}
      title={word}
      className={cn("font-bold leading-none", className)}
      style={{ color, backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)` }}
    >
      {code}
    </Chip>
  );
}
