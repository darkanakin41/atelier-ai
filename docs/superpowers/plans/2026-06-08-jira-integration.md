# Jira Cloud Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Jira Cloud as a second ticket provider in the board-space integration layer, mirroring the existing GitLab connector.

**Architecture:** A new `jira.ts` connector implements the `TicketConnector` interface; a sibling `adf.ts` converts Jira Cloud's ADF description format to markdown. The shared `ProviderSchema` gains `"jira"`, `ConnectionContext` gains an optional `email` field, the DB schema gets a nullable `email` column, and the frontend gains a `JiraBoardForm` with guided fields + JQL toggle.

**Tech Stack:** TypeScript, Zod, Drizzle ORM (PostgreSQL), Vitest, React 19, shadcn/ui, `@atlaskit/adf-utils`.

---

## File Map

| Action | Path | Responsibility |
|--------|------|----------------|
| Modify | `packages/shared/src/types/connection.ts` | Add `"jira"` to `ProviderSchema`; add optional `email` to `CreateConnectionSchema` |
| Modify | `packages/shared/src/types/connection.test.ts` | New test cases for Jira provider + email validation |
| Modify | `apps/backend/src/db/schema.ts` | Add nullable `email` column to `connections` table |
| Generate | `apps/backend/src/db/migrations/` | Drizzle migration for email column |
| Modify | `apps/backend/src/connectors/types.ts` | Add `email?: string` to `ConnectionContext` |
| Create | `apps/backend/src/connectors/adf.ts` | `adfToMarkdown(adf: unknown): string` |
| Create | `apps/backend/src/connectors/adf.test.ts` | Unit tests for ADF converter |
| Create | `apps/backend/src/connectors/jira.ts` | Jira `TicketConnector` implementation |
| Create | `apps/backend/src/connectors/jira.test.ts` | Unit tests for Jira connector |
| Modify | `apps/backend/src/connectors/registry.ts` | Register `jiraConnector` |
| Modify | `apps/backend/src/connectors/registry.test.ts` | Assert Jira connector is registered |
| Modify | `apps/backend/src/routes/tickets.ts` | Pass `email` to `ConnectionContext` |
| Modify | `apps/backend/src/routes/connections.ts` | Pass `email` to `testConnection` |
| Create | `apps/desktop/src/lib/jiraQuery.ts` | `buildJql(fields): string` utility |
| Create | `apps/desktop/src/lib/jiraQuery.test.ts` | Unit tests for JQL builder |
| Create | `apps/desktop/src/components/organisms/JiraBoardForm.tsx` | Guided + JQL toggle form |
| Create | `apps/desktop/src/components/organisms/JiraBoardForm.test.tsx` | Component tests |
| Modify | `apps/desktop/src/components/organisms/QueryForm.tsx` | Add `case "jira"` branch |
| Modify | `apps/desktop/src/components/organisms/IntegrationsTab.tsx` | Jira select option + email field |
| Modify | `apps/desktop/src/components/organisms/IntegrationsTab.test.tsx` | New test cases for Jira UI |
| Modify | `apps/desktop/src/components/organisms/BoardView.tsx` | Derive draft provider from connection list |

---

## Task 1: Shared types — extend `ProviderSchema` and `CreateConnectionSchema`

**GitLab issue:** #91

**Files:**
- Modify: `packages/shared/src/types/connection.ts`
- Modify: `packages/shared/src/types/connection.test.ts`

- [ ] **Step 1: Write the failing tests**

Open `packages/shared/src/types/connection.test.ts` and add these test cases inside the existing `describe` block (or at the top level if there is none):

```ts
it("accepts provider 'jira'", () => {
  expect(ProviderSchema.safeParse("jira").success).toBe(true);
});

it("accepts a Jira CreateConnection with email", () => {
  const result = CreateConnectionSchema.safeParse({
    id: "00000000-0000-0000-0000-000000000001",
    name: "Work Jira",
    provider: "jira",
    baseUrl: "https://myorg.atlassian.net",
    token: "my-api-token",
    email: "user@example.com",
  });
  expect(result.success).toBe(true);
});

it("accepts a GitLab CreateConnection without email", () => {
  const result = CreateConnectionSchema.safeParse({
    id: "00000000-0000-0000-0000-000000000002",
    name: "Work GitLab",
    provider: "gitlab",
    baseUrl: "https://gitlab.example.com",
    token: "my-pat",
  });
  expect(result.success).toBe(true);
});

it("rejects an invalid email on CreateConnection", () => {
  const result = CreateConnectionSchema.safeParse({
    id: "00000000-0000-0000-0000-000000000003",
    name: "Bad Jira",
    provider: "jira",
    baseUrl: "https://myorg.atlassian.net",
    token: "tok",
    email: "not-an-email",
  });
  expect(result.success).toBe(false);
});

it("rejects unknown provider", () => {
  expect(ProviderSchema.safeParse("github").success).toBe(false);
});
```

- [ ] **Step 2: Run tests to verify they fail**

```
cd packages/shared && pnpm test
```

Expected: 3-4 failures (`"jira"` not in enum, `email` field not accepted).

- [ ] **Step 3: Implement the changes**

In `packages/shared/src/types/connection.ts`, change:

```ts
export const ProviderSchema = z.enum(["gitlab"]);
```

to:

```ts
export const ProviderSchema = z.enum(["gitlab", "jira"]);
```

And change `CreateConnectionSchema` to add the optional `email` field:

```ts
export const CreateConnectionSchema = ConnectionSchema.omit({
  createdAt: true,
  updatedAt: true,
}).extend({
  token: z.string().min(1),
  email: z.string().email().optional(),
});
```

- [ ] **Step 4: Run tests to verify they pass**

