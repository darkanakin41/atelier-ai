import { Chip } from "@/components/atoms/Chip";
import { Markdown } from "@/components/molecules/Markdown";
import type { ChangelogEntry as ChangelogEntryType } from "@/lib/changelog";

const SAFE_URL_RE = /^https?:\/\//;

export function ChangelogEntry({ entry, isNew = false }: { entry: ChangelogEntryType; isNew?: boolean }) {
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
          <span className="font-mono text-xs font-semibold text-foreground">{entry.version}</span>
        )}
        <span className="font-mono text-micro text-subtle-foreground">{entry.date}</span>
        {isNew && (
          <Chip tone="info" variant="filled">
            NEW
          </Chip>
        )}
      </div>
      <div className="mt-2">
        <Markdown>{entry.body}</Markdown>
      </div>
    </div>
  );
}
