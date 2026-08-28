import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { parseChangelog } from "./src/lib/changelogParser";

// CHANGELOG.md is 200+ semantic-release entries and tens of KB — the app UI
// only ever shows the most recent RECENT_COUNT (see ChangelogPanel) with a
// link out to the full file. Slicing it here, at build/dev-server time,
// means only that small slice's already-parsed JSON ends up in the shipped
// bundle; the full markdown file is read by Node during the build but never
// itself bundled (#395 — previously the whole file was imported via `?raw`
// and shipped in full even though only the first entry was rendered).
const RECENT_COUNT = 10;
const VIRTUAL_ID = "virtual:changelog-recent";
const RESOLVED_ID = "\0" + VIRTUAL_ID;

export function changelogRecentPlugin(): Plugin {
  return {
    name: "changelog-recent",
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
    },
    load(id) {
      if (id !== RESOLVED_ID) return;
      const changelogPath = path.resolve(__dirname, "../../CHANGELOG.md");
      const raw = fs.readFileSync(changelogPath, "utf-8");
      const recent = parseChangelog(raw).slice(0, RECENT_COUNT);
      return `export default ${JSON.stringify(recent)};`;
    },
  };
}