```
cd packages/shared && pnpm test
```

Expected: all tests pass.

- [ ] **Step 5: Typecheck**

```
cd packages/shared && pnpm typecheck
```

Expected: no errors.

- [ ] **Step 6: Commit**

```
git add packages/shared/src/types/connection.ts packages/shared/src/types/connection.test.ts
git commit -m "feat(#91): extend ProviderSchema and CreateConnectionSchema for Jira"
```

---

## Task 2: DB migration — add `email` column to `connections`

**GitLab issue:** #92

**Files:**
- Modify: `apps/backend/src/db/schema.ts`
- Generate: `apps/backend/src/db/migrations/` (auto-generated)

- [ ] **Step 1: Add the column to the schema**

In `apps/backend/src/db/schema.ts`, find the `connections` table definition and add the `email` column between `token` and `createdAt`:

```ts
export const connections = pgTable("connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  provider: text("provider").notNull(),
  baseUrl: text("base_url").notNull(),
  token: text("token").notNull(),
  email: text("email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
```

- [ ] **Step 2: Generate the migration**

```
cd apps/backend && pnpm db:generate
```

Expected: a new `.sql` file created under `src/db/migrations/` with `ALTER TABLE connections ADD COLUMN email text`.

- [ ] **Step 3: Apply the migration to your local database**

```
cd apps/backend && pnpm db:migrate
```

Expected: migration applied successfully. (Requires `DATABASE_URL` set in `apps/backend/.env`.)

- [ ] **Step 4: Run backend tests**

```
cd apps/backend && pnpm test
```

Expected: all existing tests still pass (the column is nullable, so no existing data is affected).

- [ ] **Step 5: Commit**

```
git add apps/backend/src/db/schema.ts apps/backend/src/db/migrations/
git commit -m "feat(#92): add nullable email column to connections table"
```

---

## Task 3: ADF-to-markdown converter

**GitLab issue:** #93

**Files:**
- Create: `apps/backend/src/connectors/adf.ts`
- Create: `apps/backend/src/connectors/adf.test.ts`

- [ ] **Step 1: Install `@atlaskit/adf-utils`**

```
cd apps/backend && pnpm add @atlaskit/adf-utils
```

If `pnpm install` exits with `[ERR_PNPM_IGNORED_BUILDS]`, open `pnpm-workspace.yaml` at the repo root, find the `allowBuilds:` section, and add `@atlaskit/adf-utils: true`. Then re-run `pnpm add @atlaskit/adf-utils` from `apps/backend/`.

- [ ] **Step 2: Write the failing tests**

Create `apps/backend/src/connectors/adf.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { adfToMarkdown } from "./adf.js";

describe("adfToMarkdown", () => {
  it("returns empty string for null", () => {
    expect(adfToMarkdown(null)).toBe("");
  });

  it("returns empty string for non-object", () => {
    expect(adfToMarkdown("plain string")).toBe("");
  });

  it("converts a simple paragraph", () => {
    const adf = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Hello world" }] },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("Hello world");
  });

  it("applies strong mark", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "bold", marks: [{ type: "strong" }] }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("**bold**");
  });

  it("applies em mark", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "italic", marks: [{ type: "em" }] }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("_italic_");
  });

  it("applies code mark", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "code", marks: [{ type: "code" }] }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("`code`");
  });

  it("applies strike mark", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "old", marks: [{ type: "strike" }] }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("~~old~~");
  });

  it("converts heading level 2", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "My Heading" }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("## My Heading");
  });

  it("converts bullet list", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "bulletList",
          content: [
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] },
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "two" }] }] },
          ],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("- one\n- two");
  });

  it("converts ordered list", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "orderedList",
          content: [
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "first" }] }] },
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "second" }] }] },
          ],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("1. first\n2. second");
  });

  it("converts code block with language", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "codeBlock",
          attrs: { language: "typescript" },
          content: [{ type: "text", text: "const x = 1;" }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("```typescript\nconst x = 1;\n```");
  });

  it("converts blockquote", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "blockquote",
          content: [{ type: "paragraph", content: [{ type: "text", text: "quoted" }] }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("> quoted");
  });

  it("handles hardBreak", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "line1" },
            { type: "hardBreak" },
            { type: "text", text: "line2" },
          ],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("line1\nline2");
  });

  it("converts mention node", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "mention", attrs: { displayName: "Alice" } }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("@Alice");
  });

  it("converts inlineCard to URL", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "inlineCard", attrs: { url: "https://example.com" } }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("https://example.com");
  });

  it("extracts text from unknown node types", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "unknownWidget",
          content: [{ type: "text", text: "fallback text" }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("fallback text");
  });

  it("joins multiple paragraphs with blank lines", () => {
    const adf = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Para one" }] },
        { type: "paragraph", content: [{ type: "text", text: "Para two" }] },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("Para one\n\nPara two");
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

```
cd apps/backend && pnpm test adf
```

Expected: import error (`adf.ts` doesn't exist yet).

- [ ] **Step 4: Implement the converter**

Create `apps/backend/src/connectors/adf.ts`:

```ts
interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
}

function applyMarks(text: string, marks: Array<{ type: string }> | undefined): string {
  if (!marks?.length) return text;
  let out = text;
  for (const m of marks) {
    if (m.type === "strong") out = `**${out}**`;
    else if (m.type === "em") out = `_${out}_`;
    else if (m.type === "code") out = `\`${out}\``;
    else if (m.type === "strike") out = `~~${out}~~`;
  }
  return out;
}

