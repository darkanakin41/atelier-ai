// scripts/backfill-changelog.mjs
// One-time migration: seed CHANGELOG.md from every existing GitLab Release.
// Run manually with: GITLAB_TOKEN=<pat-with-read_api> node scripts/backfill-changelog.mjs
import { writeFileSync } from "node:fs";

const GITLAB_URL = "https://gitlab.local.darkanakin41.com";
const PROJECT_PATH = encodeURIComponent("project/atelier-ai");
const TOKEN = process.env.GITLAB_TOKEN;

if (!TOKEN) {
  console.error("Set GITLAB_TOKEN to a PAT with read_api scope before running this script.");
  process.exit(1);
}

async function fetchAllReleases() {
  const releases = [];
  let page = 1;
  for (;;) {
    const res = await fetch(
      `${GITLAB_URL}/api/v4/projects/${PROJECT_PATH}/releases?per_page=100&page=${page}`,
      { headers: { "PRIVATE-TOKEN": TOKEN } },
    );
    if (!res.ok) throw new Error(`GitLab API returned ${res.status}: ${await res.text()}`);
    const batch = await res.json();
    if (batch.length === 0) break;
    releases.push(...batch);
    page += 1;
  }
  return releases;
}

const releases = await fetchAllReleases();
const body = releases.map((r) => (r.description ?? "").trim()).join("\n\n");
writeFileSync("CHANGELOG.md", body + "\n");
console.log(`Wrote ${releases.length} releases to CHANGELOG.md`);
