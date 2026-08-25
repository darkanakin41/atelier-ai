import { ChangelogEntry } from "@/components/molecules/ChangelogEntry";
import { CHANGELOG_ENTRIES } from "@/lib/changelog";
import { Eyebrow } from "@/components/atoms/Eyebrow";

export function ChangelogPanel() {
  const latest = CHANGELOG_ENTRIES[0];

  if (!latest) {
    return (
      <p className="px-1 py-3 font-mono text-micro text-subtle-foreground">No changelog available.</p>
    );
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <div className="flex items-center gap-2">
        <Eyebrow tone="section">
          Current version
        </Eyebrow>
        <span className="rounded-md border border-border px-1.5 py-0.5 font-mono text-micro text-foreground">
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