function walkNode(node: AdfNode): string {
  switch (node.type) {
    case "doc":
      return (node.content ?? []).map(walkNode).filter(Boolean).join("\n\n").trim();
    case "paragraph":
      return (node.content ?? []).map(walkNode).join("");
    case "text":
      return applyMarks(node.text ?? "", node.marks);
    case "heading": {
      const level = (node.attrs?.level as number) ?? 1;
      return `${"#".repeat(level)} ${(node.content ?? []).map(walkNode).join("")}`;
    }
    case "bulletList":
      return (node.content ?? []).map((item) => `- ${walkNode(item)}`).join("\n");
    case "orderedList":
      return (node.content ?? []).map((item, i) => `${i + 1}. ${walkNode(item)}`).join("\n");
    case "listItem":
      return (node.content ?? []).map(walkNode).join("").trim();
    case "codeBlock": {
      const lang = (node.attrs?.language as string) ?? "";
      const code = (node.content ?? []).map(walkNode).join("");
      return `\`\`\`${lang}\n${code}\n\`\`\``;
    }
    case "blockquote":
      return (node.content ?? [])
        .map(walkNode)
        .join("\n\n")
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
    case "hardBreak":
      return "\n";
    case "mention":
      return `@${(node.attrs?.displayName as string) ?? (node.attrs?.text as string) ?? ""}`;
    case "inlineCard":
      return (node.attrs?.url as string) ?? "";
    default:
      return (node.content ?? []).map(walkNode).join("");
  }
}

export function adfToMarkdown(adf: unknown): string {
  if (!adf || typeof adf !== "object") return "";
  return walkNode(adf as AdfNode);
}
```

- [ ] **Step 5: Run tests to verify they pass**

```
cd apps/backend && pnpm test adf
```

Expected: all 16 tests pass.

- [ ] **Step 6: Typecheck**

```
cd apps/backend && pnpm typecheck
```

Expected: no errors.

- [ ] **Step 7: Commit**

```
git add apps/backend/src/connectors/adf.ts apps/backend/src/connectors/adf.test.ts apps/backend/package.json pnpm-lock.yaml pnpm-workspace.yaml
git commit -m "feat(#93): ADF-to-markdown converter"
```

---

## Task 4: Extend `ConnectionContext` and update routes to pass `email`

**Part of GitLab issue:** #94

**Files:**
- Modify: `apps/backend/src/connectors/types.ts`
- Modify: `apps/backend/src/routes/tickets.ts`
- Modify: `apps/backend/src/routes/connections.ts`

- [ ] **Step 1: Extend `ConnectionContext`**

In `apps/backend/src/connectors/types.ts`, add `email?`:

```ts
export interface ConnectionContext {
  baseUrl: string;
  token: string;
  email?: string;
}
```

- [ ] **Step 2: Update `tickets.ts` to pass `email`**

In `apps/backend/src/routes/tickets.ts`, both `listTickets` and `getTicket` calls currently pass `{ baseUrl: conn.baseUrl, token: conn.token }`. Change both to include `email`:

```ts
// In /tickets/list handler:
return connector.listTickets(
  { baseUrl: conn.baseUrl, token: conn.token, email: conn.email ?? undefined },
  validated,
);

