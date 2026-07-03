import changelogRaw from "../../../../CHANGELOG.md?raw";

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

export const CHANGELOG_ENTRIES: ChangelogEntry[] = parseChangelog(changelogRaw);
