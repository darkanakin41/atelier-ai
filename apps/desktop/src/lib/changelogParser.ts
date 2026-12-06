export type ChangelogEntry = {
  version: string;
  compareUrl: string | null;
  date: string;
  body: string;
};

const HEADER_RE = /^## (?:\[([^\]]+)\]\(([^)]+)\)|(\S+)) \(([^)]+)\)\r?$/gm;

export function parseChangelog(raw: string): ChangelogEntry[] {
  const matches = [...raw.matchAll(HEADER_RE)];
  return matches.map((match, i) => {
    const bodyStart = match.index! + match[0].length;
    const bodyEnd = i + 1 < matches.length ? matches[i + 1].index! : raw.length;
    return {
      version: match[1] ?? match[3],
      compareUrl: match[2] ?? null,
      date: match[4],
      body: raw.slice(bodyStart, bodyEnd).trim(),
    };
  });
}

// semantic-release tags this repo with plain `MAJOR.MINOR.PATCH` (see
// CHANGELOG.md) — no pre-release/build suffixes to worry about. Compares
// numerically per segment rather than lexically so "2.9.0" < "2.10.0".
// Returns 0 (treated as "not newer") for a version string that doesn't
// parse, rather than throwing — a malformed value here should never crash
// the changelog panel, just skip the NEW badge for that entry.
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  if (pa.some(Number.isNaN) || pb.some(Number.isNaN)) return 0;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

// The entries after `lastSeen` up to `current`: what the What's new dialog
// lists after an update.
export function entriesSince(entries: ChangelogEntry[], lastSeen: string, current: string): ChangelogEntry[] {
  return entries.filter(
    ({ version }) => compareVersions(version, lastSeen) > 0 && compareVersions(version, current) <= 0,
  );
}

// Derives the project's base URL from an entry's compareUrl (e.g.
// "https://host/project/atelier-ai/compare/v1...v2" ->
// "https://host/project/atelier-ai") so the changelog's "View full
// changelog" link tracks wherever this repo actually lives instead of a
// hardcoded host that would silently go stale on a migration. Requires an
// http(s) scheme — same gate ChangelogEntry.tsx applies to the per-entry
// compare link — since compareUrl comes from parsed file content, not a
// value this function should trust blindly.
const SAFE_URL_RE = /^https?:\/\//;

export function deriveProjectUrl(compareUrl: string | null): string | null {
  if (!compareUrl || !SAFE_URL_RE.test(compareUrl)) return null;
  const idx = compareUrl.indexOf("/compare/");
  return idx === -1 ? null : compareUrl.slice(0, idx);
}