// In /tickets/get handler:
return getConnector(conn.provider).getTicket(
  { baseUrl: conn.baseUrl, token: conn.token, email: conn.email ?? undefined },
  id,
);
```

- [ ] **Step 3: Update `connections.ts` to pass `email` to `testConnection`**

In `apps/backend/src/routes/connections.ts`, the `/connections/:id/test` handler calls `testConnection({ baseUrl: conn.baseUrl, token: conn.token })`. Change it to:

```ts
await getConnector(conn.provider).testConnection({
  baseUrl: conn.baseUrl,
  token: conn.token,
  email: conn.email ?? undefined,
});
```

- [ ] **Step 4: Run tests**

```
cd apps/backend && pnpm test
```

Expected: all tests pass (GitLab connector ignores the `email` field).

- [ ] **Step 5: Typecheck**

```
cd apps/backend && pnpm typecheck
```

Expected: no errors.

- [ ] **Step 6: Commit**

```
git add apps/backend/src/connectors/types.ts apps/backend/src/routes/tickets.ts apps/backend/src/routes/connections.ts
git commit -m "feat(#94): extend ConnectionContext with email, pass through in routes"
```

---

## Task 5: Jira Cloud connector

**GitLab issue:** #94 (continued)

**Files:**
- Create: `apps/backend/src/connectors/jira.ts`
- Create: `apps/backend/src/connectors/jira.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `apps/backend/src/connectors/jira.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { jiraConnector, JiraQuerySchema, normalizeIssue } from "./jira.js";

const conn = { baseUrl: "https://myorg.atlassian.net", token: "token123", email: "user@example.com" };

// Minimal ADF doc for descriptions
const adfDoc = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Fix the bug" }] }],
};

const minimalIssue = {
  id: "10001",
  key: "FOO-1",
  fields: {
    summary: "My ticket",
    description: adfDoc,
    status: { name: "In Progress" },
    assignee: { displayName: "Alice" },
    reporter: { displayName: "Bob" },
    labels: ["frontend"],
    parent: null,
    subtasks: [],
    customfield_10020: [{ name: "Sprint 3", state: "active" }],
  },
};

describe("JiraQuerySchema", () => {
  it("accepts empty object", () => {
    expect(JiraQuerySchema.safeParse({}).success).toBe(true);
  });

  it("accepts guided fields", () => {
    expect(
      JiraQuerySchema.safeParse({ project: "FOO", status: "In Progress", labels: ["bug"] }).success,
    ).toBe(true);
  });

  it("accepts raw jql", () => {
    expect(JiraQuerySchema.safeParse({ jql: 'project = "FOO"' }).success).toBe(true);
  });

  it("rejects labels that is not an array", () => {
    expect(JiraQuerySchema.safeParse({ labels: "bug" }).success).toBe(false);
  });
});

describe("normalizeIssue", () => {
  it("maps core fields", () => {
    const ticket = normalizeIssue(minimalIssue, "https://myorg.atlassian.net");
    expect(ticket.id).toBe("10001");
    expect(ticket.key).toBe("FOO-1");
    expect(ticket.title).toBe("My ticket");
    expect(ticket.status).toBe("In Progress");
    expect(ticket.url).toBe("https://myorg.atlassian.net/browse/FOO-1");
    expect(ticket.assignee).toBe("Alice");
    expect(ticket.author).toBe("Bob");
    expect(ticket.labels).toEqual(["frontend"]);
  });

  it("converts ADF description to markdown", () => {
    const ticket = normalizeIssue(minimalIssue, "https://myorg.atlassian.net");
    expect(ticket.description).toBe("Fix the bug");
  });

  it("picks active sprint as milestone", () => {
    const ticket = normalizeIssue(minimalIssue, "https://myorg.atlassian.net");
    expect(ticket.milestone).toBe("Sprint 3");
  });

  it("falls back to first sprint when none active", () => {
    const issue = {
      ...minimalIssue,
      fields: {
        ...minimalIssue.fields,
        customfield_10020: [{ name: "Sprint 1", state: "closed" }],
      },
    };
    const ticket = normalizeIssue(issue, "https://myorg.atlassian.net");
    expect(ticket.milestone).toBe("Sprint 1");
  });

  it("sets milestone to null when no sprint", () => {
    const issue = {
      ...minimalIssue,
      fields: { ...minimalIssue.fields, customfield_10020: null },
    };
    expect(normalizeIssue(issue, conn.baseUrl).milestone).toBeNull();
  });

  it("maps parent to TicketRef", () => {
    const issue = {
      ...minimalIssue,
      fields: {
        ...minimalIssue.fields,
        parent: { id: "10000", key: "FOO-0", fields: { summary: "Epic" } },
      },
    };
    const ticket = normalizeIssue(issue, conn.baseUrl);
    expect(ticket.parent).toEqual({ id: "10000", key: "FOO-0", title: "Epic" });
  });

  it("maps subtasks to children", () => {
    const issue = {
      ...minimalIssue,
      fields: {
        ...minimalIssue.fields,
        subtasks: [{ id: "10002", key: "FOO-2", fields: { summary: "Sub" } }],
      },
    };
    const ticket = normalizeIssue(issue, conn.baseUrl);
    expect(ticket.children).toEqual([{ id: "10002", key: "FOO-2", title: "Sub" }]);
  });
});

describe("jiraConnector.listTickets", () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it("calls POST /rest/api/3/search with JQL from guided fields", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ issues: [minimalIssue], total: 1 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const query = jiraConnector.validateQuery({ project: "FOO", status: "In Progress" });
    await jiraConnector.listTickets(conn, query);
    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://myorg.atlassian.net/rest/api/3/search");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body as string);
    expect(body.jql).toContain('project = "FOO"');
    expect(body.jql).toContain('status = "In Progress"');
  });

  it("uses raw jql when provided", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ issues: [], total: 0 }), { status: 200 }),
    );
    const query = jiraConnector.validateQuery({ jql: 'project = "BAR"' });
    await jiraConnector.listTickets(conn, query);
    const body = JSON.parse((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body.jql).toBe('project = "BAR"');
  });

  it("paginates until total is reached", async () => {
    const issue2 = { ...minimalIssue, id: "10002", key: "FOO-2" };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ issues: [minimalIssue], total: 2 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ issues: [issue2], total: 2 }), { status: 200 }));
    const query = jiraConnector.validateQuery({});
    const tickets = await jiraConnector.listTickets(conn, query);
    expect(tickets).toHaveLength(2);
  });
});

describe("jiraConnector.getTicket", () => {
  it("calls GET /rest/api/3/issue/:key", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(minimalIssue), { status: 200 }),
    );
    const ticket = await jiraConnector.getTicket(conn, "FOO-1");
    expect(ticket.key).toBe("FOO-1");
    const [url] = fetchSpy.mock.calls[0] as [string];
    expect(url).toContain("/rest/api/3/issue/FOO-1");
  });
});

describe("jiraConnector.testConnection", () => {
  it("resolves on 200", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 200 }));
    await expect(jiraConnector.testConnection(conn)).resolves.toBeUndefined();
  });

  it("throws on non-200", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("", { status: 401 }));
    await expect(jiraConnector.testConnection(conn)).rejects.toThrow();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

```
cd apps/backend && pnpm test jira
```

Expected: import error (`jira.ts` doesn't exist).

- [ ] **Step 3: Implement the Jira connector**

Create `apps/backend/src/connectors/jira.ts`:

```ts
import { z } from "zod";
import type { Ticket, TicketRef } from "@atelier/shared";
import type { ConnectionContext, TicketConnector } from "./types.js";
import { adfToMarkdown } from "./adf.js";

export const JiraQuerySchema = z.object({
  project: z.string().optional(),
  status: z.string().optional(),
  assignee: z.string().optional(),
  sprint: z.string().optional(),
  labels: z.array(z.string()).optional(),
  jql: z.string().optional(),
});

type JiraQuery = z.infer<typeof JiraQuerySchema>;

interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary: string;
    description: unknown;
    status: { name: string };
    assignee?: { displayName: string } | null;
    reporter?: { displayName: string } | null;
    labels: string[];
    parent?: { id: string; key: string; fields: { summary: string } } | null;
    subtasks?: Array<{ id: string; key: string; fields: { summary: string } }>;
    customfield_10020?: Array<{ name: string; state: string }> | null;
  };
}

