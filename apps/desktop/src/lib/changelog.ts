import recentEntries from "virtual:changelog-recent";

export type { ChangelogEntry } from "./changelogParser";
export { parseChangelog, compareVersions, deriveProjectUrl, entriesSince } from "./changelogParser";

// Only the most recent entries (see vite-plugin-changelog.ts) — the full
// history lives in CHANGELOG.md itself, linked from the panel that renders
// this (#395).
export const CHANGELOG_ENTRIES = recentEntries;
