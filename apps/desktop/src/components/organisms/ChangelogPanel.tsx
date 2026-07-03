import { ChangelogEntry } from "@/components/molecules/ChangelogEntry";
import { CHANGELOG_ENTRIES } from "@/lib/changelog";

export function ChangelogPanel() {
  const latest = CHANGELOG_ENTRIES[0];

  if (!latest) {
    return (
      <p className="px-1 py-3 font-mono text-[10px] text-muted-foreground/30">No changelog available.</p>
    );
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
          Current version
        </span>
        <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-foreground">
          {latest.version}
        </span>
      </div>

      <div className="flex flex-col gap-4">
        {CHANGELOG_ENTRIES.map((entry) => (
          <ChangelogEntry key={entry.version} entry={entry} />
        ))}
      </div>
    </div>
  );
}
