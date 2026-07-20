# GitHub Ticket Connector — Design Spec

**Date:** 2026-07-20
**Issue:** [#127 — Ticket connectors beyond GitLab](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/work_items/127)
**Scope:** GitHub (github.com only) as a third ticket provider alongside GitLab and Jira.

---

## Overview

Add GitHub as a provider in the board-space integration layer, following the same ports-and-adapters pattern used for the Jira connector (see `2026-06-08-jira-integration-design.md`): provider-specific logic lives entirely in a connector + board form; core types, routes, and registry dispatch are extended, not altered.

GitHub differences from GitLab/Jira that drive the design:
- **Auth:** `Authorization: Bearer <PAT>` — no email, same shape as GitLab.
- **Two query modes:** single-repo (`GET /repos/{owner}/{repo}/issues`) and org-wide search (`GET /search/issues`), mirroring GitLab's project/group toggle. Org mode requires GitHub's search-qualifier syntax; a raw-qualifiers escape hatch is exposed the same way Jira exposes raw JQL.
- **No native epic/parent hierarchy** in the classic sense — GitHub's (GA) sub-issues API supplies `parent`/`children` instead of GitLab epics or Jira sprints-as-parent.
- **github.com only** — no Enterprise Server support. `baseUrl` is fixed to `https://api.github.com`, not user-supplied.
- **Required headers** on every request: `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2026-03-10`.

---

## 1. Shared Types (`packages/shared/src/types/`)

### `connection.ts`

Extend `ProviderSchema`:
```ts
export const ProviderSchema = z.enum(["gitlab", "jira", "github"]);
```

No other change — GitHub connections need no `email`, and `baseUrl` is still accepted on the schema but the frontend won't render it as editable for GitHub (see §3).

### `githubQuery.ts` (new, mirrors `jiraQuery.ts`)

```ts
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

// Builds a GitHub search-qualifier string from guided fields, used both by the
// backend (org-search mode) and the frontend (to pre-populate the raw-search
// textarea when the user switches from guided to raw mode).
export function buildGitHubSearch(query: GitHubGuidedQuery): string {
  const clauses = ["is:issue"];
  if (query.org) clauses.push(`org:${query.org}`);
  if (query.state && query.state !== "all") clauses.push(`is:${query.state}`);
  if (query.labels?.length) clauses.push(...query.labels.map((l) => `label:"${l}"`));
  if (query.milestone) clauses.push(`milestone:"${query.milestone}"`);
  if (query.assignee) clauses.push(`assignee:${query.assignee}`);
  return clauses.join(" ");
}
```

`ticketNumber` in org mode maps to a `search` qualifier (GitHub search has no direct issue-number filter across repos other than full-text); in repo mode it's used to fetch a single issue directly rather than filtering the list.

### `ticket.ts` / `board.ts`

No changes. Existing `Ticket` fields cover GitHub's shape (`key` → `owner/repo#number`, `status` → `open`/`closed`, `milestone` → milestone title, `parent`/`children` → sub-issues).

---

## 2. Backend

### `apps/backend/src/connectors/types.ts`

No changes. GitHub uses the existing `ConnectionContext.token`; `baseUrl` is ignored by the connector (hardcoded to `https://api.github.com` — see below) and `email` is ignored (like GitLab).

### `apps/backend/src/connectors/github.ts` (new)

Implements `TicketConnector` for GitHub.

```ts
const API_ROOT = "https://api.github.com";

function githubHeaders(conn: ConnectionContext): HeadersInit {
  return {
    Authorization: `Bearer ${conn.token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2026-03-10",
  };
}
```

`baseUrl` from `ConnectionContext` is **not** used for the API root (github.com only, per scope decision) — `safeFetch` is still called against the fixed `API_ROOT`, so the SSRF guard is a no-op safety net here rather than a live constraint. This matches "github.com only" from the design questions; if GHES support is added later, `API_ROOT` becomes `conn.baseUrl`-derived and the guard becomes load-bearing again.

**`validateQuery`:** `GitHubQuerySchema.parse(params)`, plus the same "at least one filter or raw search" refinement Jira uses when `org` mode has neither guided fields nor `search`.

**`listTickets(conn, query, pageToken)`:**
- Repo mode (`owner`+`repo` set): `GET /repos/{owner}/{repo}/issues?state&labels&assignee&milestone&page&per_page=50`. `pageToken` is the next page number, read from the `Link` response header (`rel="next"`) — same next-page-token pattern as the GitLab connector's `x-next-page` header, just parsed out of `Link` instead of a dedicated header.
- Org mode (`org` set): `GET /search/issues?q=<qualifiers>&page&per_page=50`, where qualifiers = `query.search` if present, else `buildGitHubSearch(query)`. Response wraps items in `{ items: [...], total_count }`; `isLast` is derived from `page * per_page >= total_count` (search results cap at 1000 total per GitHub's docs — surfaced as a normal `isLast: true` truncation, not an error).
- Pull requests are excluded: repo-mode list endpoint returns PRs mixed with issues (a PR has a `pull_request` key) — filtered out client-side. Org-mode search always includes `is:issue` in the qualifier string for the same reason.

**`getTicket(conn, id)`:** `id` is `owner/repo/number` (opaque, same trick as GitLab's `project_id/iid`). `GET /repos/{owner}/{repo}/issues/{number}`.

**Parent/children — best effort:**
```ts
async function fetchSubIssues(conn, owner, repo, number): Promise<TicketRef[]> {
  const res = await safeFetch(`${API_ROOT}/repos/${owner}/${repo}/issues/${number}/sub_issues`, { headers: githubHeaders(conn) });
  if (!res.ok) return []; // sub-issues not enabled for this repo/org, or none exist
  return (await res.json() as GitHubIssue[]).map(toTicketRef);
}

