# Changelog & Version Display Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the desktop app's current version (the latest changelog entry) and a browsable history of past releases in a new Settings > About tab.

**Architecture:** A new CI job (`changelog:sync`) appends each tagged release's GitLab-generated notes to a `CHANGELOG.md` at the repo root after every release. The desktop app bundles that file at build time via a Vite `?raw` import, parses it into per-version blocks (version, date, compare link, raw markdown body), and renders each block with the app's existing `Markdown` component in a new Settings tab. No runtime network calls, no new tokens beyond what's already available in CI.

**Tech Stack:** GitLab CI, `curl`/`jq` (Alpine image), Vite `?raw` imports, React, `marked`/`dompurify` (existing `renderMarkdown`/`Markdown` component), Vitest + Testing Library.

## Global Constraints

- No comments unless the *why* is non-obvious; no error handling for scenarios that can't happen (per project CLAUDE.md).
- One React component per `.tsx` file; place by Atomic Design level (atoms/molecules/organisms).
- Every new module needs unit tests; pure functions need full branch coverage.
- Reuse existing utilities — this plan reuses the existing `renderMarkdown`/`Markdown` component instead of hand-rolling markdown-section parsing (a simplification over the original design doc's literal "sections: {title, items}[]" structure — same external behavior, less code, avoids reimplementing something `marked` already does correctly).
- `.releaserc.json` at the repo root is dead configuration (confirmed: the shared CI component overwrites `.releaserc` before `semantic-release` runs, and cosmiconfig resolves `.releaserc` before `.releaserc.json`) — delete it.
- The one-time backfill script and the CI job push commits to `main` using a live GitLab token. **Do not run the backfill script or trigger a real release as part of implementing this plan** — those are manual, credential-bearing, hard-to-reverse steps the user runs themselves after reviewing the code. This plan produces a placeholder `CHANGELOG.md` so the app builds/tests pass without that live data.

---

### Task 1: Remove the dead semantic-release config

**Files:**
- Delete: `.releaserc.json`

**Interfaces:** None — this file was never read by the CI pipeline.

- [ ] **Step 1: Delete the file**

```bash
git rm .releaserc.json
```

- [ ] **Step 2: Confirm nothing references it**

```bash
grep -rn "releaserc" .gitlab-ci.yml package.json apps/*/package.json 2>/dev/null
```

Expected: no output (nothing references it).

- [ ] **Step 3: Commit**

```bash
git add -A
git commit -m "chore: remove dead .releaserc.json (never read by CI, see design doc)"
```

---

### Task 2: Add the `changelog:sync` CI job

**Files:**
- Modify: `.gitlab-ci.yml`

**Interfaces:**
- Consumes: `$CI_COMMIT_TAG`, `$CI_API_V4_URL`, `$CI_PROJECT_ID`, `$CI_SERVER_HOST`, `$CI_PROJECT_PATH`, `$SEMANTIC_RELEASE_GITLAB_TOKEN` (existing group-level CI variable, used by the semantic-release component as `GITLAB_TOKEN`).
- Produces: on every tag pipeline, appends that tag's GitLab Release description to `CHANGELOG.md` on `main`.

- [ ] **Step 1: Add the `changelog` stage after `release`**

In `.gitlab-ci.yml`, change:

```yaml
stages:
  - lint
  - test
  - build
  - release
  - deploy
```

to:

```yaml
stages:
  - lint
  - test
  - build
  - release
  - changelog
  - deploy
```

- [ ] **Step 2: Add the `changelog:sync` job**

Add this job after the last `include:` block and before the `# ── Anchors ──` comment (i.e. as its own top-level job, not part of the `.node_base` anchor since it needs `git`/`curl`/`jq`, not Node):

```yaml
# ── Changelog sync (tag-only) ───────────────────────────────────────────────
# The semantic-release component creates the tag + GitLab Release with
# generated notes, but never writes them into the repo. This job mirrors
# that release's notes into CHANGELOG.md so the desktop app can bundle real
# release history at build time (its build is manual, not CI-driven, so the
# data has to already be sitting in the repo as a file).

changelog:sync:
  image: harbor.local.darkanakin41.com/docker-hub/library/alpine:latest
  stage: changelog
  rules:
    - if: $CI_COMMIT_TAG
      when: always
    - when: never
  needs:
    - semantic-release:release
  variables:
    GIT_STRATEGY: clone
  before_script:
    - apk add --no-cache curl git jq
  script:
    - |
      NOTES=$(curl --fail --silent --show-error \
        --header "PRIVATE-TOKEN: $SEMANTIC_RELEASE_GITLAB_TOKEN" \
        "${CI_API_V4_URL}/projects/${CI_PROJECT_ID}/releases/${CI_COMMIT_TAG}" | jq -r .description)
    - test -f CHANGELOG.md || printf '# Changelog\n\nAll notable changes to this project will be documented in this file.\n\n' > CHANGELOG.md
    - git fetch origin main
    - git checkout -B main origin/main
    - printf '%s\n\n' "$NOTES" | cat - CHANGELOG.md > CHANGELOG.md.new
    - mv CHANGELOG.md.new CHANGELOG.md
    - git config user.name "Semantic Release"
    - git config user.email "semantic-release@atelier-ai.local"
    - git add CHANGELOG.md
    - git commit -m "docs(changelog): sync ${CI_COMMIT_TAG} [skip ci]"
    - git push "https://gitlab-ci-token:${SEMANTIC_RELEASE_GITLAB_TOKEN}@${CI_SERVER_HOST}/${CI_PROJECT_PATH}.git" HEAD:main
```

Notes for whoever reviews this job before it first runs for real:
- `needs: [semantic-release:release]` refers to the job name defined in the shared component's `templates/release.yml` (`semantic-release:release:`) — confirmed by reading that file directly (project `components/semantic-release`, `templates/release.yml`).
- The job checks out `origin/main` fresh (not the detached tag ref the pipeline started on) so the commit lands cleanly on top of whatever is on `main` by the time this job runs, avoiding a divergent-history push.
- `$SEMANTIC_RELEASE_GITLAB_TOKEN`'s scopes need to cover both reading the release (`api` or `read_api`) and pushing to `main` (`write_repository`). Verify this the first time the job runs — if it 403s on the push, the token needs `write_repository` added in the group's CI/CD variable settings.

- [ ] **Step 3: Validate the YAML**

```bash
node -e "require('js-yaml') || true" 2>/dev/null; python3 -c "import yaml,sys; yaml.safe_load(open('.gitlab-ci.yml'))" 2>&1 || echo "no local YAML linter available — rely on GitLab's CI Lint on push"
```

Expected: no parse error (or the fallback message if no YAML linter is available locally — that's fine, GitLab's own CI Lint page validates it on push).

- [ ] **Step 4: Commit**

```bash
git add .gitlab-ci.yml
git commit -m "ci: sync each release's GitLab notes into CHANGELOG.md"
```

---

### Task 3: Write the one-time backfill script (do not run it)

**Files:**
- Create: `scripts/backfill-changelog.mjs`

**Interfaces:**
- Consumes: `GITLAB_TOKEN` env var (a PAT with `read_api` scope), hardcoded project path `project/atelier-ai`.
- Produces: a fully-populated `CHANGELOG.md` at the repo root, when run manually.

This is a throwaway migration script — not part of the app, no unit tests (same exemption already agreed in the design doc: an operational one-off, not a reusable module). **Do not execute this script as part of this plan** — it needs a live `GITLAB_TOKEN` with API access and, if actually run to completion, would produce a large, real `CHANGELOG.md` the user should review before it lands in `main`. Write it, commit it, and stop.

- [ ] **Step 1: Write the script**

```javascript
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
const body = releases.map((r) => r.description.trim()).join("\n\n");
const header = "# Changelog\n\nAll notable changes to this project will be documented in this file.\n\n";
writeFileSync("CHANGELOG.md", header + body + "\n");
console.log(`Wrote ${releases.length} releases to CHANGELOG.md`);
```

- [ ] **Step 2: Commit (without running it)**

```bash
git add scripts/backfill-changelog.mjs
git commit -m "chore: add one-time script to backfill CHANGELOG.md from GitLab releases"
```

---

### Task 4: Changelog parser + placeholder CHANGELOG.md

**Files:**
- Create: `CHANGELOG.md` (placeholder, at repo root)
- Create: `apps/desktop/src/lib/changelog.ts`
- Test: `apps/desktop/src/lib/changelog.test.ts`

**Interfaces:**
- Produces:
  - `type ChangelogEntry = { version: string; compareUrl: string; date: string; body: string }`
  - `parseChangelog(raw: string): ChangelogEntry[]`
  - `CHANGELOG_ENTRIES: ChangelogEntry[]` (parsed from the bundled `CHANGELOG.md` at module load)

- [ ] **Step 1: Create the placeholder `CHANGELOG.md`**

The real content gets populated later by the backfill script (Task 3, run manually) and then kept current by the CI job (Task 2). Without this file, the `?raw` import in Step 3 below has nothing to resolve to.

```markdown
# Changelog

All notable changes to this project will be documented in this file.
```

(No version entries yet — `parseChangelog` must handle zero entries, which is tested below.)

- [ ] **Step 2: Write the failing tests**

```typescript
// apps/desktop/src/lib/changelog.test.ts
import { describe, it, expect } from "vitest";
import { parseChangelog } from "./changelog";

describe("parseChangelog", () => {
  it("returns an empty array when there are no entries", () => {
    expect(parseChangelog("# Changelog\n\nAll notable changes...\n")).toEqual([]);
  });

  it("parses a single entry", () => {
    const raw = `# Changelog

## [1.2.3](https://example.com/compare/1.2.2...1.2.3) (2026-07-01)

### Features

* **desktop:** add thing ([abc123](https://example.com/commit/abc123))
`;
    const entries = parseChangelog(raw);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toEqual({
      version: "1.2.3",
      compareUrl: "https://example.com/compare/1.2.2...1.2.3",
      date: "2026-07-01",
      body: "### Features\n\n* **desktop:** add thing ([abc123](https://example.com/commit/abc123))",
    });
  });

  it("parses multiple entries in document order and stops each body at the next header", () => {
    const raw = `## [2.0.0](https://example.com/compare/1.0.0...2.0.0) (2026-07-02)

### Features

* big change

## [1.0.0](https://example.com/compare/0.9.0...1.0.0) (2026-06-01)

### Bug Fixes

* first fix
`;
    const entries = parseChangelog(raw);
    expect(entries).toHaveLength(2);
    expect(entries[0].version).toBe("2.0.0");
    expect(entries[0].body).toBe("### Features\n\n* big change");
    expect(entries[1].version).toBe("1.0.0");
    expect(entries[1].body).toBe("### Bug Fixes\n\n* first fix");
  });

  it("ignores preamble text before the first header", () => {
    const raw = `# Changelog

Some intro text that isn't a version entry.

## [1.0.0](https://example.com/compare/0.9.0...1.0.0) (2026-06-01)

### Features

* first feature
`;
    const entries = parseChangelog(raw);
    expect(entries).toHaveLength(1);
    expect(entries[0].version).toBe("1.0.0");
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

```bash
pnpm --filter @atelier/desktop exec vitest run src/lib/changelog.test.ts
```

Expected: FAIL — `Cannot find module './changelog'` (or similar; the module doesn't exist yet).

- [ ] **Step 4: Write the implementation**

```typescript
// apps/desktop/src/lib/changelog.ts
import changelogRaw from "../../../../CHANGELOG.md?raw";

export type ChangelogEntry = {
  version: string;
  compareUrl: string;
  date: string;
  body: string;
};

const HEADER_RE = /^## \[([^\]]+)\]\(([^)]+)\) \(([^)]+)\)$/gm;

export function parseChangelog(raw: string): ChangelogEntry[] {
  const matches = [...raw.matchAll(HEADER_RE)];
  return matches.map((match, i) => {
    const bodyStart = match.index! + match[0].length;
    const bodyEnd = i + 1 < matches.length ? matches[i + 1].index! : raw.length;
    return {
      version: match[1],
      compareUrl: match[2],
      date: match[3],
      body: raw.slice(bodyStart, bodyEnd).trim(),
    };
  });
}

export const CHANGELOG_ENTRIES: ChangelogEntry[] = parseChangelog(changelogRaw);
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
pnpm --filter @atelier/desktop exec vitest run src/lib/changelog.test.ts
```

Expected: PASS (4 tests).

- [ ] **Step 6: Run typecheck** (the `?raw` import needs Vite's ambient module declaration, already provided by the existing `/// <reference types="vite/client" />` in `apps/desktop/src/vite-env.d.ts` — no new type declaration file needed)

```bash
pnpm --filter @atelier/desktop typecheck
```

Expected: no errors. If it fails with "Cannot find module '../../../../CHANGELOG.md?raw' or its corresponding type declarations", double check the relative path — `apps/desktop/src/lib/changelog.ts` is 4 directories below the repo root (`apps/desktop/src/lib`), so it needs exactly four `../`.

- [ ] **Step 7: Commit**

```bash
git add CHANGELOG.md apps/desktop/src/lib/changelog.ts apps/desktop/src/lib/changelog.test.ts
git commit -m "feat(desktop): add changelog parser and placeholder CHANGELOG.md"
```

---

### Task 5: `ChangelogEntry` molecule

**Files:**
- Create: `apps/desktop/src/components/molecules/ChangelogEntry.tsx`
- Test: `apps/desktop/src/components/molecules/ChangelogEntry.test.tsx`

**Interfaces:**
- Consumes: `ChangelogEntry` type and `Markdown` component (`@/components/molecules/Markdown`).
- Produces: `ChangelogEntry({ entry: ChangelogEntryType })` — a React component (default export name collides with the type name across files, but within each file only one is in scope; the component is a named export `ChangelogEntry` from `ChangelogEntry.tsx`, the type is a named export `ChangelogEntry` from `lib/changelog.ts` — consumers import both under an alias, see Task 6).

- [ ] **Step 1: Write the failing test**

```typescript
// apps/desktop/src/components/molecules/ChangelogEntry.test.tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ChangelogEntry } from "./ChangelogEntry";

const entry = {
  version: "1.2.3",
  compareUrl: "https://example.com/compare/1.2.2...1.2.3",
  date: "2026-07-01",
  body: "### Features\n\n* **desktop:** add thing",
};

describe("ChangelogEntry", () => {
  it("renders the version as a link to the compare URL", () => {
    render(<ChangelogEntry entry={entry} />);
    const link = screen.getByRole("link", { name: "1.2.3" });
    expect(link).toHaveAttribute("href", entry.compareUrl);
  });

  it("renders the date", () => {
    render(<ChangelogEntry entry={entry} />);
    expect(screen.getByText("2026-07-01")).toBeInTheDocument();
  });

  it("renders the body as markdown", () => {
    render(<ChangelogEntry entry={entry} />);
    expect(screen.getByText("Features")).toBeInTheDocument();
    expect(screen.getByText(/add thing/)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
pnpm --filter @atelier/desktop exec vitest run src/components/molecules/ChangelogEntry.test.tsx
```

Expected: FAIL — `Cannot find module './ChangelogEntry'`.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/desktop/src/components/molecules/ChangelogEntry.tsx
import { Markdown } from "@/components/molecules/Markdown";
import type { ChangelogEntry as ChangelogEntryType } from "@/lib/changelog";

export function ChangelogEntry({ entry }: { entry: ChangelogEntryType }) {
  return (
    <div className="border-b border-border/40 pb-4 last:border-0">
      <div className="flex items-baseline gap-2">
        <a
          href={entry.compareUrl}
          target="_blank"
          rel="noreferrer"
          className="font-mono text-xs font-semibold text-foreground hover:underline"
        >
          {entry.version}
        </a>
        <span className="font-mono text-[10px] text-muted-foreground/50">{entry.date}</span>
      </div>
      <div className="mt-2">
        <Markdown>{entry.body}</Markdown>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

```bash
pnpm --filter @atelier/desktop exec vitest run src/components/molecules/ChangelogEntry.test.tsx
```

Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/ChangelogEntry.tsx apps/desktop/src/components/molecules/ChangelogEntry.test.tsx
git commit -m "feat(desktop): add ChangelogEntry molecule"
```

---

### Task 6: `ChangelogPanel` organism

**Files:**
- Create: `apps/desktop/src/components/organisms/ChangelogPanel.tsx`
- Test: `apps/desktop/src/components/organisms/ChangelogPanel.test.tsx`

**Interfaces:**
- Consumes: `CHANGELOG_ENTRIES` from `@/lib/changelog`, `ChangelogEntry` component from `@/components/molecules/ChangelogEntry`.
- Produces: `ChangelogPanel()` — a React component, no props (mirrors `UsageTab`/`IntegrationsTab`'s no-props pattern).

Since `CHANGELOG_ENTRIES` is a module-level constant derived from the real bundled file, this component's tests need to mock `@/lib/changelog` rather than relying on the placeholder file's real (empty) content — otherwise the "renders a list" tests below would have nothing to assert against.

- [ ] **Step 1: Write the failing tests**

```typescript
// apps/desktop/src/components/organisms/ChangelogPanel.test.tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const { mockEntries } = vi.hoisted(() => ({ mockEntries: [] as unknown[] }));

vi.mock("@/lib/changelog", () => ({
  get CHANGELOG_ENTRIES() {
    return mockEntries;
  },
}));

import { ChangelogPanel } from "./ChangelogPanel";

describe("ChangelogPanel", () => {
  it("shows a fallback message when there are no entries", () => {
    mockEntries.length = 0;
    render(<ChangelogPanel />);
    expect(screen.getByText("No changelog available.")).toBeInTheDocument();
  });

  it("shows the latest entry's version as the current version", () => {
    mockEntries.length = 0;
    mockEntries.push(
      { version: "2.0.0", compareUrl: "https://example.com/2", date: "2026-07-02", body: "### Features\n\n* new" },
      { version: "1.0.0", compareUrl: "https://example.com/1", date: "2026-06-01", body: "### Features\n\n* old" },
    );
    render(<ChangelogPanel />);
    expect(screen.getByText("Current version")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "2.0.0" })).toHaveLength(1);
  });

  it("renders every entry, not just the latest", () => {
    mockEntries.length = 0;
    mockEntries.push(
      { version: "2.0.0", compareUrl: "https://example.com/2", date: "2026-07-02", body: "### Features\n\n* new" },
      { version: "1.0.0", compareUrl: "https://example.com/1", date: "2026-06-01", body: "### Features\n\n* old" },
    );
    render(<ChangelogPanel />);
    expect(screen.getByRole("link", { name: "2.0.0" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "1.0.0" })).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
pnpm --filter @atelier/desktop exec vitest run src/components/organisms/ChangelogPanel.test.tsx
```

Expected: FAIL — `Cannot find module './ChangelogPanel'`.

- [ ] **Step 3: Write the implementation**

```tsx
// apps/desktop/src/components/organisms/ChangelogPanel.tsx
import { ChangelogEntry } from "@/components/molecules/ChangelogEntry";
import { CHANGELOG_ENTRIES } from "@/lib/changelog";

export function ChangelogPanel() {
  const [latest, ...rest] = CHANGELOG_ENTRIES;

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
        {[latest, ...rest].map((entry) => (
          <ChangelogEntry key={entry.version} entry={entry} />
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run the tests to verify they pass**

```bash
pnpm --filter @atelier/desktop exec vitest run src/components/organisms/ChangelogPanel.test.tsx
```

Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/ChangelogPanel.tsx apps/desktop/src/components/organisms/ChangelogPanel.test.tsx
git commit -m "feat(desktop): add ChangelogPanel organism"
```

---

### Task 7: Wire the About tab into SettingsScreen

**Files:**
- Modify: `apps/desktop/src/components/organisms/SettingsScreen.tsx:79-261`
- Modify: `apps/desktop/src/components/organisms/SettingsScreen.test.tsx`

**Interfaces:**
- Consumes: `ChangelogPanel` from `@/components/organisms/ChangelogPanel`.

- [ ] **Step 1: Write the failing test**

Add this to the existing `describe("SettingsScreen — tabs", ...)` block in `SettingsScreen.test.tsx` (after the "switches to the Usage tab" test):

```typescript
  it("switches to the About tab and shows the changelog panel", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.resolve([]);
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "not_logged_in", email: null, organizationName: null, displayName: null });
      return Promise.resolve(null);
    });
    const user = userEvent.setup();
    render(<SettingsScreen onClose={vi.fn()} />);
    await user.click(screen.getByRole("tab", { name: "About" }));
    expect(await screen.findByText(/Current version|No changelog available\./)).toBeInTheDocument();
  });
```

(The assertion accepts either outcome because this test runs against the real bundled `CHANGELOG.md`, which is still the empty placeholder from Task 4 at this point in the plan — it will show "No changelog available." until the backfill script is run manually. Once real data exists, it'll show "Current version" instead; the test should keep passing either way rather than asserting placeholder-specific content.)

- [ ] **Step 2: Run the test to verify it fails**

```bash
pnpm --filter @atelier/desktop exec vitest run src/components/organisms/SettingsScreen.test.tsx -t "About tab"
```

Expected: FAIL — no tab named "About" exists yet.

- [ ] **Step 3: Add the About tab to SettingsScreen**

In `apps/desktop/src/components/organisms/SettingsScreen.tsx`, add the import (near the other organism imports, line 20):

```typescript
import { ChangelogPanel } from "@/components/organisms/ChangelogPanel";
```

Add the tab trigger (in the `TabsList`, after `integrations`, around line 85):

```tsx
            <TabsTrigger value="integrations">Integrations</TabsTrigger>
            <TabsTrigger value="about">About</TabsTrigger>
```

Add the tab content (after the `integrations` `TabsContent`, around line 260):

```tsx
            <TabsContent value="integrations" className="max-w-2xl">
              <IntegrationsTab />
            </TabsContent>

            <TabsContent value="about" className="max-w-2xl">
              <ChangelogPanel />
            </TabsContent>
```

- [ ] **Step 4: Run the test to verify it passes**

```bash
pnpm --filter @atelier/desktop exec vitest run src/components/organisms/SettingsScreen.test.tsx
```

Expected: PASS (all tests, including the new one).

- [ ] **Step 5: Run the full desktop suite + typecheck + build**

```bash
pnpm --filter @atelier/desktop typecheck
pnpm --filter @atelier/desktop test
pnpm --filter @atelier/desktop build
```

Expected: all pass, build succeeds.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/components/organisms/SettingsScreen.tsx apps/desktop/src/components/organisms/SettingsScreen.test.tsx
git commit -m "feat(desktop): add About tab with changelog panel to Settings"
```

---

## Manual follow-up (outside this plan's automated scope)

These steps involve a live, credential-bearing push to `main` and must be run by a human, not automated as part of plan execution:

1. **Run the backfill script once**, after this branch merges to `main`: `GITLAB_TOKEN=<a PAT with read_api scope> node scripts/backfill-changelog.mjs`, review the resulting `CHANGELOG.md`, commit, and push directly (or via a follow-up MR).
2. **Verify `$SEMANTIC_RELEASE_GITLAB_TOKEN`'s scopes** cover both `api`/`read_api` and `write_repository` before the next real tag pipeline runs — if the `changelog:sync` job's push step fails with 403, add `write_repository` to that group-level token.
3. **Watch the next real release's pipeline** to confirm `changelog:sync` runs after `semantic-release:release` and produces a clean commit on `main`.
