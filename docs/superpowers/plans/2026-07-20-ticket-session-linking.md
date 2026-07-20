# Ticket → Session Linking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Seed ticket comments into the generated TICKET.md, and stamp the session created by "Send to agent" with a `linkedTicket` reference shown as a small badge in the pane header.

**Architecture:** Two independent, additive slices. (1) Backend: `TicketConnector.getTicket` fetches comments as a second provider API call (GitLab notes / Jira comments), merged into the existing normalized `Ticket`; `listTickets` is untouched. (2) Desktop: `Session` gains a `linkedTicket` field, threaded from `BoardView`'s already-in-scope `connectionId`/`provider` through `SendToAgentDialog` → `sendTicketToAgent` → `addSessionOfKind`/`makeSession`, persisted via `sessionRestore.ts`, and rendered as a clickable badge in `SessionPane.tsx`.

**Tech Stack:** TypeScript, Zod, Vitest, React Testing Library, Zustand.

## Global Constraints

- Every new module needs unit tests; full branch coverage for pure functions/utilities (project CLAUDE.md testing conventions).
- Default to no comments in code; only add one when the *why* is non-obvious.
- Don't add error handling for scenarios that can't happen; only validate at boundaries.
- Match existing code style/patterns exactly (see the codebase excerpts embedded in each task below — copy their conventions).

---

### Task 1: Shared `TicketComment` schema + `Ticket.comments` field

**Files:**
- Modify: `packages/shared/src/types/ticket.ts`
- Test: `packages/shared/src/types/ticket.test.ts` (create — no existing test file for this schema)
- Modify (fixtures, add `comments: []` so they keep typechecking): `apps/desktop/src/lib/ticketMarkdown.test.ts:5-16`, `apps/desktop/src/components/organisms/TicketDetail.test.tsx`, `apps/desktop/src/components/organisms/TicketDetail.stories.tsx`, `apps/desktop/src/components/organisms/SendToAgentDialog.test.tsx:34-45`, `apps/desktop/src/components/organisms/SendToAgentDialog.stories.tsx`, `apps/desktop/src/components/organisms/BoardView.stories.tsx`, `apps/desktop/src/components/organisms/BoardDraftPanel.stories.tsx`, `apps/desktop/src/store/workspaces.test.ts:2627-2638`

**Interfaces:**
- Produces: `TicketCommentSchema` (zod), `TicketComment` (type) exported from `@atelier/shared`; `Ticket.comments: TicketComment[]` (always present, defaults to `[]` when omitted from input).

- [ ] **Step 1: Write the failing test**

Create `packages/shared/src/types/ticket.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { TicketSchema, TicketCommentSchema } from "./ticket.js";

const validTicket = {
  id: "1",
  key: "PROJ-1",
  title: "Title",
  description: "desc",
  status: "opened",
  url: "https://example.com/1",
  labels: [],
  children: [],
};

describe("TicketCommentSchema", () => {
  it("accepts a full comment", () => {
    expect(
      TicketCommentSchema.parse({ id: "1", author: "alice", body: "hi", createdAt: "2026-01-01T00:00:00.000Z" }),
    ).toEqual({ id: "1", author: "alice", body: "hi", createdAt: "2026-01-01T00:00:00.000Z" });
  });

  it("accepts a null author and createdAt", () => {
    expect(TicketCommentSchema.parse({ id: "1", author: null, body: "hi", createdAt: null })).toMatchObject({
      author: null,
      createdAt: null,
    });
  });

  it("rejects a comment missing body", () => {
    expect(() => TicketCommentSchema.parse({ id: "1", author: null, createdAt: null })).toThrow();
  });
});

describe("TicketSchema.comments", () => {
  it("defaults to an empty array when omitted", () => {
    expect(TicketSchema.parse(validTicket).comments).toEqual([]);
  });

  it("accepts a populated comments array", () => {
    const withComments = { ...validTicket, comments: [{ id: "1", author: "bob", body: "note", createdAt: null }] };
    expect(TicketSchema.parse(withComments).comments).toHaveLength(1);
  });

  it("rejects an invalid comment inside the array", () => {
    expect(() => TicketSchema.parse({ ...validTicket, comments: [{ id: "1" }] })).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/shared test ticket.test.ts`
Expected: FAIL — `TicketCommentSchema` is not exported from `./ticket.js`.

- [ ] **Step 3: Add the schema**

Edit `packages/shared/src/types/ticket.ts`:

