# GitHub Ticket Connector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add GitHub (github.com) as a third `TicketConnector` provider alongside GitLab and Jira, with a repo-scoped and an org-wide search query mode, and best-effort parent/children via GitHub's sub-issues API.

**Architecture:** Follows the existing ports-and-adapters pattern in `apps/backend/src/connectors/`: a new `github.ts` connector implements the same `TicketConnector` interface as `gitlab.ts`/`jira.ts`, registered in `registry.ts`. Query validation lives in a shared Zod schema (`packages/shared/src/types/githubQuery.ts`), mirroring `jiraQuery.ts` since both the frontend (raw-search textarea pre-population) and backend (org-mode search-qualifier building) need the same `buildGitHubSearch` function. A new `GitHubBoardForm.tsx` organism follows `GitLabBoardForm`'s scope-switch pattern and `JiraBoardForm`'s raw-query-toggle pattern.

**Tech Stack:** TypeScript, Zod, Vitest, React 19, `@testing-library/react`, plain `fetch` via the existing `safeFetch` SSRF guard (no new dependencies).

## Global Constraints

- github.com only — no GitHub Enterprise Server support. `baseUrl` from `ConnectionContext` is not used for the API root; the connector hardcodes `https://api.github.com`.
- Auth is `Authorization: Bearer <token>` — no email required (like GitLab, unlike Jira).
- Every GitHub API request must send `Accept: application/vnd.github+json` and `X-GitHub-Api-Version: 2026-03-10`.
- Exactly one of (`owner` + `repo`) or `org` must be set on a query — enforced by a Zod `.refine`.
- `parent`/`children` come from GitHub's sub-issues API (`GET .../issues/{n}/parent`, `GET .../issues/{n}/sub_issues`), fetched only in `getTicket` (never in `listTickets`, to avoid N+1 requests). A non-2xx response degrades to `null`/`[]` rather than throwing.
- All outbound requests go through the existing `safeFetch` (SSRF guard) — never call `fetch` directly.
- Out of scope: GHES, GitHub Apps/OAuth, pull requests as tickets, write-back (comments/status transitions), GraphQL API.

---

## File Structure

**Create:**
- `packages/shared/src/types/githubQuery.ts` — `GitHubQuerySchema`, `buildGitHubSearch`
- `packages/shared/src/types/githubQuery.test.ts`
- `apps/desktop/src/lib/githubQuery.ts` — thin re-export (mirrors `apps/desktop/src/lib/jiraQuery.ts`)
- `apps/desktop/src/lib/githubQuery.test.ts`
- `apps/backend/src/connectors/github.ts` — the connector
- `apps/backend/src/connectors/github.test.ts`
- `apps/desktop/src/components/organisms/GitHubBoardForm.tsx`
- `apps/desktop/src/components/organisms/GitHubBoardForm.test.tsx`

**Modify:**
- `packages/shared/src/types/connection.ts` — add `"github"` to `ProviderSchema`
- `packages/shared/src/types/connection.test.ts` — the existing "rejects an unknown provider" test uses `"github"` as its example of an invalid value; it must be changed to a still-invalid provider name
- `packages/shared/src/index.ts` — export the new `githubQuery.js`
- `apps/backend/src/connectors/registry.ts` — register `githubConnector`
- `apps/backend/src/connectors/registry.test.ts` — assert `getConnector("github")`
- `apps/desktop/src/components/organisms/QueryForm.tsx` — dispatch `"github"` to `GitHubBoardForm`
- `apps/desktop/src/components/organisms/IntegrationsTab.tsx` — add the `"github"` provider option, token hint text, base-URL pre-fill
- `apps/desktop/src/components/organisms/IntegrationsTab.test.tsx` — cover the new provider option

---

### Task 1: Shared — add `"github"` to `ProviderSchema`

**Files:**
- Modify: `packages/shared/src/types/connection.ts:3`
- Modify: `packages/shared/src/types/connection.test.ts:20-22`

**Interfaces:**
- Produces: `ProviderSchema` now accepts `"gitlab" | "jira" | "github"`; `Provider` type widens accordingly. All downstream tasks import `Provider`/`ProviderSchema` from `@atelier/shared`.

- [ ] **Step 1: Update the existing test that currently treats `"github"` as an invalid provider**

The test at `connection.test.ts:20-22` currently reads:
```ts
  it("rejects an unknown provider", () => {
    expect(() => ProviderSchema.parse("github")).toThrow();
  });
```
Change it to use a value that will remain invalid, and add a companion test asserting `"github"` is now accepted:
```ts
  it("accepts provider 'github'", () => {
    expect(ProviderSchema.safeParse("github").success).toBe(true);
  });

  it("rejects an unknown provider", () => {
    expect(() => ProviderSchema.parse("bitbucket")).toThrow();
  });
```
(Full `describe("ProviderSchema", ...)` block in `connection.test.ts:11-23` becomes:)
```ts
describe("ProviderSchema", () => {
  it("accepts gitlab", () => {
    expect(ProviderSchema.parse("gitlab")).toBe("gitlab");
  });

  it("accepts provider 'jira'", () => {
    expect(ProviderSchema.safeParse("jira").success).toBe(true);
  });

  it("accepts provider 'github'", () => {
    expect(ProviderSchema.safeParse("github").success).toBe(true);
  });

  it("rejects an unknown provider", () => {
    expect(() => ProviderSchema.parse("bitbucket")).toThrow();
  });
});
```

- [ ] **Step 2: Run the shared package tests to verify the new/changed assertions fail**

Run: `pnpm --filter @atelier/shared test -- connection.test.ts`
Expected: FAIL — `"accepts provider 'github'"` fails because `ProviderSchema` doesn't include `"github"` yet (the changed "rejects an unknown provider" test passes trivially since `"bitbucket"` was never valid).

- [ ] **Step 3: Add `"github"` to `ProviderSchema`**

In `packages/shared/src/types/connection.ts:3`, change:
```ts
export const ProviderSchema = z.enum(["gitlab", "jira"]);
```
to:
```ts
export const ProviderSchema = z.enum(["gitlab", "jira", "github"]);
```

- [ ] **Step 4: Run the shared package tests to verify they pass**

Run: `pnpm --filter @atelier/shared test -- connection.test.ts`
Expected: PASS (all `ProviderSchema` and `CreateConnectionSchema`/`UpdateConnectionSchema` tests green — those schemas reference `ProviderSchema` and need no changes of their own).

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/types/connection.ts packages/shared/src/types/connection.test.ts
git commit -m "feat(shared): add github to ProviderSchema"
```

---

### Task 2: Shared — `GitHubQuerySchema` + `buildGitHubSearch`

**Files:**
- Create: `packages/shared/src/types/githubQuery.ts`
- Create: `packages/shared/src/types/githubQuery.test.ts`
- Modify: `packages/shared/src/index.ts`

**Interfaces:**
- Consumes: nothing beyond `zod`.
- Produces: `GitHubQuerySchema` (Zod schema), `GitHubGuidedQuery` (its inferred type), `buildGitHubSearch(query: GitHubGuidedQuery): string`. Task 4 (backend connector) and Task 7 (frontend form, via the `apps/desktop/src/lib/githubQuery.ts` re-export from Task 3) both import these by name.

- [ ] **Step 1: Write the failing test file**

Create `packages/shared/src/types/githubQuery.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { GitHubQuerySchema, buildGitHubSearch } from "./githubQuery.js";

