type Props = { oldLineno?: number | null; newLineno?: number | null };

// A column is rendered only when its prop is passed (even as null, to show a
// blank-but-present cell) — omitting the prop entirely drops the column, so
// split view can show a single number instead of a redundant blank pair.
export function LineNumberGutter({ oldLineno, newLineno }: Props) {
  return (
    <span className="flex shrink-0 select-none gap-1 pr-2 font-mono text-micro tabular-nums text-subtle-foreground">
      {oldLineno !== undefined && <span className="w-8 text-right">{oldLineno ?? ""}</span>}
      {newLineno !== undefined && <span className="w-8 text-right">{newLineno ?? ""}</span>}
    </span>
  );
}