```ts
import { z } from "zod";

export const TicketRefSchema = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
});

export const TicketCommentSchema = z.object({
  id: z.string(),
  author: z.string().nullable(),
  body: z.string(),
  createdAt: z.string().nullable(),
});

export const TicketSchema = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  description: z.string(),
  status: z.string(),
  url: z.string().url(),
  assignee: z.string().nullish(),
  author: z.string().nullish(),
  milestone: z.string().nullish(),
  createdAt: z.string().nullish(),
  updatedAt: z.string().nullish(),
  labels: z.array(z.string()),
  parent: TicketRefSchema.nullish(),
  children: z.array(TicketRefSchema),
  comments: z.array(TicketCommentSchema).default([]),
});

export type TicketRef = z.infer<typeof TicketRefSchema>;
export type TicketComment = z.infer<typeof TicketCommentSchema>;
export type Ticket = z.infer<typeof TicketSchema>;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/shared test ticket.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Fix downstream fixtures so the workspace typechecks**

`Ticket.comments` is now a required field on the inferred type (zod's `.default()` only makes it optional on *input* parsing, not on the TS type), so every place that constructs a `Ticket` object literal directly (not via `TicketSchema.parse`) needs `comments: []` added. Add `comments: []` to each of these object literals:

- `apps/desktop/src/lib/ticketMarkdown.test.ts:5-16` (the `base` fixture)
- `apps/desktop/src/components/organisms/TicketDetail.test.tsx` (the `base` fixture)
- `apps/desktop/src/components/organisms/TicketDetail.stories.tsx` (the `baseTicket` fixture)
- `apps/desktop/src/components/organisms/SendToAgentDialog.test.tsx:34-45` (the `ticket` fixture)
- `apps/desktop/src/components/organisms/SendToAgentDialog.stories.tsx` (the `ticket` fixture)
- `apps/desktop/src/components/organisms/BoardView.stories.tsx` (the `tickets` array entries)
- `apps/desktop/src/components/organisms/BoardDraftPanel.stories.tsx` (the `placeholderTicket` fixture)
- `apps/desktop/src/store/workspaces.test.ts:2627-2638` (the `ticket` fixture in the `sendTicketToAgent` describe block)

- [ ] **Step 6: Run full typecheck and test suite to confirm no regressions**

Run: `pnpm -r typecheck && pnpm -r test`
Expected: PASS, no type errors from the new required field.

- [ ] **Step 7: Commit**

```bash
git add packages/shared/src/types/ticket.ts packages/shared/src/types/ticket.test.ts apps/desktop/src/lib/ticketMarkdown.test.ts apps/desktop/src/components/organisms/TicketDetail.test.tsx apps/desktop/src/components/organisms/TicketDetail.stories.tsx apps/desktop/src/components/organisms/SendToAgentDialog.test.tsx apps/desktop/src/components/organisms/SendToAgentDialog.stories.tsx apps/desktop/src/components/organisms/BoardView.stories.tsx apps/desktop/src/components/organisms/BoardDraftPanel.stories.tsx apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(shared): add TicketComment schema and Ticket.comments field"
```

---

### Task 2: GitLab connector — fetch comments in `getTicket`

**Files:**
- Modify: `apps/backend/src/connectors/gitlab.ts`
- Test: `apps/backend/src/connectors/gitlab.test.ts`

**Interfaces:**
- Consumes: `TicketComment` type from `@atelier/shared` (Task 1).
- Produces: `gitlabConnector.getTicket` now returns `Ticket.comments` populated from GitLab's notes API; `listTickets` unchanged (`comments: []` via `normalizeIssue`).

- [ ] **Step 1: Write the failing test**

Add to `apps/backend/src/connectors/gitlab.test.ts` (after the existing `describe("gitlabConnector.getTicket", ...)` block, replacing it):

```ts
describe("gitlabConnector.getTicket", () => {
  it("splits the opaque id and fetches the single issue", async () => {
    const fetchFn = mockFetch({ body: rawIssue }, { body: [] });
    const ticket = await gitlabConnector.getTicket(conn, "7/42");

    expect(ticket.id).toBe("7/42");
    expect(fetchFn.mock.calls[0][0]).toContain("/api/v4/projects/7/issues/42");
  });

  it("fetches notes and includes them as comments", async () => {
    const notes = [
      { id: 1, body: "First comment", author: { username: "alice" }, created_at: "2026-01-01T00:00:00.000Z", system: false },
    ];
    mockFetch({ body: rawIssue }, { body: notes });
    const ticket = await gitlabConnector.getTicket(conn, "7/42");

    expect(ticket.comments).toEqual([
      { id: "1", author: "alice", body: "First comment", createdAt: "2026-01-01T00:00:00.000Z" },
    ]);
  });

  it("calls the notes endpoint for the same project/iid", async () => {
    const fetchFn = mockFetch({ body: rawIssue }, { body: [] });
    await gitlabConnector.getTicket(conn, "7/42");
    expect(fetchFn.mock.calls[1][0]).toContain("/api/v4/projects/7/issues/42/notes");
  });

  it("excludes system-generated notes", async () => {
    const notes = [
      { id: 1, body: "changed the description", author: { username: "bob" }, created_at: "2026-01-01T00:00:00.000Z", system: true },
      { id: 2, body: "A real comment", author: { username: "alice" }, created_at: "2026-01-02T00:00:00.000Z", system: false },
    ];
    mockFetch({ body: rawIssue }, { body: notes });
    const ticket = await gitlabConnector.getTicket(conn, "7/42");
    expect(ticket.comments).toHaveLength(1);
    expect(ticket.comments[0].body).toBe("A real comment");
  });

  it("yields a null author for a note with no author", async () => {
    mockFetch({ body: rawIssue }, { body: [{ id: 1, body: "x", created_at: null, system: false }] });
    const ticket = await gitlabConnector.getTicket(conn, "7/42");
    expect(ticket.comments[0].author).toBeNull();
    expect(ticket.comments[0].createdAt).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test gitlab.test.ts`
Expected: FAIL — `ticket.comments` is `undefined` (the second `mockFetch` response for `/notes` is never consumed, and `getTicket` doesn't return a `comments` field yet).

- [ ] **Step 3: Implement `getIssueNotes` and wire it into `getTicket`**

Edit `apps/backend/src/connectors/gitlab.ts`. Add the import and helper near the top (after the existing imports), and replace the `getTicket` method:

```ts
import type { Ticket, TicketComment, ListTicketsResponse } from "@atelier/shared";
```

```ts
interface GitLabNote {
  id: number;
  body: string;
  author?: { username: string } | null;
  created_at?: string | null;
  system: boolean;
}

async function getIssueNotes(conn: ConnectionContext, project: string, iid: string): Promise<TicketComment[]> {
  const url = `${apiRoot(conn.baseUrl)}/projects/${encodeURIComponent(project)}/issues/${encodeURIComponent(iid)}/notes`;
  const res = await gitlabFetch(url, conn.token);
  const notes = (await res.json()) as GitLabNote[];
  return notes
    .filter((n) => !n.system)
    .map((n) => ({ id: String(n.id), author: n.author?.username ?? null, body: n.body, createdAt: n.created_at ?? null }));
}
```

Replace the existing `getTicket` implementation:

```ts
  async getTicket(conn: ConnectionContext, id: string): Promise<Ticket> {
    const [project, iid] = String(id).split("/");
    const url = `${apiRoot(conn.baseUrl)}/projects/${encodeURIComponent(project)}/issues/${encodeURIComponent(iid)}`;
    const res = await gitlabFetch(url, conn.token);
    const ticket = normalizeIssue((await res.json()) as GitLabIssue);
    ticket.comments = await getIssueNotes(conn, project, iid);
    return ticket;
  },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test gitlab.test.ts`
Expected: PASS (all `gitlabConnector.getTicket` tests, plus the untouched `listTickets`/`normalizeIssue` tests).

- [ ] **Step 5: Commit**

```bash
git add apps/backend/src/connectors/gitlab.ts apps/backend/src/connectors/gitlab.test.ts
git commit -m "feat(backend): fetch GitLab issue notes as ticket comments in getTicket"
```

---

### Task 3: Jira connector — fetch comments in `getTicket`

**Files:**
- Modify: `apps/backend/src/connectors/jira.ts`
- Test: `apps/backend/src/connectors/jira.test.ts`

**Interfaces:**
- Consumes: `TicketComment` type from `@atelier/shared` (Task 1); `adfToMarkdown(adf: unknown): string` from `./adf.js` (existing, unchanged).
- Produces: `jiraConnector.getTicket` now returns `Ticket.comments` populated from Jira's comment API; `listTickets` unchanged.

- [ ] **Step 1: Write the failing test**

Add to `apps/backend/src/connectors/jira.test.ts` (inside the existing `describe("jiraConnector.getTicket", ...)` block, after the first `it`):

```ts
  it("fetches comments and converts each ADF body to markdown", async () => {
    const commentsResponse = {
      comments: [
        { id: "1", author: { displayName: "Alice" }, created: "2026-01-01T00:00:00.000Z", body: adfDoc },
      ],
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(minimalIssue), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(commentsResponse), { status: 200 }));

    const ticket = await jiraConnector.getTicket(conn, "FOO-1");

    expect(ticket.comments).toEqual([
      { id: "1", author: "Alice", body: "Fix the bug", createdAt: "2026-01-01T00:00:00.000Z" },
    ]);
    expect(fetchSpy.mock.calls[1][0]).toContain("/rest/api/3/issue/FOO-1/comment");
  });

  it("yields a null author when the comment has none", async () => {
    const commentsResponse = { comments: [{ id: "1", created: "2026-01-01T00:00:00.000Z", body: adfDoc }] };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(minimalIssue), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(commentsResponse), { status: 200 }));

    const ticket = await jiraConnector.getTicket(conn, "FOO-1");
    expect(ticket.comments[0].author).toBeNull();
  });

  it("throws when the comments request fails", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(minimalIssue), { status: 200 }))
      .mockResolvedValueOnce(new Response("", { status: 500, statusText: "Internal Server Error" }));

    await expect(jiraConnector.getTicket(conn, "FOO-1")).rejects.toThrow("500");
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test jira.test.ts`
Expected: FAIL — `ticket.comments` is `undefined`, and only one `fetch` call is made.

- [ ] **Step 3: Implement `getIssueComments` and wire it into `getTicket`**

Edit `apps/backend/src/connectors/jira.ts`. Update the import line and add the helper + updated `getTicket`:

```ts
import type { Ticket, TicketRef, TicketComment, ListTicketsResponse } from "@atelier/shared";
```

```ts
interface JiraCommentsResponse {
  comments: Array<{ id: string; body: unknown; author?: { displayName: string } | null; created: string }>;
}