describe("GitHubQuerySchema", () => {
  it("accepts a repo-scoped query", () => {
    expect(GitHubQuerySchema.safeParse({ owner: "acme", repo: "widgets", state: "open" }).success).toBe(true);
  });

  it("accepts an org-scoped query", () => {
    expect(GitHubQuerySchema.safeParse({ org: "acme", labels: ["bug"] }).success).toBe(true);
  });

  it("rejects a query with neither owner+repo nor org", () => {
    expect(GitHubQuerySchema.safeParse({ state: "open" }).success).toBe(false);
  });

  it("rejects a query with both owner+repo and org", () => {
    expect(GitHubQuerySchema.safeParse({ owner: "acme", repo: "widgets", org: "acme" }).success).toBe(false);
  });

  it("rejects a repo-scoped query missing repo", () => {
    expect(GitHubQuerySchema.safeParse({ owner: "acme" }).success).toBe(false);
  });

  it("rejects an unknown state", () => {
    expect(GitHubQuerySchema.safeParse({ owner: "acme", repo: "widgets", state: "pending" }).success).toBe(false);
  });

  it("accepts a raw search string", () => {
    expect(GitHubQuerySchema.safeParse({ org: "acme", search: "is:issue is:open" }).success).toBe(true);
  });

  it("accepts a ticketNumber filter", () => {
    expect(
      GitHubQuerySchema.safeParse({ owner: "acme", repo: "widgets", ticketNumber: "42" }).success,
    ).toBe(true);
  });
});