function authHeader(conn: ConnectionContext): string {
  const creds = Buffer.from(`${conn.email ?? ""}:${conn.token}`).toString("base64");
  return `Basic ${creds}`;
}

function buildJql(q: JiraQuery): string {
  if (q.jql) return q.jql;
  const clauses: string[] = [];
  if (q.project) clauses.push(`project = "${q.project}"`);
  if (q.status) clauses.push(`status = "${q.status}"`);
  if (q.assignee) clauses.push(`assignee = "${q.assignee}"`);
  if (q.sprint) clauses.push(`sprint = "${q.sprint}"`);
  if (q.labels?.length)
    clauses.push(`labels in (${q.labels.map((l) => `"${l}"`).join(", ")})`);
  return clauses.join(" AND ");
}

export function normalizeIssue(raw: JiraIssue, baseUrl: string): Ticket {
  const sprint =
    raw.fields.customfield_10020?.find((s) => s.state === "active") ??
    raw.fields.customfield_10020?.[0] ??
    null;
  return {
    id: raw.id,
    key: raw.key,
    title: raw.fields.summary,
    description: adfToMarkdown(raw.fields.description),
    status: raw.fields.status.name,
    url: `${baseUrl}/browse/${raw.key}`,
    assignee: raw.fields.assignee?.displayName ?? null,
    author: raw.fields.reporter?.displayName ?? null,
    milestone: sprint?.name ?? null,
    labels: raw.fields.labels,
    parent: raw.fields.parent
      ? { id: raw.fields.parent.id, key: raw.fields.parent.key, title: raw.fields.parent.fields.summary }
      : null,
    children: (raw.fields.subtasks ?? []).map(
      (s): TicketRef => ({ id: s.id, key: s.key, title: s.fields.summary }),
    ),
  };
}

const ISSUE_FIELDS =
  "summary,description,status,assignee,reporter,labels,parent,subtasks,customfield_10020";

export const jiraConnector: TicketConnector = {
  provider: "jira",

  validateQuery(params: unknown): JiraQuery {
    return JiraQuerySchema.parse(params);
  },

  async listTickets(conn: ConnectionContext, query: unknown): Promise<Ticket[]> {
    const q = query as JiraQuery;
    const jql = buildJql(q);
    const tickets: Ticket[] = [];
    let startAt = 0;

    while (true) {
      const res = await fetch(`${conn.baseUrl}/rest/api/3/search`, {
        method: "POST",
        headers: {
          Authorization: authHeader(conn),
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jql, fields: ISSUE_FIELDS.split(","), startAt, maxResults: 50 }),
      });
      if (!res.ok) throw new Error(`Jira API error: ${res.status} ${res.statusText}`);
      const data = (await res.json()) as { issues: JiraIssue[]; total: number };
      tickets.push(...data.issues.map((i) => normalizeIssue(i, conn.baseUrl)));
      startAt += data.issues.length;
      if (startAt >= data.total || data.issues.length === 0) break;
    }
    return tickets;
  },

  async getTicket(conn: ConnectionContext, id: string): Promise<Ticket> {
    const res = await fetch(
      `${conn.baseUrl}/rest/api/3/issue/${encodeURIComponent(id)}?fields=${ISSUE_FIELDS}`,
      {
        headers: {
          Authorization: authHeader(conn),
          Accept: "application/json",
        },
      },
    );
    if (!res.ok) throw new Error(`Jira API error: ${res.status} ${res.statusText}`);
    return normalizeIssue((await res.json()) as JiraIssue, conn.baseUrl);
  },

  async testConnection(conn: ConnectionContext): Promise<void> {
    const res = await fetch(`${conn.baseUrl}/rest/api/3/myself`, {
      headers: {
        Authorization: authHeader(conn),
        Accept: "application/json",
      },
    });
    if (!res.ok) throw new Error(`Jira auth failed: ${res.status} ${res.statusText}`);
  },
};
```

- [ ] **Step 4: Run tests to verify they pass**

```
cd apps/backend && pnpm test jira
```

Expected: all tests pass.

- [ ] **Step 5: Typecheck**

```
cd apps/backend && pnpm typecheck
```

Expected: no errors.

- [ ] **Step 6: Commit**

```
git add apps/backend/src/connectors/jira.ts apps/backend/src/connectors/jira.test.ts
git commit -m "feat(#94): Jira Cloud connector"
```

---

## Task 6: Register Jira connector in registry

**GitLab issue:** #95

**Files:**
- Modify: `apps/backend/src/connectors/registry.ts`
- Modify: `apps/backend/src/connectors/registry.test.ts`

- [ ] **Step 1: Write the failing test**

Open `apps/backend/src/connectors/registry.test.ts` and add:

```ts
it("returns the Jira connector for provider 'jira'", () => {
  const connector = getConnector("jira");
  expect(connector.provider).toBe("jira");
});
```

- [ ] **Step 2: Run to verify it fails**

```
cd apps/backend && pnpm test registry
```

Expected: test fails with "No ticket connector for provider: jira".

- [ ] **Step 3: Register the connector**

In `apps/backend/src/connectors/registry.ts`, add the import and the entry:

```ts
import type { TicketConnector } from "./types.js";
import { gitlabConnector } from "./gitlab.js";
import { jiraConnector } from "./jira.js";

const connectors: Record<string, TicketConnector> = {
  gitlab: gitlabConnector,
  jira: jiraConnector,
};