async function fetchParent(conn, owner, repo, number): Promise<TicketRef | null> {
  const res = await safeFetch(`${API_ROOT}/repos/${owner}/${repo}/issues/${number}/parent`, { headers: githubHeaders(conn) });
  if (!res.ok) return null; // 404/410: no parent
  return toTicketRef(await res.json());
}
```
Both calls are made from `getTicket` only (not from `listTickets`, to avoid N+1 requests against a list) and run in parallel via `Promise.all`. A non-2xx response degrades to the empty value rather than throwing — sub-issues is a relatively new API and not every repo/org has it enabled.

**`testConnection`:** `GET /user`.

**`normalizeIssue`:**
```
id          = `${owner}/${repo}/${number}`
key         = `${owner}/${repo}#${number}`
title       = issue.title
description = issue.body ?? ""
status      = issue.state              ("open" | "closed")
url         = issue.html_url
assignee    = issue.assignee?.login ?? null
author      = issue.user?.login ?? null
milestone   = issue.milestone?.title ?? null
labels      = issue.labels.map(l => l.name)
parent      = fetched separately (getTicket only), null in listTickets
children    = fetched separately (getTicket only), [] in listTickets
```

### `apps/backend/src/connectors/registry.ts`

```ts
import { githubConnector } from "./github.js";

const connectors: Record<string, TicketConnector> = {
  gitlab: gitlabConnector,
  jira:   jiraConnector,
  github: githubConnector,
};
```

---

## 3. Frontend

### `IntegrationsTab.tsx`

- Add `"github"` `<SelectItem>` to the provider dropdown.
- No email field for GitHub (same as GitLab) — `canAdd` guard unchanged (only `provider !== "jira"` needs email).
- Base URL field: GitHub connections still go through the existing `baseUrl` input (required by `CreateConnectionSchema`), but since the connector ignores it, default the field to `https://api.github.com` when GitHub is selected and treat it as read-only/pre-filled rather than removing it — keeps `CreateConnectionSchema` provider-agnostic without a schema branch for one provider.
- Token hint text: `"Personal access token with repo scope."` (classic PAT) shown when `provider === "github"`.

### `GitHubBoardForm.tsx` (new organism, mirrors `GitLabBoardForm` + `JiraBoardForm`)

Props: `{ value: Record<string, unknown>, onChange: (v: Record<string, unknown>) => void }`.

- **Scope switch** (`Select`, like GitLab's project/group): `repo` vs `org`.
  - `repo` mode: Owner (text), Repo (text), State (select: any/open/closed), Labels (comma text), Milestone (text), Assignee (text), Ticket Number (text).
  - `org` mode: Org (text), State, Labels, Milestone, Assignee (same fields, minus per-repo scoping).
- **Raw-search toggle** (`Switch`, like Jira's JQL mode), available in `org` mode only (repo mode's list endpoint has no raw-query equivalent): pre-populates the textarea via `buildGitHubSearch(value)` on switch-to-raw, same pattern as `JiraBoardForm.toggle`.

### `QueryForm.tsx`

Add `case "github": return <GitHubBoardForm value={value} onChange={onChange} />;`.

---

## 4. Testing

### Backend
- **`github.test.ts`** — `normalizeIssue` fixtures (with/without milestone/assignee/labels), `validateQuery` (repo mode, org mode, both-set/neither-set rejected), `listTickets` repo mode (Link-header pagination, PR filtering), `listTickets` org mode (qualifier building, raw search passthrough, 1000-result truncation → `isLast: true`), `getTicket` (parent/children fetched and merged, 404 on parent/sub_issues degrades to `null`/`[]`), `testConnection`, auth header shape. `fetch` mocked throughout, matching `jira.test.ts`'s structure.
- **`registry.test.ts`** — assert `getConnector("github")` returns the GitHub connector.

### Shared
- **`connection.test.ts`** — `ProviderSchema.parse("github")` succeeds.
- **`githubQuery.test.ts`** — schema validation (repo/org exclusivity), `buildGitHubSearch` output for various field combinations, empty-query edge case.

### Frontend
- **`GitHubBoardForm.test.tsx`** — renders repo-mode fields, switches to org mode, raw-search toggle only available in org mode, pre-populates raw search from guided fields, `onChange` shape in all modes.
- **`IntegrationsTab.test.tsx`** — GitHub option selectable, no email field shown, base URL pre-filled to `https://api.github.com` when GitHub selected.
- **`QueryForm.test.tsx`** (if it exists) — routes `"github"` to `GitHubBoardForm`.

---

## Dependencies

None — GitHub's REST API needs no SDK; plain `fetch` (via `safeFetch`) is sufficient, same as GitLab.

---

## Out of Scope

- GitHub Enterprise Server (self-hosted GitHub) — `baseUrl` stays fixed to `api.github.com`.
- GitHub Apps / OAuth authentication — classic/fine-grained PAT only.
- Pull requests as tickets (issues only).
- Writing back to GitHub (status transitions, comments, closing issues).
- GraphQL API (REST is sufficient and consistent with the other two connectors).
