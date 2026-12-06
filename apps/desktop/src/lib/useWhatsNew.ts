import { useCallback, useEffect, useState } from "react";
import { compareVersions, entriesSince, type ChangelogEntry } from "@/lib/changelogParser";
import { useSettings } from "@/store/settings";

// Opens once per update: when the running version (the newest bundled entry)
// is newer than the last one the user saw. A first install has nothing to
// compare with, so it only records the version.
export function useWhatsNew(entries: ChangelogEntry[]) {
  const loaded = useSettings((s) => s.loaded);
  const currentVersion = entries[0]?.version;
  const [since, setSince] = useState<string | null>(null);

  useEffect(() => {
    if (!loaded || !currentVersion) return;
    const { lastSeenVersion, update } = useSettings.getState();
    if (!lastSeenVersion) void update({ lastSeenVersion: currentVersion });
    else if (compareVersions(currentVersion, lastSeenVersion) > 0) setSince(lastSeenVersion);
  }, [loaded, currentVersion]);

  const close = useCallback(() => {
    setSince(null);
    if (currentVersion) void useSettings.getState().update({ lastSeenVersion: currentVersion });
  }, [currentVersion]);

  return {
    open: since !== null,
    entries: since !== null && currentVersion ? entriesSince(entries, since, currentVersion) : [],
    close,
  };
}