async function getIssueComments(conn: ConnectionContext, id: string): Promise<TicketComment[]> {
  const res = await jiraFetch(`${conn.baseUrl}/rest/api/3/issue/${encodeURIComponent(id)}/comment`, {
    headers: { Authorization: authHeader(conn), Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Jira API error: ${res.status} ${res.statusText}`);
  const data = (await res.json()) as JiraCommentsResponse;
  return data.comments.map((c) => ({
    id: c.id,
    author: c.author?.displayName ?? null,
    body: adfToMarkdown(c.body),
    createdAt: c.created,
  }));
}
```

Replace the existing `getTicket` implementation:

```ts
  async getTicket(conn: ConnectionContext, id: string): Promise<Ticket> {
    const res = await jiraFetch(
      `${conn.baseUrl}/rest/api/3/issue/${encodeURIComponent(id)}?fields=${ISSUE_FIELDS}`,
      {
        headers: {
          Authorization: authHeader(conn),
          Accept: "application/json",
        },
      },
    );
    if (!res.ok) throw new Error(`Jira API error: ${res.status} ${res.statusText}`);
    const ticket = normalizeIssue((await res.json()) as JiraIssue, conn.baseUrl);
    ticket.comments = await getIssueComments(conn, id);
    return ticket;
  },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test jira.test.ts`
Expected: PASS (all `jiraConnector.getTicket` tests, plus the untouched `listTickets`/`normalizeIssue` tests).

- [ ] **Step 5: Commit**

```bash
git add apps/backend/src/connectors/jira.ts apps/backend/src/connectors/jira.test.ts
git commit -m "feat(backend): fetch Jira comments as ticket comments in getTicket"
```

---

### Task 4: TICKET.md — render a Comments section

**Files:**
- Modify: `apps/desktop/src/lib/ticketMarkdown.ts`
- Test: `apps/desktop/src/lib/ticketMarkdown.test.ts`

**Interfaces:**
- Consumes: `Ticket.comments: TicketComment[]` (Task 1).
- Produces: `composeTicketMarkdown(ticket).content` includes a `## Comments` section when `ticket.comments.length > 0`.

- [ ] **Step 1: Write the failing test**

Add to `apps/desktop/src/lib/ticketMarkdown.test.ts`, inside the `describe("composeTicketMarkdown", ...)` block:

```ts
  it("omits the Comments section when there are none", () => {
    const { content } = composeTicketMarkdown({ ...base, comments: [] });
    expect(content).not.toContain("## Comments");
  });

  it("renders each comment with its author under a Comments section", () => {
    const { content } = composeTicketMarkdown({
      ...base,
      comments: [
        { id: "1", author: "alice", body: "First note", createdAt: "2026-01-01T00:00:00.000Z" },
        { id: "2", author: null, body: "Second note", createdAt: null },
      ],
    });
    expect(content).toContain("## Comments");
    expect(content).toContain("**alice:**");
    expect(content).toContain("First note");
    expect(content).toContain("**unknown:**");
    expect(content).toContain("Second note");
  });
```

(This also requires adding `comments: []` to the top-level `base` fixture at the top of the file, done in Task 1 Step 5 — confirm it's there before running.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test ticketMarkdown.test.ts`
Expected: FAIL — `content` never contains `"## Comments"`.

- [ ] **Step 3: Implement the Comments section**

Edit `apps/desktop/src/lib/ticketMarkdown.ts`, adding after the existing `lines.push("", "## Description", "", ticket.description || "_No description._");` line:

```ts
  lines.push("", "## Description", "", ticket.description || "_No description._");
  if (ticket.comments.length) {
    lines.push("", "## Comments", ...ticket.comments.flatMap((c) => [`**${c.author ?? "unknown"}:**`, c.body, ""]));
  }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test ticketMarkdown.test.ts`
Expected: PASS (all tests, including the two new ones).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/ticketMarkdown.ts apps/desktop/src/lib/ticketMarkdown.test.ts
git commit -m "feat(desktop): render ticket comments into the generated TICKET.md"
```

---

### Task 5: `Session.linkedTicket` field + restore round-trip

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts`
- Modify: `apps/desktop/src/lib/sessionRestore.ts`
- Test: `apps/desktop/src/lib/sessionRestore.test.ts`

**Interfaces:**
- Consumes: `Provider` type from `@atelier/shared` (existing).
- Produces: `Session.linkedTicket?: { connectionId: string; provider: Provider; key: string; url: string }`, persisted through `toBlueprint`/`rehydrate` (mirrors the existing `flagged` field's three touch points).

- [ ] **Step 1: Write the failing test**

Read the existing `flagged` round-trip test in `apps/desktop/src/lib/sessionRestore.test.ts` first (grep for `flagged` to find its exact shape), then add a parallel test for `linkedTicket` in the same file, in the same describe block that covers `toBlueprint`/`rehydrate`:

```ts
  it("round-trips linkedTicket through toBlueprint and rehydrate", () => {
    const session = makeLeaf({
      sessionId: "s1",
      kind: "agent",
      status: "working",
      linkedTicket: { connectionId: "conn1", provider: "gitlab", key: "PROJ-1", url: "https://gl/1" },
    });
    const layout: WorkspaceLayout = { root: session, activeSessionId: "s1" };

    const bp = toBlueprint(layout);
    const { root } = rehydrate(bp);

    expect(root?.type).toBe("leaf");
    expect((root as { session: Session }).session.linkedTicket).toEqual({
      connectionId: "conn1",
      provider: "gitlab",
      key: "PROJ-1",
      url: "https://gl/1",
    });
  });

  it("omits linkedTicket when not set", () => {
    const session = makeLeaf({ sessionId: "s1", kind: "terminal", status: "working" });
    const layout: WorkspaceLayout = { root: session, activeSessionId: "s1" };

    const bp = toBlueprint(layout);
    const { root } = rehydrate(bp);

    expect((root as { session: Session }).session.linkedTicket).toBeUndefined();
  });
```

Adjust the exact imports (`makeLeaf`, `WorkspaceLayout`, `Session`, `toBlueprint`, `rehydrate`) to match whatever this test file already imports — it already tests `toBlueprint`/`rehydrate` today, so these should already be in scope.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test sessionRestore.test.ts`
Expected: FAIL — TypeScript error, `linkedTicket` does not exist on the type passed to `makeLeaf`, and `session.linkedTicket` is `undefined` even when set (round-trip drops it).

- [ ] **Step 3: Add the field to `Session` and thread it through restore**

Edit `apps/desktop/src/lib/workspaceTypes.ts`. Add the import and field:

```ts
import type { Provider } from "@atelier/shared";
```

Add to the `Session` type, after `claudeSessionId`/`claudeSessionStarted` (near the ticket-adjacent fields make sense grouped, but placement isn't load-bearing — add at the end before `scrollbackId`):

```ts
  // Set only on a session created via "Send to agent" (store/workspaces.ts's
  // sendTicketToAgent). Persisted to the restore blueprint so the badge
  // survives a restart; never re-derived or refreshed after creation.
  linkedTicket?: { connectionId: string; provider: Provider; key: string; url: string };
```

Edit `apps/desktop/src/lib/sessionRestore.ts` — add `linkedTicket` to the three existing `flagged`-sibling touch points:

1. `RestorableNode`'s leaf variant (after `flagged?: boolean;`):
```ts
      linkedTicket?: { connectionId: string; provider: Provider; key: string; url: string };
```
(add `import type { Provider } from "@atelier/shared";` alongside the existing `Session`/`LaunchOptions` imports)

2. `nodeToBlueprint` (after `flagged: node.session.flagged,`):
```ts
      linkedTicket: node.session.linkedTicket,
```

3. `blueprintToNode` (inside the `makeLeaf({...})` call, after `flagged: bp.flagged,`):
```ts
      linkedTicket: bp.linkedTicket,
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test sessionRestore.test.ts`
Expected: PASS (all tests, including the two new ones).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts apps/desktop/src/lib/sessionRestore.ts apps/desktop/src/lib/sessionRestore.test.ts
git commit -m "feat(desktop): persist a session's linked ticket through restore"
```

---

### Task 6: `sendTicketToAgent` stamps `linkedTicket` on the created session

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts`
- Test: `apps/desktop/src/store/workspaces.test.ts`

**Interfaces:**
- Consumes: `Session.linkedTicket` (Task 5); `Provider` type from `@atelier/shared`.
- Produces: `sendTicketToAgent(input: { ticket: Ticket; target: SendTarget; connectionId: string; provider: Provider }): Promise<void>` — new required `connectionId`/`provider` fields on the input. The session it creates now has `linkedTicket` set.

- [ ] **Step 1: Write the failing test**

Edit the `sendTicketToAgent` describe block in `apps/desktop/src/store/workspaces.test.ts` (around line 2626). Update the existing calls to pass `connectionId`/`provider`, and add a new assertion:

```ts
describe("sendTicketToAgent", () => {
  const ticket = {
    id: "7/1",
    key: "PROJ-1",
    title: "Fix",
    description: "d",
    status: "opened",
    url: "https://gl/x",
    assignee: null,
    labels: [],
    parent: null,
    children: [],
    comments: [],
  };
  const instruction = "Read ./.atelier/TICKET-PROJ-1.md and start working on it.";

  // ...seed() unchanged...

  it("writes TICKET.md and seeds an agent session in an existing workbench", async () => {
    seed([makeWs({ id: "wb1", folder: "/home/p" })]);
    await useWorkspaces.getState().sendTicketToAgent({
      ticket,
      target: { kind: "existing", workspaceId: "wb1" },
      connectionId: "conn1",
      provider: "gitlab",
    });

    expect(mockInvoke).toHaveBeenCalledWith(
      "write_ticket_file",
      expect.objectContaining({
        folder: "/home/p",
        relPath: ".atelier/TICKET-PROJ-1.md",
        content: expect.stringContaining("**Key:** PROJ-1"),
      }),
    );
    const leaves = collectLeaves(useWorkspaces.getState().layouts["wb1"].root);
    const agentLeaf = leaves.find((l) => l.session.kind === "agent")!;
    expect(agentLeaf.session.initialPrompt).toBe(instruction);
    expect(useWorkspaces.getState().activeId).toBe("wb1");
  });

  it("stamps the created session with linkedTicket", async () => {
    seed([makeWs({ id: "wb1", folder: "/home/p" })]);
    await useWorkspaces.getState().sendTicketToAgent({
      ticket,
      target: { kind: "existing", workspaceId: "wb1" },
      connectionId: "conn1",
      provider: "gitlab",
    });

    const leaves = collectLeaves(useWorkspaces.getState().layouts["wb1"].root);
    const agentLeaf = leaves.find((l) => l.session.kind === "agent")!;
    expect(agentLeaf.session.linkedTicket).toEqual({
      connectionId: "conn1",
      provider: "gitlab",
      key: "PROJ-1",
      url: "https://gl/x",
    });
  });

  it("does nothing for an unknown existing workspace id", async () => {
    seed([]);
    await useWorkspaces.getState().sendTicketToAgent({
      ticket,
      target: { kind: "existing", workspaceId: "nope" },
      connectionId: "conn1",
      provider: "gitlab",
    });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("creates a new workbench, writes the file, and seeds the session", async () => {
    seed([]);
    mockClient.createWorkspace.mockResolvedValue({});
    await useWorkspaces.getState().sendTicketToAgent({
      ticket,
      target: { kind: "new", name: "New", folder: "/tmp/x", agentId: "claude" },
      connectionId: "conn1",
      provider: "gitlab",
    });

    const ws = useWorkspaces.getState().workspaces.find((w) => w.folder === "/tmp/x");
    expect(ws).toBeDefined();
    expect(mockInvoke).toHaveBeenCalledWith("write_ticket_file", expect.objectContaining({ folder: "/tmp/x" }));
    const leaves = collectLeaves(useWorkspaces.getState().layouts[ws!.id].root);
    const agentLeaf = leaves.find((l) => l.session.kind === "agent")!;
    expect(agentLeaf.session.initialPrompt).toBe(instruction);
    expect(agentLeaf.session.linkedTicket?.key).toBe("PROJ-1");
  });

  it("refuses a remote workbench (local command can't write a remote folder)", async () => {
    seed([makeWs({ id: "wb1", folder: "/home/p", remoteHost: "host" })]);
    await useWorkspaces.getState().sendTicketToAgent({
      ticket,
      target: { kind: "existing", workspaceId: "wb1" },
      connectionId: "conn1",
      provider: "gitlab",
    });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("refuses a board space target", async () => {
    seed([{ id: "b1", type: "board", name: "B", folder: "", agentId: "claude", board: { connectionId: "c", provider: "gitlab", query: {} }, createdAt: 1, sessionCount: 0 }]);
    await useWorkspaces.getState().sendTicketToAgent({
      ticket,
      target: { kind: "existing", workspaceId: "b1" },
      connectionId: "conn1",
      provider: "gitlab",
    });
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test workspaces.test.ts -t sendTicketToAgent`
Expected: FAIL — TypeScript error (`connectionId`/`provider` not part of `sendTicketToAgent`'s input type) and the new "stamps the created session" test fails with `linkedTicket` being `undefined`.

- [ ] **Step 3: Thread `linkedTicket` through `makeSession`, `addSessionOfKind`, and `sendTicketToAgent`**

Edit `apps/desktop/src/store/workspaces.ts`.

Update the import (line 6):
```ts
import type { BoardDescriptor, Provider, Ticket, Workspace as BackendWorkspace } from "@atelier/shared";
```

Update `makeSession` (currently lines 99-113):
```ts
function makeSession(
  kind: Session["kind"] = "agent",
  launchOptions?: LaunchOptions,
  initialPrompt?: string,
  linkedTicket?: Session["linkedTicket"],
): Session {
  return {
    sessionId: crypto.randomUUID(),
    kind,
    status: kind === "preview" || kind === "file" ? "idle" : "working",
    launchOptions,
    initialPrompt,
    linkedTicket,
    claudeSessionId: kind === "agent" ? crypto.randomUUID() : undefined,
    scrollbackId: crypto.randomUUID(),
  };
}
```

Update `addSessionOfKind` (currently lines 409-434):
```ts
function addSessionOfKind(
  set: StoreApi<State>["setState"],
  workspaceId: string,
  kind: Session["kind"],
  override?: LaunchOptions,
  initialPrompt?: string,
  linkedTicket?: Session["linkedTicket"],
) {
  const direction: SplitDirection = kind === "terminal" ? "horizontal" : "vertical";
  let nextLayouts: Record<string, WorkspaceLayout> | undefined;
  let nextWorkspaces: Workspace[] | undefined;
  set((s) => {
    const layout = s.layouts[workspaceId];
    if (!layout) return s;
    const ws = s.workspaces.find((w) => w.id === workspaceId);
    const launchOptions = kind === "agent" ? resolveLaunchOptions(ws?.launchDefaults, override) : undefined;
    const session = makeSession(kind, launchOptions, initialPrompt, linkedTicket);
    const root: PaneNode = splitOrSeed(layout, layout.activeSessionId, direction, session);
    nextWorkspaces = s.workspaces.map((w) =>
      w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
    );
    nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
    return { workspaces: nextWorkspaces, layouts: nextLayouts };
  });
  if (nextWorkspaces) void persistCache(nextWorkspaces);
  if (nextLayouts) void persistSessions(nextLayouts, useWorkspaces.getState().restorable);
}
```

Update the `sendTicketToAgent` action's input type (in the `State` interface, currently line 155):
```ts
  sendTicketToAgent: (input: { ticket: Ticket; target: SendTarget; connectionId: string; provider: Provider }) => Promise<void>;
```

Update the `sendTicketToAgent` implementation (currently lines 652-671):
```ts
  sendTicketToAgent: async ({ ticket, target, connectionId, provider }) => {
    const { relPath, content, instruction } = composeTicketMarkdown(ticket);

    let workspaceId: string;
    let folder: string;
    if (target.kind === "existing") {
      const ws = get().workspaces.find((w) => w.id === target.workspaceId);
      // Local workbenches only — a remote folder can't be written by the local command.
      if (!ws || ws.type !== "workbench" || ws.remoteHost) return;
      workspaceId = ws.id;
      folder = ws.folder;
    } else {
      workspaceId = await get().create({ name: target.name, folder: target.folder, agentId: target.agentId, launchDefaults: target.launchDefaults });
      folder = target.folder;
    }

    get().open(workspaceId);
    await invoke("write_ticket_file", { folder, relPath, content });
    addSessionOfKind(set, workspaceId, "agent", undefined, instruction, {
      connectionId,
      provider,
      key: ticket.key,
      url: ticket.url,
    });
  },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test workspaces.test.ts -t sendTicketToAgent`
Expected: PASS (all 6 tests in the `sendTicketToAgent` describe block).

- [ ] **Step 5: Run the full desktop test suite to catch any other `sendTicketToAgent`/`makeSession`/`addSessionOfKind` callers**

Run: `pnpm --filter @atelier/desktop typecheck && pnpm --filter @atelier/desktop test`
Expected: PASS. If any other call site of `sendTicketToAgent` fails to typecheck (only known caller today is `SendToAgentDialog.tsx`, handled in Task 7), fix it the same way — add `connectionId`/`provider`.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(desktop): stamp sendTicketToAgent sessions with a linkedTicket reference"
```

---

### Task 7: Thread `connectionId`/`provider` through `SendToAgentDialog` and `BoardView`

**Files:**
- Modify: `apps/desktop/src/components/organisms/SendToAgentDialog.tsx`
- Modify: `apps/desktop/src/components/organisms/BoardView.tsx`
- Test: `apps/desktop/src/components/organisms/SendToAgentDialog.test.tsx`

**Interfaces:**
- Consumes: `sendTicketToAgent` with the new `connectionId`/`provider` fields (Task 6); `Provider` type from `@atelier/shared`.
- Produces: `SendToAgentDialog`'s `Props` gains `connectionId: string; provider: Provider`, forwarded into both `sendTicketToAgent` calls.

- [ ] **Step 1: Write the failing test**

Edit `apps/desktop/src/components/organisms/SendToAgentDialog.test.tsx`:

1. Update the `ticket` fixture to add `comments: []` (done in Task 1 Step 5 — confirm present).
2. Update `renderDialog()`:
```ts
function renderDialog() {
  return render(
    <SendToAgentDialog ticket={ticket} connectionId="conn1" provider="gitlab" open onOpenChange={() => {}} />,
  );
}
```
3. Update every `render(<SendToAgentDialog ticket={ticket} open ... />)` call in the file to also pass `connectionId="conn1" provider="gitlab"` (there are two: the "choosing an existing workbench" test and none other — grep the file for `<SendToAgentDialog` to confirm all call sites).
4. Update the two `expect(mockStore.state.sendTicketToAgent).toHaveBeenCalledWith(...)` assertions to include the new fields:
```ts
    expect(mockStore.state.sendTicketToAgent).toHaveBeenCalledWith({
      ticket,
      target: { kind: "existing", workspaceId: "wb2" },
      connectionId: "conn1",
      provider: "gitlab",
    });
```
```ts
    expect(mockStore.state.sendTicketToAgent).toHaveBeenCalledWith({
      ticket,
      target: { kind: "new", name: "Fresh", folder: "C:/work/new", agentId: "claude" },
      connectionId: "conn1",
      provider: "gitlab",
    });
```
(apply to both the "New workbench flow" test and the "grays out an agent..." test, which has the same assertion shape).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test SendToAgentDialog.test.tsx`
Expected: FAIL — TypeScript error (`connectionId`/`provider` not accepted by `SendToAgentDialog`'s `Props`) and assertion mismatches (actual call omits the new fields).

- [ ] **Step 3: Add the props and forward them**

Edit `apps/desktop/src/components/organisms/SendToAgentDialog.tsx`:

```ts
import type { Provider, Ticket } from "@atelier/shared";
```

```ts
type Props = {
  ticket: Ticket;
  connectionId: string;
  provider: Provider;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};
```

```ts
export function SendToAgentDialog({ ticket, connectionId, provider, open: isOpen, onOpenChange }: Props) {
```

Update `send()`:
```ts
  function send() {
    if (isNew) {
      void sendTicketToAgent({ ticket, target: { kind: "new", name: name.trim(), folder, agentId }, connectionId, provider });
    } else {
      void sendTicketToAgent({ ticket, target: { kind: "existing", workspaceId: target }, connectionId, provider });
    }
    onOpenChange(false);
  }
```

Edit `apps/desktop/src/components/organisms/BoardView.tsx` — pass the already-in-scope `connectionId`/`provider` (lines 33/49) into the existing render call (lines 316-322):
```tsx
      {sendTicket && (
        <SendToAgentDialog
          ticket={sendTicket}
          connectionId={connectionId!}
          provider={provider}
          open
          onOpenChange={(o) => !o && setSendTicket(null)}
        />
      )}
```
(`connectionId!` is safe here — the "Send to agent" button that sets `sendTicket` is only reachable when a ticket is selected, which requires `connectionId` to already be set per the component's existing `if (!connectionId) return;` guards.)

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test SendToAgentDialog.test.tsx`
Expected: PASS (all tests).

- [ ] **Step 5: Run desktop typecheck to confirm `BoardView.tsx` compiles**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/components/organisms/SendToAgentDialog.tsx apps/desktop/src/components/organisms/BoardView.tsx apps/desktop/src/components/organisms/SendToAgentDialog.test.tsx
git commit -m "feat(desktop): thread connectionId/provider from BoardView through SendToAgentDialog"
```

---

### Task 8: `SessionPane` — ticket badge

**Files:**
- Modify: `apps/desktop/src/components/SessionPane.tsx`
- Test: `apps/desktop/src/components/SessionPane.test.tsx`

**Interfaces:**
- Consumes: `Session.linkedTicket` (Task 5).
- Produces: a clickable badge in the pane header, visible only when `session.linkedTicket` is set, opening `linkedTicket.url` via `openUrl` from `@tauri-apps/plugin-shell` on click.

- [ ] **Step 1: Write the failing test**

Edit `apps/desktop/src/components/SessionPane.test.tsx`. Add the mock near the other `vi.mock` calls at the top of the file:

```ts
const mockOpenUrl = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-shell", () => ({ openUrl: mockOpenUrl }));
```

Add a new describe block after the existing `describe("SessionPane flag button", ...)` block:

```ts
describe("SessionPane linked ticket badge", () => {
  beforeEach(() => {
    mockOpenUrl.mockReset();
  });

  it("renders nothing when the session has no linked ticket", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(screen.queryByTitle(/^Open /)).not.toBeInTheDocument();
  });

  it("shows the ticket key when linked", () => {
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({ linkedTicket: { connectionId: "c1", provider: "gitlab", key: "PROJ-1", url: "https://gl/1" } })}
      />,
    );
    expect(screen.getByTitle("Open PROJ-1")).toHaveTextContent("PROJ-1");
  });

  it("opens the ticket URL when clicked", () => {
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({ linkedTicket: { connectionId: "c1", provider: "gitlab", key: "PROJ-1", url: "https://gl/1" } })}
      />,
    );
    fireEvent.click(screen.getByTitle("Open PROJ-1"));
    expect(mockOpenUrl).toHaveBeenCalledWith("https://gl/1");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test SessionPane.test.tsx -t "linked ticket badge"`
Expected: FAIL — no element with title matching `/^Open /` exists.

- [ ] **Step 3: Add the badge**

Edit `apps/desktop/src/components/SessionPane.tsx`. Add the import near the top:

```ts
import { openUrl } from "@tauri-apps/plugin-shell";
```

Add the badge in the pane header, right after the `<StatusDot status={session.status} />` line (around line 234):

```tsx
        <StatusDot status={session.status} />

        {session.linkedTicket && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); void openUrl(session.linkedTicket!.url); }}
            className="rounded px-1 font-mono text-[10px] text-muted-foreground/60 transition-colors hover:bg-muted/60 hover:text-foreground"
            tabIndex={-1}
            title={`Open ${session.linkedTicket.key}`}
          >
            {session.linkedTicket.key}
          </button>
        )}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test SessionPane.test.tsx -t "linked ticket badge"`
Expected: PASS (all 3 tests).

- [ ] **Step 5: Run the full SessionPane suite to confirm no regressions**

Run: `pnpm --filter @atelier/desktop test SessionPane.test.tsx`
Expected: PASS (all existing + new tests).

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/SessionPane.test.tsx
git commit -m "feat(desktop): show a linked-ticket badge in the session pane header"
```

---

### Task 9: Full workspace verification

**Files:** none (verification only)

- [ ] **Step 1: Run the full monorepo test suite**

Run: `pnpm -r test`
Expected: PASS, no regressions in `@atelier/shared`, `@atelier/backend`, or `@atelier/desktop`.

- [ ] **Step 2: Run the full monorepo typecheck**

Run: `pnpm -r typecheck`
Expected: PASS.

- [ ] **Step 3: Manually verify the end-to-end flow**

Start the dev loop (`pnpm dev:all` from repo root, requires backend `.env`/Postgres), open a Board Space against a real or test GitLab/Jira connection, select a ticket with at least one comment, click "Send to agent" targeting an existing workbench, and confirm:
- The generated `.atelier/TICKET-<key>.md` file includes a `## Comments` section.
- The new agent session's pane header shows a small `<key>` badge.
- Clicking the badge opens the ticket URL in the system browser.
- Restarting the app (or reloading the workspace) keeps the badge visible (restore round-trip).

This step has no automated pass/fail — confirm each bullet visually and report back before considering the plan complete.
