import type { BlameLine } from "@/lib/gitBlame";

type Props = {
  blame: BlameLine | undefined;
  loading: boolean;
  onSelectCommit: (commitHash: string) => void;
};

const CELL_CLASS = "w-32 shrink-0 select-none truncate pl-2 pr-2 font-mono text-micro leading-5";

export function BlameGutterCell({ blame, loading, onSelectCommit }: Props) {
  if (loading || !blame) {
    return <span className={`${CELL_CLASS} text-subtle-foreground`}>{loading ? "…" : ""}</span>;
  }

  return (
    <button
      type="button"
      onClick={() => onSelectCommit(blame.commitHash)}
      title={`${blame.author} — ${blame.date}\n${blame.commitHash}`}
      className={`${CELL_CLASS} text-left text-subtle-foreground hover:text-foreground hover:underline`}
    >
      {blame.date.slice(0, 10)} {blame.author}
    </button>
  );
}
