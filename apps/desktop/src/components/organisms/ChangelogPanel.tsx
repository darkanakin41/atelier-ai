import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { ChangelogEntry } from "@/components/molecules/ChangelogEntry";
import { CHANGELOG_ENTRIES, compareVersions, deriveProjectUrl } from "@/lib/changelog";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { useSettings } from "@/store/settings";

export function ChangelogPanel() {
  const latest = CHANGELOG_ENTRIES[0];
  // Snapshotted once at mount, not read live: SettingsScreen marks the
  // latest version "seen" as soon as this tab becomes active (same effect
  // that gates the Settings button's "what's new" tooltip), which would
  // otherwise race this panel's own first render and make every NEW badge
  // disappear before the user ever saw it. What was unseen when the panel
  // opened is what should get badged for this viewing, regardless of what
  // gets persisted afterward for next time.
  const [lastSeenVersion] = useState(() => useSettings.getState().lastSeenVersion);
  const projectUrl = deriveProjectUrl(latest?.compareUrl ?? null);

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
          <ChangelogEntry
            key={entry.version}
            entry={entry}
            isNew={!!lastSeenVersion && compareVersions(entry.version, lastSeenVersion) > 0}
          />
        ))}
      </div>

      {projectUrl && (
        <a
          href={`${projectUrl}/-/blob/main/CHANGELOG.md`}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1 self-start font-mono text-micro text-subtle-foreground hover:text-foreground hover:underline"
        >
          View full changelog
          <ExternalLink className="size-2.5" />
        </a>
      )}
    </div>
  );
}
