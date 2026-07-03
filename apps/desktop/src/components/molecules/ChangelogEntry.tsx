import { Markdown } from "@/components/molecules/Markdown";
import type { ChangelogEntry as ChangelogEntryType } from "@/lib/changelog";

const SAFE_URL_RE = /^https?:\/\//;

export function ChangelogEntry({ entry }: { entry: ChangelogEntryType }) {
  const hasSafeCompareUrl = entry.compareUrl !== null && SAFE_URL_RE.test(entry.compareUrl);

  return (
    <div className="border-b border-border/40 pb-4 last:border-0">
      <div className="flex items-baseline gap-2">
        {hasSafeCompareUrl ? (
          <a
            href={entry.compareUrl!}
            target="_blank"
            rel="noreferrer"
            className="font-mono text-xs font-semibold text-foreground hover:underline"
          >
            {entry.version}
          </a>
        ) : (
          <span className="font-mono text-xs font-semibold text-foreground hover:underline">
            {entry.version}
          </span>
        )}
        <span className="font-mono text-[10px] text-muted-foreground/50">{entry.date}</span>
      </div>
      <div className="mt-2">
        <Markdown>{entry.body}</Markdown>
      </div>
    </div>
  );
}