export function getConnector(provider: string): TicketConnector {
  const connector = connectors[provider];
  if (!connector) throw new Error(`No ticket connector for provider: ${provider}`);
  return connector;
}
```

- [ ] **Step 4: Run tests**

```
cd apps/backend && pnpm test registry
```

Expected: all tests pass.

- [ ] **Step 5: Run full backend test suite**

```
cd apps/backend && pnpm test
```

Expected: all tests pass.

- [ ] **Step 6: Typecheck**

```
cd apps/backend && pnpm typecheck
```

- [ ] **Step 7: Commit**

```
git add apps/backend/src/connectors/registry.ts apps/backend/src/connectors/registry.test.ts
git commit -m "feat(#95): register Jira connector in registry"
```

---

## Task 7: `JQL` builder utility

**Part of GitLab issue:** #97

**Files:**
- Create: `apps/desktop/src/lib/jiraQuery.ts`
- Create: `apps/desktop/src/lib/jiraQuery.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `apps/desktop/src/lib/jiraQuery.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { buildJql } from "./jiraQuery";

describe("buildJql", () => {
  it("returns empty string for empty fields", () => {
    expect(buildJql({})).toBe("");
  });

  it("builds project clause", () => {
    expect(buildJql({ project: "FOO" })).toBe('project = "FOO"');
  });

  it("builds status clause", () => {
    expect(buildJql({ status: "In Progress" })).toBe('status = "In Progress"');
  });

  it("builds assignee clause", () => {
    expect(buildJql({ assignee: "alice" })).toBe('assignee = "alice"');
  });

  it("builds sprint clause", () => {
    expect(buildJql({ sprint: "Sprint 3" })).toBe('sprint = "Sprint 3"');
  });

  it("builds labels clause for multiple labels", () => {
    expect(buildJql({ labels: ["bug", "frontend"] })).toBe('labels in ("bug", "frontend")');
  });

  it("omits labels clause for empty array", () => {
    expect(buildJql({ labels: [] })).toBe("");
  });

  it("combines multiple fields with AND", () => {
    const jql = buildJql({ project: "FOO", status: "Open", labels: ["bug"] });
    expect(jql).toBe('project = "FOO" AND status = "Open" AND labels in ("bug")');
  });
});
```

- [ ] **Step 2: Run to verify they fail**

```
cd apps/desktop && pnpm test jiraQuery
```

Expected: import error.

- [ ] **Step 3: Implement the utility**

Create `apps/desktop/src/lib/jiraQuery.ts`:

```ts
export function buildJql(fields: {
  project?: string;
  status?: string;
  assignee?: string;
  sprint?: string;
  labels?: string[];
}): string {
  const clauses: string[] = [];
  if (fields.project) clauses.push(`project = "${fields.project}"`);
  if (fields.status) clauses.push(`status = "${fields.status}"`);
  if (fields.assignee) clauses.push(`assignee = "${fields.assignee}"`);
  if (fields.sprint) clauses.push(`sprint = "${fields.sprint}"`);
  if (fields.labels?.length)
    clauses.push(`labels in (${fields.labels.map((l) => `"${l}"`).join(", ")})`);
  return clauses.join(" AND ");
}
```

- [ ] **Step 4: Run tests**

```
cd apps/desktop && pnpm test jiraQuery
```

Expected: all 8 tests pass.

- [ ] **Step 5: Commit**

```
git add apps/desktop/src/lib/jiraQuery.ts apps/desktop/src/lib/jiraQuery.test.ts
git commit -m "feat(#97): buildJql utility for Jira query composition"
```

---

## Task 8: `JiraBoardForm` component

**GitLab issue:** #97 (continued)

**Files:**
- Create: `apps/desktop/src/components/organisms/JiraBoardForm.tsx`
- Create: `apps/desktop/src/components/organisms/JiraBoardForm.test.tsx`

- [ ] **Step 1: Add shadcn `Switch` and `Textarea` if not present**

Check if these components exist:

```
ls apps/desktop/src/components/ui/switch.tsx 2>/dev/null || echo MISSING
ls apps/desktop/src/components/ui/textarea.tsx 2>/dev/null || echo MISSING
```

For any that are MISSING, add them:

```
cd apps/desktop && pnpm dlx shadcn@latest add switch textarea -y
```

- [ ] **Step 2: Write the failing tests**

Create `apps/desktop/src/components/organisms/JiraBoardForm.test.tsx`:

```tsx
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { JiraBoardForm } from "./JiraBoardForm";

describe("JiraBoardForm", () => {
  it("renders guided fields by default when no jql in value", () => {
    render(<JiraBoardForm value={{}} onChange={vi.fn()} />);
    expect(screen.getByLabelText(/project/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/status/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/assignee/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/sprint/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/labels/i)).toBeInTheDocument();
  });

  it("renders JQL textarea when value.jql is set", () => {
    render(<JiraBoardForm value={{ jql: 'project = "FOO"' }} onChange={vi.fn()} />);
    expect(screen.getByLabelText(/jql query/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/project/i)).not.toBeInTheDocument();
  });

  it("calls onChange with project when Project field changes", () => {
    const onChange = vi.fn();
    render(<JiraBoardForm value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/project/i), { target: { value: "FOO" } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ project: "FOO" }));
  });

  it("calls onChange with labels array when Labels field changes", () => {
    const onChange = vi.fn();
    render(<JiraBoardForm value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/labels/i), { target: { value: "bug, frontend" } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ labels: ["bug", "frontend"] }));
  });

  it("switches to JQL mode and pre-populates from guided fields", () => {
    const onChange = vi.fn();
    render(
      <JiraBoardForm
        value={{ project: "FOO", status: "Open" }}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole("switch", { name: /jql/i }));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ jql: expect.stringContaining('project = "FOO"') }),
    );
  });

  it("switches back to guided mode and clears jql key", () => {
    const onChange = vi.fn();
    render(
      <JiraBoardForm value={{ jql: 'project = "FOO"' }} onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole("switch", { name: /jql/i }));
    const call = onChange.mock.calls[0][0] as Record<string, unknown>;
    expect(call.jql).toBeUndefined();
  });

  it("calls onChange with jql when JQL textarea changes", () => {
    const onChange = vi.fn();
    render(<JiraBoardForm value={{ jql: "" }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/jql query/i), {
      target: { value: 'project = "BAR"' },
    });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ jql: 'project = "BAR"' }));
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

```
cd apps/desktop && pnpm test JiraBoardForm
```

Expected: import error.

- [ ] **Step 4: Implement the component**

Create `apps/desktop/src/components/organisms/JiraBoardForm.tsx`:

```tsx
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { buildJql } from "@/lib/jiraQuery";