describe("buildGitHubSearch", () => {
  it("always includes is:issue", () => {
    expect(buildGitHubSearch({})).toBe("is:issue");
  });

  it("adds an org qualifier", () => {
    expect(buildGitHubSearch({ org: "acme" })).toBe("is:issue org:acme");
  });

  it("adds an is:open qualifier for state open", () => {
    expect(buildGitHubSearch({ state: "open" })).toBe("is:issue is:open");
  });

  it("adds an is:closed qualifier for state closed", () => {
    expect(buildGitHubSearch({ state: "closed" })).toBe("is:issue is:closed");
  });

  it("omits a state qualifier for state all", () => {
    expect(buildGitHubSearch({ state: "all" })).toBe("is:issue");
  });

  it("adds one label qualifier per label", () => {
    expect(buildGitHubSearch({ labels: ["bug", "p1"] })).toBe('is:issue label:"bug" label:"p1"');
  });

  it("adds a milestone qualifier", () => {
    expect(buildGitHubSearch({ milestone: "v2" })).toBe('is:issue milestone:"v2"');
  });

  it("adds an assignee qualifier", () => {
    expect(buildGitHubSearch({ assignee: "octocat" })).toBe("is:issue assignee:octocat");
  });

  it("appends ticketNumber as a free-text term", () => {
    expect(buildGitHubSearch({ ticketNumber: "42" })).toBe("is:issue 42");
  });

  it("combines multiple qualifiers in a stable order", () => {
    expect(
      buildGitHubSearch({ org: "acme", state: "open", labels: ["bug"], milestone: "v2", assignee: "octocat" }),
    ).toBe('is:issue org:acme is:open label:"bug" milestone:"v2" assignee:octocat');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @atelier/shared test -- githubQuery.test.ts`
Expected: FAIL with "Cannot find module './githubQuery.js'" (or equivalent resolution error).

- [ ] **Step 3: Implement the schema and search-string builder**

Create `packages/shared/src/types/githubQuery.ts`:
```ts
import { z } from "zod";

export const GitHubQuerySchema = z
  .object({
    owner: z.string().optional(),
    repo: z.string().optional(),
    org: z.string().optional(),
    state: z.enum(["open", "closed", "all"]).optional(),
    labels: z.array(z.string()).optional(),
    milestone: z.string().optional(),
    assignee: z.string().optional(),
    ticketNumber: z.string().optional(),
    search: z.string().optional(), // raw GitHub search qualifiers; same escape hatch as Jira's `jql`
  })
  .refine((q) => Boolean(q.owner && q.repo) !== Boolean(q.org), {
    message: "exactly one of (owner + repo) or org is required",
  });

export type GitHubGuidedQuery = z.infer<typeof GitHubQuerySchema>;

// Builds a GitHub search-qualifier string from guided fields. Used by the backend
// (org-mode search) and the frontend (to pre-populate the raw-search textarea when
// switching from guided to raw mode) — same role as Jira's buildJql.
export function buildGitHubSearch(query: GitHubGuidedQuery): string {
  const clauses: string[] = ["is:issue"];
  if (query.org) clauses.push(`org:${query.org}`);
  if (query.state && query.state !== "all") clauses.push(`is:${query.state}`);
  if (query.labels?.length) clauses.push(...query.labels.map((l) => `label:"${l}"`));
  if (query.milestone) clauses.push(`milestone:"${query.milestone}"`);
  if (query.assignee) clauses.push(`assignee:${query.assignee}`);
  // GitHub search has no cross-repo issue-number qualifier; fall back to a free-text term.
  if (query.ticketNumber) clauses.push(query.ticketNumber);
  return clauses.join(" ");
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @atelier/shared test -- githubQuery.test.ts`
Expected: PASS (all 19 assertions green).

- [ ] **Step 5: Export the new module from the package entrypoint**

In `packages/shared/src/index.ts`, add (alphabetically near `jiraQuery.js` is fine, matching the existing list's loose grouping):
```ts
export * from "./types/githubQuery.js";
```
placed directly after the existing `export * from "./types/jiraQuery.js";` line.

- [ ] **Step 6: Run the full shared package test suite and typecheck**

Run: `pnpm --filter @atelier/shared test && pnpm --filter @atelier/shared typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/shared/src/types/githubQuery.ts packages/shared/src/types/githubQuery.test.ts packages/shared/src/index.ts
git commit -m "feat(shared): add GitHubQuerySchema and buildGitHubSearch"
```

---

### Task 3: Desktop — `githubQuery.ts` re-export

**Files:**
- Create: `apps/desktop/src/lib/githubQuery.ts`
- Create: `apps/desktop/src/lib/githubQuery.test.ts`

**Interfaces:**
- Consumes: `buildGitHubSearch`, `GitHubGuidedQuery` from `@atelier/shared` (Task 2).
- Produces: `apps/desktop/src/lib/githubQuery.ts` re-exporting the same names, for `GitHubBoardForm.tsx` (Task 7) to import from `@/lib/githubQuery` — matching how `JiraBoardForm.tsx` imports `buildJql` from `@/lib/jiraQuery`.

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/lib/githubQuery.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { buildGitHubSearch } from "./githubQuery.js";

describe("buildGitHubSearch", () => {
  it("always includes is:issue", () => {
    expect(buildGitHubSearch({})).toBe("is:issue");
  });

  it("adds an org qualifier", () => {
    expect(buildGitHubSearch({ org: "acme" })).toBe("is:issue org:acme");
  });

  it("combines multiple qualifiers", () => {
    expect(buildGitHubSearch({ org: "acme", state: "open", labels: ["bug"] })).toBe(
      'is:issue org:acme is:open label:"bug"',
    );
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- src/lib/githubQuery.test.ts`
Expected: FAIL — module `./githubQuery.js` not found.

- [ ] **Step 3: Implement the re-export**

Create `apps/desktop/src/lib/githubQuery.ts`:
```ts
export { buildGitHubSearch } from "@atelier/shared";
export type { GitHubGuidedQuery } from "@atelier/shared";
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- src/lib/githubQuery.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/githubQuery.ts apps/desktop/src/lib/githubQuery.test.ts
git commit -m "feat(desktop): re-export buildGitHubSearch for board forms"
```

---

### Task 4: Backend — GitHub connector core (repo-mode listing, get, test-connection)

**Files:**
- Create: `apps/backend/src/connectors/github.ts`
- Create: `apps/backend/src/connectors/github.test.ts`

**Interfaces:**
- Consumes: `ConnectionContext`, `TicketConnector` from `./types.js`; `safeFetch` from `./ssrf.js`; `Ticket`, `TicketRef`, `ListTicketsResponse` from `@atelier/shared`; `GitHubQuerySchema` from `@atelier/shared` (Task 2).
- Produces: `githubConnector: TicketConnector`, `normalizeIssue(raw: GitHubIssue, owner: string, repo: string): Ticket`, `GitHubQuerySchema` (re-exported, matching how `jira.ts` re-exports `JiraQuerySchema`). Task 5 extends this same file (org-mode search + parent/children); Task 6 imports `githubConnector` into `registry.ts`.

This task ships repo-mode listing and single-issue fetch with `parent: null, children: []` (a valid, fully-working intermediate state); Task 5 upgrades `getTicket` to populate them via the sub-issues API and adds org-mode search.

- [ ] **Step 1: Write the failing test file (repo-mode + normalizeIssue + testConnection + validateQuery)**

Create `apps/backend/src/connectors/github.test.ts`:
```ts
import { describe, it, expect, vi, afterEach } from "vitest";
import { githubConnector, normalizeIssue, GitHubQuerySchema } from "./github.js";

const conn = { baseUrl: "https://ignored.example.com", token: "ghp_secret" };

const rawIssue = {
  id: 991,
  number: 42,
  title: "Fix the bug",
  body: "Steps to reproduce",
  state: "open",
  html_url: "https://github.com/acme/widgets/issues/42",
  labels: [{ name: "bug" }, { name: "backend" }],
  assignee: { login: "alice" },
  user: { login: "bob" },
  milestone: { title: "v1" },
};

function mockFetch(...responses: Array<{ body: unknown; headers?: Record<string, string>; ok?: boolean; status?: number }>) {
  const fn = vi.fn();
  for (const r of responses) {
    fn.mockResolvedValueOnce({
      ok: r.ok ?? true,
      status: r.status ?? 200,
      statusText: "",
      json: async () => r.body,
      headers: new Headers(r.headers ?? {}),
    });
  }
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GitHubQuerySchema", () => {
  it("accepts a repo-scoped query", () => {
    expect(GitHubQuerySchema.parse({ owner: "acme", repo: "widgets" })).toMatchObject({ owner: "acme", repo: "widgets" });
  });

  it("rejects a query with neither owner+repo nor org", () => {
    expect(() => GitHubQuerySchema.parse({})).toThrow();
  });
});

describe("normalizeIssue", () => {
  it("maps a full GitHub issue to a normalized Ticket", () => {
    expect(normalizeIssue(rawIssue, "acme", "widgets")).toEqual({
      id: "acme/widgets/42",
      key: "acme/widgets#42",
      title: "Fix the bug",
      description: "Steps to reproduce",
      status: "open",
      url: "https://github.com/acme/widgets/issues/42",
      assignee: "alice",
      author: "bob",
      milestone: "v1",
      labels: ["bug", "backend"],
      parent: null,
      children: [],
    });
  });

  it("defaults a missing body to an empty string", () => {
    expect(normalizeIssue({ ...rawIssue, body: null }, "acme", "widgets").description).toBe("");
  });

  it("yields a null assignee when unassigned", () => {
    expect(normalizeIssue({ ...rawIssue, assignee: null }, "acme", "widgets").assignee).toBeNull();
  });

  it("yields a null milestone when absent", () => {
    expect(normalizeIssue({ ...rawIssue, milestone: null }, "acme", "widgets").milestone).toBeNull();
  });

  it("yields empty labels when none", () => {
    expect(normalizeIssue({ ...rawIssue, labels: undefined }, "acme", "widgets").labels).toEqual([]);
  });

  it("encodes owner/repo/number into the opaque id", () => {
    expect(normalizeIssue(rawIssue, "acme", "widgets").id).toBe("acme/widgets/42");
  });
});

describe("githubConnector.listTickets (repo mode)", () => {
  it("fetches repo issues with the bearer token and required headers", async () => {
    const fetchFn = mockFetch({ body: [rawIssue] });
    const result = await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets", state: "open" });

    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].key).toBe("acme/widgets#42");
    expect(result.isLast).toBe(true);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toContain("/repos/acme/widgets/issues");
    expect(url).toContain("state=open");
    expect(init.headers.Authorization).toBe("Bearer ghp_secret");
    expect(init.headers.Accept).toBe("application/vnd.github+json");
    expect(init.headers["X-GitHub-Api-Version"]).toBe("2026-03-10");
  });

  it("filters out pull requests from the issues list", async () => {
    mockFetch({ body: [rawIssue, { ...rawIssue, number: 43, pull_request: {} }] });
    const result = await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" });
    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].key).toBe("acme/widgets#42");
  });

  it("joins labels into a comma-separated param", async () => {
    const fetchFn = mockFetch({ body: [] });
    await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets", labels: ["bug", "p1"] });
    expect(decodeURIComponent(fetchFn.mock.calls[0][0])).toContain("labels=bug,p1");
  });

  it("maps milestone and assignee to their GitHub params", async () => {
    const fetchFn = mockFetch({ body: [] });
    await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets", milestone: "v1", assignee: "alice" });
    const url = decodeURIComponent(fetchFn.mock.calls[0][0]);
    expect(url).toContain("milestone=v1");
    expect(url).toContain("assignee=alice");
  });

  it("returns nextPageToken parsed from the Link response header", async () => {
    mockFetch({
      body: [rawIssue],
      headers: { link: '<https://api.github.com/repos/acme/widgets/issues?page=2>; rel="next"' },
    });
    const result = await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" });
    expect(result.nextPageToken).toBe("2");
    expect(result.isLast).toBe(false);
  });

  it("reports isLast: true when the Link header has no next page", async () => {
    mockFetch({ body: [rawIssue] });
    const result = await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" });
    expect(result.isLast).toBe(true);
    expect(result.nextPageToken).toBeUndefined();
  });

  it("passes pageToken as the page query param", async () => {
    const fetchFn = mockFetch({ body: [] });
    await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" }, "3");
    expect(fetchFn.mock.calls[0][0]).toContain("page=3");
  });

  it("fetches a single issue directly when ticketNumber is set, skipping the list endpoint", async () => {
    const fetchFn = mockFetch({ body: rawIssue }, { body: null, ok: false, status: 404 }, { body: null, ok: false, status: 404 });
    const result = await githubConnector.listTickets(conn, { owner: "acme", repo: "widgets", ticketNumber: "42" });
    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].key).toBe("acme/widgets#42");
    expect(result.isLast).toBe(true);
    expect(fetchFn.mock.calls[0][0]).toContain("/repos/acme/widgets/issues/42");
  });

  it("throws when the provider responds with an error status", async () => {
    mockFetch({ body: { message: "Bad credentials" }, ok: false, status: 401 });
    await expect(githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" })).rejects.toThrow();
  });

  it("does not follow a redirect to a private target and rejects instead", async () => {
    const fetchFn = mockFetch({
      body: { secret: "metadata" },
      ok: false,
      status: 302,
      headers: { location: "http://169.254.169.254/latest/meta-data" },
    });
    await expect(githubConnector.listTickets(conn, { owner: "acme", repo: "widgets" })).rejects.toThrow(/redirect/);
    expect(fetchFn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: "manual" }));
  });
});

describe("githubConnector.getTicket", () => {
  it("splits the opaque id and fetches the single issue, with empty parent/children when neither endpoint returns data", async () => {
    mockFetch(
      { body: rawIssue },
      { body: null, ok: false, status: 404 },
      { body: null, ok: false, status: 404 },
    );
    const ticket = await githubConnector.getTicket(conn, "acme/widgets/42");
    expect(ticket.id).toBe("acme/widgets/42");
    expect(ticket.parent).toBeNull();
    expect(ticket.children).toEqual([]);
  });
});

describe("githubConnector.testConnection", () => {
  it("resolves when /user returns ok", async () => {
    mockFetch({ body: { login: "alice" } });
    await expect(githubConnector.testConnection(conn)).resolves.toBeUndefined();
  });

  it("throws when /user is unauthorized", async () => {
    mockFetch({ body: { message: "Bad credentials" }, ok: false, status: 401 });
    await expect(githubConnector.testConnection(conn)).rejects.toThrow();
  });
});

describe("githubConnector.validateQuery", () => {
  it("returns the parsed query for a valid repo-scoped query", () => {
    expect(githubConnector.validateQuery({ owner: "acme", repo: "widgets" })).toMatchObject({ owner: "acme" });
  });

  it("throws for a query with neither repo nor org scope", () => {
    expect(() => githubConnector.validateQuery({})).toThrow();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @atelier/backend test -- github.test.ts`
Expected: FAIL — `./github.js` module not found.

- [ ] **Step 3: Implement the connector (repo-mode only; org-mode and real sub-issues come in Task 5)**

Create `apps/backend/src/connectors/github.ts`:
```ts
import { z } from "zod";
import type { Ticket, TicketRef, ListTicketsResponse } from "@atelier/shared";
import { GitHubQuerySchema } from "@atelier/shared";
import type { ConnectionContext, TicketConnector } from "./types.js";
import { safeFetch } from "./ssrf.js";

export { GitHubQuerySchema };

type GitHubQuery = z.infer<typeof GitHubQuerySchema>;

const API_ROOT = "https://api.github.com";
const API_VERSION = "2026-03-10";

interface GitHubIssue {
  id: number;
  number: number;
  title: string;
  body: string | null;
  state: string;
  html_url: string;
  user?: { login: string } | null;
  assignee?: { login: string } | null;
  labels?: Array<{ name: string } | string>;
  milestone?: { title: string } | null;
  pull_request?: unknown;
  repository_url?: string;
}

function githubHeaders(conn: ConnectionContext): Record<string, string> {
  return {
    Authorization: `Bearer ${conn.token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
  };
}

function isPullRequest(issue: GitHubIssue): boolean {
  return issue.pull_request != null;
}

function parseNextPage(linkHeader: string | null): string | undefined {
  if (!linkHeader) return undefined;
  const next = linkHeader.split(",").find((part) => part.includes('rel="next"'));
  if (!next) return undefined;
  const match = next.match(/<([^>]+)>/);
  if (!match) return undefined;
  return new URL(match[1]).searchParams.get("page") ?? undefined;
}

export function normalizeIssue(raw: GitHubIssue, owner: string, repo: string): Ticket {
  return {
    id: `${owner}/${repo}/${raw.number}`,
    key: `${owner}/${repo}#${raw.number}`,
    title: raw.title,
    description: raw.body ?? "",
    status: raw.state,
    url: raw.html_url,
    assignee: raw.assignee?.login ?? null,
    author: raw.user?.login ?? null,
    milestone: raw.milestone?.title ?? null,
    labels: (raw.labels ?? []).map((l) => (typeof l === "string" ? l : l.name)),
    parent: null,
    children: [],
  };
}

function toTicketRef(raw: GitHubIssue): TicketRef {
  return { id: String(raw.number), key: `#${raw.number}`, title: raw.title };
}

async function githubFetch(url: string, conn: ConnectionContext): Promise<Response> {
  const res = await safeFetch(url, { headers: githubHeaders(conn) });
  if (!res.ok) throw new Error(`GitHub API error: ${res.status} ${res.statusText}`);
  return res;
}

async function getTicketByRef(conn: ConnectionContext, owner: string, repo: string, number: string): Promise<Ticket> {
  const res = await githubFetch(`${API_ROOT}/repos/${owner}/${repo}/issues/${number}`, conn);
  const issue = (await res.json()) as GitHubIssue;
  const ticket = normalizeIssue(issue, owner, repo);
  const [parent, children] = await Promise.all([
    fetchParent(conn, owner, repo, number),
    fetchSubIssues(conn, owner, repo, number),
  ]);
  return { ...ticket, parent, children };
}

async function fetchParent(conn: ConnectionContext, owner: string, repo: string, number: string): Promise<TicketRef | null> {
  const res = await safeFetch(`${API_ROOT}/repos/${owner}/${repo}/issues/${number}/parent`, { headers: githubHeaders(conn) });
  if (!res.ok) return null; // 404/410: no parent, or sub-issues not enabled for this repo
  return toTicketRef((await res.json()) as GitHubIssue);
}

async function fetchSubIssues(conn: ConnectionContext, owner: string, repo: string, number: string): Promise<TicketRef[]> {
  const res = await safeFetch(`${API_ROOT}/repos/${owner}/${repo}/issues/${number}/sub_issues`, { headers: githubHeaders(conn) });
  if (!res.ok) return [];
  return ((await res.json()) as GitHubIssue[]).map(toTicketRef);
}

async function listRepoIssues(conn: ConnectionContext, q: GitHubQuery, pageToken?: string): Promise<ListTicketsResponse> {
  if (q.ticketNumber) {
    const ticket = await getTicketByRef(conn, q.owner!, q.repo!, q.ticketNumber);
    return { tickets: [ticket], isLast: true };
  }

  const params = new URLSearchParams();
  if (q.state) params.set("state", q.state);
  if (q.labels?.length) params.set("labels", q.labels.join(","));
  if (q.milestone) params.set("milestone", q.milestone);
  if (q.assignee) params.set("assignee", q.assignee);
  params.set("per_page", "50");
  params.set("page", pageToken ?? "1");

  const res = await githubFetch(`${API_ROOT}/repos/${q.owner}/${q.repo}/issues?${params}`, conn);
  const issues = (await res.json()) as GitHubIssue[];
  const nextPageToken = parseNextPage(res.headers.get("link"));
  return {
    tickets: issues.filter((i) => !isPullRequest(i)).map((i) => normalizeIssue(i, q.owner!, q.repo!)),
    nextPageToken,
    isLast: !nextPageToken,
  };
}

export const githubConnector: TicketConnector = {
  provider: "github",

  validateQuery(params: unknown): GitHubQuery {
    return GitHubQuerySchema.parse(params);
  },

  async listTickets(conn: ConnectionContext, query: unknown, pageToken?: string): Promise<ListTicketsResponse> {
    const q = GitHubQuerySchema.parse(query);
    return listRepoIssues(conn, q, pageToken);
  },

  async getTicket(conn: ConnectionContext, id: string): Promise<Ticket> {
    const [owner, repo, number] = String(id).split("/");
    return getTicketByRef(conn, owner, repo, number);
  },

  async testConnection(conn: ConnectionContext): Promise<void> {
    await githubFetch(`${API_ROOT}/user`, conn);
  },
};
```

Note: `provider: "github"` will not typecheck against `TicketConnector["provider"]: Provider` until Task 1's `ProviderSchema` change is picked up — Task 1 runs first in this plan, so this is already satisfied by the time this step executes.

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @atelier/backend test -- github.test.ts`
Expected: PASS (all tests in the file green — org-mode is not yet implemented, so no test above exercises `org` queries beyond schema-level rejection already covered by Task 2's shared tests).

- [ ] **Step 5: Typecheck the backend package**

Run: `pnpm --filter @atelier/backend typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/backend/src/connectors/github.ts apps/backend/src/connectors/github.test.ts
git commit -m "feat(backend): add GitHub connector (repo-mode listing, get, test-connection)"
```

---

### Task 5: Backend — org-mode search + real sub-issues parent/children

**Files:**
- Modify: `apps/backend/src/connectors/github.ts`
- Modify: `apps/backend/src/connectors/github.test.ts`

**Interfaces:**
- Consumes: `buildGitHubSearch` from `@atelier/shared` (Task 2); everything already defined in Task 4 (`githubHeaders`, `githubFetch`, `toTicketRef`, `normalizeIssue`, `fetchParent`, `fetchSubIssues`, `getTicketByRef`).
- Produces: `githubConnector.listTickets` now dispatches org-mode queries to GitHub's search API; `githubConnector.getTicket` already wires `fetchParent`/`fetchSubIssues` from Task 4, so this task's tests exercise the success path (Task 4 only tested the 404-degrades-to-empty path).

- [ ] **Step 1: Add failing tests for org-mode search and successful parent/children**

Append to `apps/backend/src/connectors/github.test.ts`:
```ts
describe("githubConnector.listTickets (org mode)", () => {
  it("calls the search API with a qualifier string built from guided fields", async () => {
    const fetchFn = mockFetch({ body: { items: [{ ...rawIssue, repository_url: "https://api.github.com/repos/acme/widgets" }], total_count: 1 } });
    const result = await githubConnector.listTickets(conn, { org: "acme", state: "open", labels: ["bug"] });

    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].key).toBe("acme/widgets#42");
    const url = decodeURIComponent(fetchFn.mock.calls[0][0]);
    expect(url).toContain("/search/issues?q=");
    expect(url).toContain("is:issue org:acme is:open label:\"bug\"");
  });

  it("uses the raw search string when provided instead of building one", async () => {
    const fetchFn = mockFetch({ body: { items: [], total_count: 0 } });
    await githubConnector.listTickets(conn, { org: "acme", search: "is:issue custom qualifier" });
    const url = decodeURIComponent(fetchFn.mock.calls[0][0]);
    expect(url).toContain("q=is:issue custom qualifier");
  });

  it("derives owner/repo from repository_url for each search result", async () => {
    mockFetch({ body: { items: [{ ...rawIssue, repository_url: "https://api.github.com/repos/other-org/other-repo" }], total_count: 1 } });
    const result = await githubConnector.listTickets(conn, { org: "acme" });
    expect(result.tickets[0].id).toBe("other-org/other-repo/42");
  });

  it("reports isLast: true once total_count is reached", async () => {
    mockFetch({ body: { items: [rawIssue], total_count: 1 } });
    const result = await githubConnector.listTickets(conn, { org: "acme" });
    expect(result.isLast).toBe(true);
    expect(result.nextPageToken).toBeUndefined();
  });

  it("returns a nextPageToken when more results remain", async () => {
    mockFetch({ body: { items: [rawIssue], total_count: 200 } });
    const result = await githubConnector.listTickets(conn, { org: "acme" }, "1");
    expect(result.isLast).toBe(false);
    expect(result.nextPageToken).toBe("2");
  });

  it("caps pagination at GitHub's 1000-result search limit", async () => {
    mockFetch({ body: { items: [rawIssue], total_count: 5000 } });
    const result = await githubConnector.listTickets(conn, { org: "acme" }, "20");
    expect(result.isLast).toBe(true);
  });

  it("accepts an org query with no additional filters (org itself is the scope)", () => {
    expect(() => githubConnector.validateQuery({ org: "acme" })).not.toThrow();
  });
});

describe("githubConnector.getTicket — parent/children success path", () => {
  it("populates parent and children when both endpoints return data", async () => {
    mockFetch(
      { body: rawIssue },
      { body: { ...rawIssue, number: 10, title: "Epic" } },
      { body: [{ ...rawIssue, number: 43, title: "Sub A" }, { ...rawIssue, number: 44, title: "Sub B" }] },
    );
    const ticket = await githubConnector.getTicket(conn, "acme/widgets/42");
    expect(ticket.parent).toEqual({ id: "10", key: "#10", title: "Epic" });
    expect(ticket.children).toEqual([
      { id: "43", key: "#43", title: "Sub A" },
      { id: "44", key: "#44", title: "Sub B" },
    ]);
  });
});
```

- [ ] **Step 2: Run the test to verify the new org-mode assertions fail**

Run: `pnpm --filter @atelier/backend test -- github.test.ts`
Expected: FAIL — `listTickets` with `{ org: "acme" }` currently throws because `listRepoIssues` dereferences `q.owner!`/`q.repo!` as `undefined` and calls a malformed URL (or the org-mode tests fail on URL/shape assertions). The parent/children success test should already PASS since Task 4 wired `fetchParent`/`fetchSubIssues` — verify it passes; if the whole file fails to run due to the org-mode error, confirm via `-t "parent/children success path"` in isolation:
Run: `pnpm --filter @atelier/backend test -- github.test.ts -t "parent and children"`
Expected: PASS (this confirms Task 4's wiring already works; only org-mode is new in this step).

- [ ] **Step 3: Implement org-mode search dispatch**

In `apps/backend/src/connectors/github.ts`:

1. Add the import:
```ts
import { GitHubQuerySchema, buildGitHubSearch } from "@atelier/shared";
```
(replacing the Task 4 import line that only had `GitHubQuerySchema`).

2. Add a helper to resolve the effective search string and the search-mode fetcher, placed after `listRepoIssues`:
```ts
function resolveSearch(q: GitHubQuery): string {
  return q.search ?? buildGitHubSearch(q);
}

async function searchOrgIssues(conn: ConnectionContext, q: GitHubQuery, pageToken?: string): Promise<ListTicketsResponse> {
  const page = Number(pageToken ?? "1");
  const params = new URLSearchParams({ q: resolveSearch(q), per_page: "50", page: String(page) });
  const res = await githubFetch(`${API_ROOT}/search/issues?${params}`, conn);
  const data = (await res.json()) as { items: GitHubIssue[]; total_count: number };
  const seen = page * 50;
  const isLast = seen >= data.total_count || seen >= 1000; // GitHub search caps at 1000 total results
  return {
    tickets: data.items.map((i) => {
      const [owner, repo] = (i.repository_url ?? "").split("/").slice(-2);
      return normalizeIssue(i, owner, repo);
    }),
    nextPageToken: isLast ? undefined : String(page + 1),
    isLast,
  };
}
```

3. Update `listTickets` in the `githubConnector` object to dispatch:
```ts
  async listTickets(conn: ConnectionContext, query: unknown, pageToken?: string): Promise<ListTicketsResponse> {
    const q = GitHubQuerySchema.parse(query);
    return q.org ? searchOrgIssues(conn, q, pageToken) : listRepoIssues(conn, q, pageToken);
  },
```

`validateQuery` needs no change here: unlike Jira (where every guided field is optional and an empty JQL is a real possibility that must be rejected), GitHub org-mode queries always carry a mandatory `org` value enforced by the schema's `.refine` — `buildGitHubSearch` therefore always emits at least `is:issue org:<value>`, so there is no empty-query case left to guard against. `Task 4`'s `validateQuery(params) { return GitHubQuerySchema.parse(params); }` is already correct and stays as-is.

- [ ] **Step 4: Run the full test file to verify it passes**

Run: `pnpm --filter @atelier/backend test -- github.test.ts`
Expected: PASS (all tests from Task 4 and Task 5 green).

- [ ] **Step 5: Typecheck the backend package**

Run: `pnpm --filter @atelier/backend typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/backend/src/connectors/github.ts apps/backend/src/connectors/github.test.ts
git commit -m "feat(backend): add org-wide search mode to the GitHub connector"
```

---

### Task 6: Backend — registry wiring

**Files:**
- Modify: `apps/backend/src/connectors/registry.ts`
- Modify: `apps/backend/src/connectors/registry.test.ts`

**Interfaces:**
- Consumes: `githubConnector` from `./github.js` (Task 4/5).
- Produces: `getConnector("github")` returns `githubConnector`. Nothing downstream in this plan depends on this beyond the route layer (`apps/backend/src/routes/connections.ts`), which is already provider-agnostic and needs no change.

- [ ] **Step 1: Write the failing test**

In `apps/backend/src/connectors/registry.test.ts`, add the import and a test:
```ts
import { githubConnector } from "./github.js";
```
```ts
  it("returns github connector for github", () => {
    expect(getConnector("github")).toBe(githubConnector);
  });
```
placed after the existing `"returns jira connector for jira"` test.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @atelier/backend test -- registry.test.ts`
Expected: FAIL — `getConnector("github")` throws `No ticket connector for provider: github`.

- [ ] **Step 3: Register the connector**

In `apps/backend/src/connectors/registry.ts`:
```ts
import type { TicketConnector } from "./types.js";
import { gitlabConnector } from "./gitlab.js";
import { jiraConnector } from "./jira.js";
import { githubConnector } from "./github.js";

const connectors: Record<string, TicketConnector> = {
  gitlab: gitlabConnector,
  jira:   jiraConnector,
  github: githubConnector,
};

export function getConnector(provider: string): TicketConnector {
  const connector = connectors[provider];
  if (!connector) throw new Error(`No ticket connector for provider: ${provider}`);
  return connector;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @atelier/backend test -- registry.test.ts`
Expected: PASS.

- [ ] **Step 5: Run the full backend test suite**

Run: `pnpm --filter @atelier/backend test`
Expected: PASS (all connector + route tests green).

- [ ] **Step 6: Commit**

```bash
git add apps/backend/src/connectors/registry.ts apps/backend/src/connectors/registry.test.ts
git commit -m "feat(backend): register the GitHub connector"
```

---

### Task 7: Frontend — `GitHubBoardForm` organism + `QueryForm` wiring

**Files:**
- Create: `apps/desktop/src/components/organisms/GitHubBoardForm.tsx`
- Create: `apps/desktop/src/components/organisms/GitHubBoardForm.test.tsx`
- Modify: `apps/desktop/src/components/organisms/QueryForm.tsx`

**Interfaces:**
- Consumes: `str`, `buildQuery`, `parseLabels`, `boardFieldClass`, `boardLabelClass` from `@/lib/boardQuery` (existing); `buildGitHubSearch` from `@/lib/githubQuery` (Task 3). Same `{ value, onChange }` props contract as `GitLabBoardForm`/`JiraBoardForm`.
- Produces: `GitHubBoardForm` component, wired into `QueryForm`'s provider switch.

- [ ] **Step 1: Write the failing test file**

Create `apps/desktop/src/components/organisms/GitHubBoardForm.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GitHubBoardForm } from "./GitHubBoardForm";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select/Switch rely on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

describe("GitHubBoardForm", () => {
  it("renders repo-mode fields by default", () => {
    render(<GitHubBoardForm value={{}} onChange={vi.fn()} />);
    expect(screen.getByLabelText("Owner")).toBeInTheDocument();
    expect(screen.getByLabelText("Repo")).toBeInTheDocument();
    expect(screen.queryByLabelText("Org")).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument(); // raw-search toggle is org-mode only
  });

  it("derives org scope from an initial org value", () => {
    render(<GitHubBoardForm value={{ org: "acme" }} onChange={vi.fn()} />);
    expect(screen.getByLabelText("Org")).toBeInTheDocument();
    expect(screen.queryByLabelText("Owner")).not.toBeInTheDocument();
  });

  it("emits owner and repo when typed in repo mode", () => {
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Owner"), { target: { value: "acme" } });
    expect(onChange).toHaveBeenLastCalledWith({ owner: "acme" });
  });

  it("switches scope to org and drops owner/repo", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ owner: "acme", repo: "widgets" }} onChange={onChange} />);
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(screen.getByRole("option", { name: "Org" }));
    fireEvent.change(screen.getByLabelText("Org"), { target: { value: "acme" } });
    expect(onChange).toHaveBeenLastCalledWith({ org: "acme" });
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0]).not.toHaveProperty("owner");
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0]).not.toHaveProperty("repo");
  });

  it("shows the raw-search toggle only in org mode", () => {
    render(<GitHubBoardForm value={{ org: "acme" }} onChange={vi.fn()} />);
    expect(screen.getByRole("switch")).toBeInTheDocument();
  });

  it("switches to raw-search mode and pre-populates it from guided fields", async () => {
    const user = userEvent.setup();
    render(<GitHubBoardForm value={{ org: "acme", state: "open", labels: ["bug"] }} onChange={vi.fn()} />);
    await user.click(screen.getByRole("switch"));
    const textarea = screen.getByLabelText("Search") as HTMLTextAreaElement;
    expect(textarea.value).toBe('is:issue org:acme is:open label:"bug"');
  });

  it("calls onChange with { search } when pre-populating on switch to raw mode", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ org: "acme" }} onChange={onChange} />);
    await user.click(screen.getByRole("switch"));
    const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(lastCall).toHaveProperty("search");
    expect(lastCall).not.toHaveProperty("state");
  });

  it("switches back to guided mode when the raw-search toggle is turned off", async () => {
    const user = userEvent.setup();
    render(<GitHubBoardForm value={{ org: "acme", search: "is:issue org:acme" }} onChange={vi.fn()} />);
    expect(screen.getByLabelText("Search")).toBeInTheDocument();
    await user.click(screen.getByRole("switch"));
    expect(screen.queryByLabelText("Search")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Org")).toBeInTheDocument();
  });

  it("parses comma-separated labels into an array", () => {
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ owner: "acme", repo: "widgets" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Labels"), { target: { value: "bug, p1" } });
    expect(onChange).toHaveBeenLastCalledWith({ owner: "acme", repo: "widgets", labels: ["bug", "p1"] });
  });

  it("emits ticketNumber when typed", () => {
    const onChange = vi.fn();
    render(<GitHubBoardForm value={{ owner: "acme", repo: "widgets" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Ticket Number"), { target: { value: "39" } });
    expect(onChange).toHaveBeenLastCalledWith({ owner: "acme", repo: "widgets", ticketNumber: "39" });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- GitHubBoardForm.test.tsx`
Expected: FAIL — module `./GitHubBoardForm` not found.

- [ ] **Step 3: Implement `GitHubBoardForm`**

Create `apps/desktop/src/components/organisms/GitHubBoardForm.tsx`:
```tsx
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { buildGitHubSearch } from "@/lib/githubQuery";
import { str, buildQuery, parseLabels, boardFieldClass, boardLabelClass } from "@/lib/boardQuery";

type Props = {
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
};

type Scope = "repo" | "org";

const fieldClass = boardFieldClass;
const triggerClass = "w-full font-mono text-[10px]";
const labelClass = boardLabelClass;

export function GitHubBoardForm({ value, onChange }: Props) {
  const [scope, setScope] = useState<Scope>(value.org ? "org" : "repo");
  const [searchMode, setSearchMode] = useState(typeof value.search === "string");
  const [searchText, setSearchText] = useState(str(value.search));

  const labels = Array.isArray(value.labels) ? (value.labels as string[]).join(", ") : "";

  function build(patch: Record<string, unknown>): void {
    onChange(buildQuery(value, patch));
  }

  function setScopeTo(nextScope: Scope): void {
    setScope(nextScope);
    const { owner, repo, org, ...rest } = value;
    void owner;
    void repo;
    void org;
    onChange(rest);
  }

  function setLabels(raw: string): void {
    build({ labels: parseLabels(raw) });
  }

  function toggleSearch(enabled: boolean): void {
    if (enabled) {
      const composed = buildGitHubSearch({
        org: str(value.org) || undefined,
        state: (str(value.state) || undefined) as "open" | "closed" | "all" | undefined,
        labels: Array.isArray(value.labels) ? (value.labels as string[]) : undefined,
        milestone: str(value.milestone) || undefined,
        assignee: str(value.assignee) || undefined,
      });
      setSearchText(composed);
      setSearchMode(true);
      onChange({ org: value.org, search: composed });
    } else {
      const { search: _, ...rest } = value;
      setSearchMode(false);
      onChange(rest);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="github-scope" className={labelClass}>
          Scope
        </Label>
        <Select value={scope} onValueChange={(v) => setScopeTo(v as Scope)}>
          <SelectTrigger id="github-scope" className={triggerClass}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="repo">Repo</SelectItem>
            <SelectItem value="org">Org</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {scope === "repo" ? (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor="github-owner" className={labelClass}>
              Owner
            </Label>
            <Input
              id="github-owner"
              type="text"
              value={str(value.owner)}
              onChange={(e) => build({ owner: e.target.value })}
              placeholder="acme"
              className={fieldClass}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="github-repo" className={labelClass}>
              Repo
            </Label>
            <Input
              id="github-repo"
              type="text"
              value={str(value.repo)}
              onChange={(e) => build({ repo: e.target.value })}
              placeholder="widgets"
              className={fieldClass}
            />
          </div>
        </>
      ) : (
        <div className="flex items-center gap-2">
          <Switch id="github-search-mode" checked={searchMode} onCheckedChange={toggleSearch} />
          <Label htmlFor="github-search-mode" className={labelClass}>
            Raw search
          </Label>
        </div>
      )}

      {scope === "org" && searchMode ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="github-search" className={labelClass}>
            Search
          </Label>
          <Textarea
            id="github-search"
            rows={4}
            className="font-mono text-[10px] resize-none"
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value);
              onChange({ org: value.org, search: e.target.value });
            }}
          />
        </div>
      ) : (
        <>
          {scope === "org" && (
            <div className="flex flex-col gap-1">
              <Label htmlFor="github-org" className={labelClass}>
                Org
              </Label>
              <Input
                id="github-org"
                type="text"
                value={str(value.org)}
                onChange={(e) => build({ org: e.target.value })}
                placeholder="acme"
                className={fieldClass}
              />
            </div>
          )}

          <div className="flex flex-col gap-1">
            <Label htmlFor="github-state" className={labelClass}>
              State
            </Label>
            <Select
              value={str(value.state) || "all"}
              onValueChange={(v) => build({ state: v === "all" ? "" : v })}
            >
              <SelectTrigger id="github-state" className={triggerClass}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any</SelectItem>
                <SelectItem value="open">Open</SelectItem>
                <SelectItem value="closed">Closed</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor="github-labels" className={labelClass}>
              Labels
            </Label>
            <Input
              id="github-labels"
              type="text"
              value={labels}
              onChange={(e) => setLabels(e.target.value)}
              placeholder="bug, p1"
              className={fieldClass}
            />
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor="github-milestone" className={labelClass}>
              Milestone
            </Label>
            <Input
              id="github-milestone"
              type="text"
              value={str(value.milestone)}
              onChange={(e) => build({ milestone: e.target.value })}
              className={fieldClass}
            />
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor="github-assignee" className={labelClass}>
              Assignee
            </Label>
            <Input
              id="github-assignee"
              type="text"
              value={str(value.assignee)}
              onChange={(e) => build({ assignee: e.target.value })}
              className={fieldClass}
            />
          </div>

          {scope === "repo" && (
            <div className="flex flex-col gap-1">
              <Label htmlFor="github-ticket-number" className={labelClass}>
                Ticket Number
              </Label>
              <Input
                id="github-ticket-number"
                type="text"
                value={str(value.ticketNumber)}
                onChange={(e) => build({ ticketNumber: e.target.value })}
                placeholder="42"
                className={fieldClass}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- GitHubBoardForm.test.tsx`
Expected: PASS.

- [ ] **Step 5: Wire `GitHubBoardForm` into `QueryForm`**

In `apps/desktop/src/components/organisms/QueryForm.tsx`:
```tsx
import type { Provider } from "@atelier/shared";
import { GitLabBoardForm } from "./GitLabBoardForm";
import { JiraBoardForm } from "./JiraBoardForm";
import { GitHubBoardForm } from "./GitHubBoardForm";

type Query = Record<string, unknown>;

// Routes to the per-provider query builder for a board's connection.
export function QueryForm({
  provider,
  value,
  onChange,
}: {
  provider: Provider;
  value: Query;
  onChange: (next: Query) => void;
}) {
  switch (provider) {
    case "gitlab":
      return <GitLabBoardForm value={value} onChange={onChange} />;
    case "jira":
      return <JiraBoardForm value={value} onChange={onChange} />;
    case "github":
      return <GitHubBoardForm value={value} onChange={onChange} />;
  }
}
```

- [ ] **Step 6: Run the full desktop component test suite for touched files**

Run: `pnpm --filter @atelier/desktop test -- GitHubBoardForm GitLabBoardForm JiraBoardForm`
Expected: PASS.

- [ ] **Step 7: Typecheck the desktop package**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src/components/organisms/GitHubBoardForm.tsx apps/desktop/src/components/organisms/GitHubBoardForm.test.tsx apps/desktop/src/components/organisms/QueryForm.tsx
git commit -m "feat(desktop): add GitHubBoardForm and wire it into QueryForm"
```

---

### Task 8: Frontend — `IntegrationsTab` provider wiring

**Files:**
- Modify: `apps/desktop/src/components/organisms/IntegrationsTab.tsx`
- Modify: `apps/desktop/src/components/organisms/IntegrationsTab.test.tsx`

**Interfaces:**
- Consumes: `Provider` from `@atelier/shared` (now includes `"github"`, Task 1).
- Produces: the connection-creation form supports selecting `"github"`, pre-fills `baseUrl` to `https://api.github.com`, shows no email field, and shows GitHub-specific token hint text.

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/components/organisms/IntegrationsTab.test.tsx`, after the existing `"hides email field when gitlab provider is selected"` test:
```tsx
  it("pre-fills base URL to https://api.github.com when github provider is selected", async () => {
    const user = userEvent.setup();
    render(<IntegrationsTab />);
    await screen.findByText(/no connections yet/i);
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(screen.getByRole("option", { name: "github" }));
    expect((screen.getByLabelText(/base url/i) as HTMLInputElement).value).toBe("https://api.github.com");
  });

  it("shows no email field for github provider", async () => {
    const user = userEvent.setup();
    render(<IntegrationsTab />);
    await screen.findByText(/no connections yet/i);
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(screen.getByRole("option", { name: "github" }));
    expect(screen.queryByLabelText(/email/i)).not.toBeInTheDocument();
  });

  it("submits createConnection for github with the pre-filled base URL", async () => {
    const user = userEvent.setup();
    render(<IntegrationsTab />);
    await screen.findByText(/no connections yet/i);

    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(screen.getByRole("option", { name: "github" }));
    await user.type(screen.getByLabelText(/^name$/i), "My GitHub");
    await user.type(screen.getByLabelText(/token/i), "ghp_secret");
    await user.click(screen.getByRole("button", { name: /add connection/i }));

    await waitFor(() => expect(mockClient.createConnection).toHaveBeenCalledTimes(1));
    expect(mockClient.createConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "My GitHub",
        provider: "github",
        baseUrl: "https://api.github.com",
        token: "ghp_secret",
      }),
    );
  });

  it("tells the user the token needs repo scope for github", async () => {
    const user = userEvent.setup();
    render(<IntegrationsTab />);
    await screen.findByText(/no connections yet/i);
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(screen.getByRole("option", { name: "github" }));
    expect(screen.getByText(/repo scope/i)).toBeInTheDocument();
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- IntegrationsTab.test.tsx`
Expected: FAIL — no `"github"` option exists in the provider `Select` yet.

- [ ] **Step 3: Wire the `"github"` provider into `IntegrationsTab`**

In `apps/desktop/src/components/organisms/IntegrationsTab.tsx`:

1. Add the `SelectItem`, in the `SelectContent` block at lines 132-135:
```tsx
            <SelectContent>
              <SelectItem value="gitlab">gitlab</SelectItem>
              <SelectItem value="jira">jira</SelectItem>
              <SelectItem value="github">github</SelectItem>
            </SelectContent>
```

2. Change the `Select` for provider (line 128) to pre-fill `baseUrl` on selection:
```tsx
          <Select
            value={provider}
            onValueChange={(v) => {
              const next = v as Provider;
              setProvider(next);
              if (next === "github") setBaseUrl("https://api.github.com");
              else if (provider === "github") setBaseUrl("");
            }}
          >
```

3. Update the token hint text block (lines 164-170) to add a GitHub-specific message:
```tsx
          <span className="font-mono text-[10px] text-muted-foreground/50">
            {provider === "jira" && "API token for Jira Cloud authentication."}
            {provider === "github" && "Personal access token with repo scope."}
            {provider !== "jira" && provider !== "github" && "Personal access token with the "}
            {provider !== "jira" && provider !== "github" && (
              <code className="text-muted-foreground/80">read_api</code>
            )}
            {provider !== "jira" && provider !== "github" && " scope."}
          </span>
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- IntegrationsTab.test.tsx`
Expected: PASS (all existing + new tests green).

- [ ] **Step 5: Typecheck the desktop package**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/components/organisms/IntegrationsTab.tsx apps/desktop/src/components/organisms/IntegrationsTab.test.tsx
git commit -m "feat(desktop): add github provider option to IntegrationsTab"
```

---

### Task 9: Full-repo verification

**Files:** none (verification only)

- [ ] **Step 1: Run the full monorepo test suite**

Run: `pnpm -r test`
Expected: PASS — every package's test suite green, including the untouched `gitlab.test.ts`/`jira.test.ts`/`connection.test.ts` suites (regression check).

- [ ] **Step 2: Run the full monorepo typecheck**

Run: `pnpm -r typecheck`
Expected: PASS.

- [ ] **Step 3: Manually sanity-check the new provider in the running app**

Run: `pnpm dev` (from repo root) or `pnpm tauri:dev` (from `apps/desktop/`), open Settings → Integrations, select "github" from the provider dropdown, confirm the base URL pre-fills to `https://api.github.com` and no email field appears, then open a Board Space and confirm `GitHubBoardForm` renders with the Repo/Org scope switch.

- [ ] **Step 4: Commit (only if verification uncovered fixes)**

If Steps 1-3 required any code changes, commit them with a message describing the fix. If everything already passed, there is nothing to commit — this task is a gate, not a deliverable.