type Props = {
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
};

const fieldClass = "h-7 font-mono text-[10px]";
const labelClass = "font-mono text-[9px] uppercase tracking-[0.15em] text-muted-foreground/60";

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

export function JiraBoardForm({ value, onChange }: Props) {
  const [jqlMode, setJqlMode] = useState(Boolean(value.jql !== undefined));

  function build(patch: Record<string, unknown>): void {
    const next: Record<string, unknown> = { ...value, ...patch };
    for (const key of Object.keys(next)) {
      const v = next[key];
      if (v === "" || v === undefined || (Array.isArray(v) && v.length === 0)) delete next[key];
    }
    onChange(next);
  }

  function switchToJql(): void {
    const { jql: _jql, ...fields } = value;
    const composed = buildJql({
      project: str(fields.project),
      status: str(fields.status),
      assignee: str(fields.assignee),
      sprint: str(fields.sprint),
      labels: Array.isArray(fields.labels) ? (fields.labels as string[]) : undefined,
    });
    onChange({ jql: composed });
    setJqlMode(true);
  }

  function switchToGuided(): void {
    const { jql: _jql, ...rest } = value;
    onChange({ ...rest });
    setJqlMode(false);
  }

  const labels = Array.isArray(value.labels) ? (value.labels as string[]).join(", ") : "";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className={labelClass}>JQL</span>
        <Switch
          id="jira-jql-toggle"
          checked={jqlMode}
          onCheckedChange={(checked) => (checked ? switchToJql() : switchToGuided())}
          aria-label="Toggle JQL mode"
        />
      </div>

      {jqlMode ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="jira-jql" className={labelClass}>
            JQL Query
          </Label>
          <Textarea
            id="jira-jql"
            value={str(value.jql)}
            onChange={(e) => build({ jql: e.target.value })}
            placeholder='project = "FOO" AND status = "In Progress"'
            className="font-mono text-[10px]"
            rows={3}
          />
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor="jira-project" className={labelClass}>Project</Label>
            <Input
              id="jira-project"
              type="text"
              value={str(value.project)}
              onChange={(e) => build({ project: e.target.value })}
              placeholder="FOO"
              className={fieldClass}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="jira-status" className={labelClass}>Status</Label>
            <Input
              id="jira-status"
              type="text"
              value={str(value.status)}
              onChange={(e) => build({ status: e.target.value })}
              placeholder="In Progress"
              className={fieldClass}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="jira-assignee" className={labelClass}>Assignee</Label>
            <Input
              id="jira-assignee"
              type="text"
              value={str(value.assignee)}
              onChange={(e) => build({ assignee: e.target.value })}
              placeholder="username"
              className={fieldClass}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="jira-sprint" className={labelClass}>Sprint</Label>
            <Input
              id="jira-sprint"
              type="text"
              value={str(value.sprint)}
              onChange={(e) => build({ sprint: e.target.value })}
              placeholder="Sprint 3"
              className={fieldClass}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="jira-labels" className={labelClass}>Labels</Label>
            <Input
              id="jira-labels"
              type="text"
              value={labels}
              onChange={(e) =>
                build({
                  labels: e.target.value
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              placeholder="bug, frontend"
              className={fieldClass}
            />
          </div>
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Run tests**

```
cd apps/desktop && pnpm test JiraBoardForm
```

Expected: all 6 tests pass.

- [ ] **Step 6: Typecheck**

```
cd apps/desktop && pnpm typecheck
```

- [ ] **Step 7: Commit**

```
git add apps/desktop/src/components/organisms/JiraBoardForm.tsx apps/desktop/src/components/organisms/JiraBoardForm.test.tsx apps/desktop/src/components/ui/switch.tsx apps/desktop/src/components/ui/textarea.tsx
git commit -m "feat(#97): JiraBoardForm component with guided fields and JQL toggle"
```

---

## Task 9: Wire `QueryForm` and fix `BoardView` provider derivation

**GitLab issue:** #98

**Files:**
- Modify: `apps/desktop/src/components/organisms/QueryForm.tsx`
- Modify: `apps/desktop/src/components/organisms/BoardView.tsx`

- [ ] **Step 1: Add Jira case to `QueryForm`**

In `apps/desktop/src/components/organisms/QueryForm.tsx`, add the import and the new case:

```tsx
import type { Provider } from "@atelier/shared";
import { GitLabBoardForm } from "./GitLabBoardForm";
import { JiraBoardForm } from "./JiraBoardForm";

type Query = Record<string, unknown>;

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
  }
}
```

- [ ] **Step 2: Fix `BoardView` provider derivation for draft mode**

In `apps/desktop/src/components/organisms/BoardView.tsx`:

**Add the `Connection` import** at the top alongside the existing `@atelier/shared` import:

```ts
import type { Provider, Ticket, TicketRef, Connection } from "@atelier/shared";
```

**Add `connections` state** near the other `useState` declarations:

```ts
const [connections, setConnections] = useState<Connection[]>([]);
```

**Add a `useEffect`** to load connections on mount (place it alongside the other `useEffect` calls):

```ts
useEffect(() => {
  client.listConnections().then(setConnections).catch(() => {});
}, [client]);
```

**Locate and replace** the hardcoded provider line:

```ts
// Only GitLab connections exist in v1, so the draft provider is hardcoded intentionally.
const provider: Provider = (mode === "saved" ? savedBoard?.provider : "gitlab") ?? "gitlab";
```

Replace with:

```ts
const draftProvider: Provider =
  connections.find((c) => c.id === initialConnectionId)?.provider ?? "gitlab";
const provider: Provider = mode === "saved" ? (savedBoard?.provider ?? "gitlab") : draftProvider;
```

- [ ] **Step 3: Typecheck**

```
cd apps/desktop && pnpm typecheck
```

Expected: no errors.

- [ ] **Step 4: Run desktop tests**

```
cd apps/desktop && pnpm test
```

Expected: all tests pass.

- [ ] **Step 5: Commit**

```
git add apps/desktop/src/components/organisms/QueryForm.tsx apps/desktop/src/components/organisms/BoardView.tsx
git commit -m "feat(#98): wire Jira to QueryForm, derive draft provider from connection list"
```

---

## Task 10: `IntegrationsTab` — Jira provider option and email field

**GitLab issue:** #96

**Files:**
- Modify: `apps/desktop/src/components/organisms/IntegrationsTab.tsx`
- Modify: `apps/desktop/src/components/organisms/IntegrationsTab.test.tsx`

- [ ] **Step 1: Write the failing tests**

`IntegrationsTab` calls `client.listConnections()` on mount. The existing test file mocks `useBackend` via `vi.hoisted` + `vi.mock`. Look at the top of the existing `IntegrationsTab.test.tsx` for how `mockClient` is defined and place the new tests inside the same `describe` block so they share that setup.

Add these test cases:

```tsx
it("shows email field when provider is jira", async () => {
  render(<IntegrationsTab />);
  await userEvent.selectOptions(screen.getByLabelText(/provider/i), "jira");
  expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
});

it("hides email field when provider is gitlab", () => {
  render(<IntegrationsTab />);
  // GitLab is the default — email field must not appear
  expect(screen.queryByLabelText(/email/i)).not.toBeInTheDocument();
});

it("disables Add when email is empty for Jira", async () => {
  render(<IntegrationsTab />);
  await userEvent.selectOptions(screen.getByLabelText(/provider/i), "jira");
  await userEvent.type(screen.getByLabelText(/name/i), "My Jira");
  await userEvent.type(screen.getByLabelText(/base url/i), "https://myorg.atlassian.net");
  await userEvent.type(screen.getByLabelText(/token/i), "tok");
  // email intentionally left empty
  expect(screen.getByRole("button", { name: /add/i })).toBeDisabled();
});
```

- [ ] **Step 2: Run tests to verify they fail**

```
cd apps/desktop && pnpm test IntegrationsTab
```

Expected: 3 new failures.

- [ ] **Step 3: Implement the changes in `IntegrationsTab.tsx`**

Add `email` state and conditional rendering. Find the existing state declarations and add:

```ts
const [email, setEmail] = useState("");
```

In the `onAdd` handler, pass `email`:

```ts
await client.createConnection({
  id: crypto.randomUUID(),
  name,
  provider,
  baseUrl,
  token,
  ...(provider === "jira" && email ? { email } : {}),
});
```

In the reset block after a successful add:

```ts
setEmail("");
```

Update the `canAdd` guard to require email for Jira:

```ts
const canAdd =
  name.trim() !== "" &&
  baseUrl.trim() !== "" &&
  token.trim() !== "" &&
  (provider !== "jira" || email.trim() !== "");
```

In the `<SelectContent>` for provider, add the Jira item:

```tsx
<SelectItem value="gitlab">gitlab</SelectItem>
<SelectItem value="jira">jira</SelectItem>
```

After the Token field and its hint, add the conditional email block:

```tsx
{provider === "jira" && (
  <div className="flex flex-col gap-1.5">
    <Label htmlFor="integration-email" className={labelClass}>
      Email
    </Label>
    <Input
      id="integration-email"
      type="email"
      value={email}
      onChange={(e) => setEmail(e.target.value)}
      placeholder="you@example.com"
      className="font-mono text-xs"
    />
    <span className="font-mono text-[10px] text-muted-foreground/50">
      Account email for Basic Auth (Jira Cloud).
    </span>
  </div>
)}
```

- [ ] **Step 4: Run tests**

```
cd apps/desktop && pnpm test IntegrationsTab
```

Expected: all tests pass.

- [ ] **Step 5: Typecheck**

```
cd apps/desktop && pnpm typecheck
```

- [ ] **Step 6: Commit**

```
git add apps/desktop/src/components/organisms/IntegrationsTab.tsx apps/desktop/src/components/organisms/IntegrationsTab.test.tsx
git commit -m "feat(#96): IntegrationsTab — Jira provider option and email field"
```

---

## Task 11: Final verification

- [ ] **Step 1: Run full test suite**

```
pnpm -r typecheck && pnpm -r test
```

Expected: all tests pass, no type errors.

- [ ] **Step 2: Verify pnpm-workspace.yaml is up-to-date**

If `@atlaskit/adf-utils` required an `allowBuilds` entry, confirm it is present in `pnpm-workspace.yaml`.

- [ ] **Step 3: Final commit if any cleanup**

If any cleanup files were left uncommitted:

```
git status
# Stage and commit only if needed
```
