# Jira Cloud Integration — Design Spec

**Date:** 2026-06-08
**Scope:** Jira Cloud as a second ticket provider alongside the existing GitLab connector.

---

## Overview

Add Jira Cloud as a provider in the board-space integration layer. The architecture already separates provider-specific logic (connectors) from the core (shared types, routes, frontend dispatch) — this change slots Jira into every extension point without altering the core.

Jira Cloud differences from GitLab that drive the design:
- **Auth:** Basic Auth with `email:apiToken` (base64), not a Bearer PAT.
- **Description format:** ADF (Atlassian Document Format) — a JSON tree, not plain text or markdown. Requires a dedicated converter.
- **Query language:** JQL. The board form exposes both guided fields and a raw JQL input.

---

## 1. Shared Types (`packages/shared/src/types/`)

### `connection.ts`

Extend `ProviderSchema`:
```ts
export const ProviderSchema = z.enum(["gitlab", "jira"]);
```

Extend `CreateConnectionSchema` with an optional `email` field (write-only, like `token`):
```ts
export const CreateConnectionSchema = ConnectionSchema.omit({
  createdAt: true,
  updatedAt: true,
}).extend({
  token: z.string().min(1),
  email: z.string().email().optional(),
});
```

`ConnectionSchema` (the returned shape) is unchanged — `email` is never returned to clients.

### `board.ts`

No changes needed. `BoardDescriptorSchema.provider` references `ProviderSchema` and picks up `"jira"` automatically.

### `ticket.ts`

No changes needed. The existing `Ticket` fields cover all Jira fields:
- `key` → `PROJ-123`
- `status` → `issue.fields.status.name`
- `milestone` → sprint name (`customfield_10020[0].name`)
- `parent` → epic
- `children` → subtasks
- `labels` → `issue.fields.labels`

---

## 2. Backend

### `apps/backend/src/db/schema.ts`

Add nullable `email` column to the `connections` table:
```ts
email: text("email"),
```

A Drizzle migration is required. The column is nullable (GitLab connections have no email).

### `apps/backend/src/connectors/types.ts`

Extend `ConnectionContext` to carry the optional email:
```ts
export interface ConnectionContext {
  baseUrl: string;
  token: string;
  email?: string;
}
```

The GitLab connector ignores `email`. The Jira connector uses it for Basic Auth.

### `apps/backend/src/connectors/adf.ts` (new)

Single exported function: `adfToMarkdown(adf: unknown): string`.

Walks the ADF node tree (provided by `@atlaskit/adf-utils`) and emits a markdown string. Supported nodes:

| ADF node | Markdown output |
|---|---|
| `doc` | join children with `\n\n` |
| `paragraph` | inline children joined, followed by `\n\n` |
| `text` | raw text, with marks applied |
| `heading` (level 1–6) | `#` × level + space + text |
| `bulletList` | `- ` prefixed items |
| `orderedList` | `1. ` prefixed items |
| `listItem` | its children |
| `codeBlock` (with `language` attr) | fenced ` ``` ` block |
| `blockquote` | `> ` prefixed lines |
| `hardBreak` | `\n` |
| `mention` | `@displayName` |
| `inlineCard` | the card URL |

Marks on `text` nodes: `strong` → `**`, `em` → `_`, `code` → `` ` ``, `strike` → `~~`.

Unknown nodes: recursively extract text content and emit plain.

`null` or non-object input returns `""`.

### `apps/backend/src/connectors/jira.ts` (new)

Implements `TicketConnector` for Jira Cloud.

**`JiraQuerySchema`:**
```ts
z.object({
  project:  z.string().optional(),
  status:   z.string().optional(),
  assignee: z.string().optional(),
  sprint:   z.string().optional(),
  labels:   z.array(z.string()).optional(),
  jql:      z.string().optional(),
})
```

If `jql` is present it is used as-is. Otherwise the guided fields are composed into a JQL string:
```
project = "FOO" AND status = "In Progress" AND assignee = "jsmith" AND sprint = "Sprint 3" AND labels in ("bug")
```

**Auth:** `Authorization: Basic <base64(email:token)>` on every request.

**`listTickets`:** `POST /rest/api/3/search` with `{ jql, fields: [...], startAt, maxResults: 50 }`. Pages until `startAt + results.length >= total`.

**`getTicket`:** `GET /rest/api/3/issue/{key}?fields=summary,description,status,assignee,reporter,labels,parent,subtasks,customfield_10020`.

**`testConnection`:** `GET /rest/api/3/myself` — succeeds if status 200.

**`normalizeIssue`:**
```
id          = issue.id
key         = issue.key
title       = issue.fields.summary
description = adfToMarkdown(issue.fields.description)
status      = issue.fields.status.name
url         = `${baseUrl}/browse/${issue.key}`
assignee    = issue.fields.assignee?.displayName ?? null
author      = issue.fields.reporter?.displayName ?? null
milestone   = issue.fields.customfield_10020?.[0]?.name ?? null   (active sprint)
labels      = issue.fields.labels
parent      = epic ref if issue.fields.parent exists
children    = issue.fields.subtasks mapped to TicketRef
```

### `apps/backend/src/connectors/registry.ts`

```ts
import { jiraConnector } from "./jira.js";

const connectors: Record<string, TicketConnector> = {
  gitlab: gitlabConnector,
  jira:   jiraConnector,
};
```

---

## 3. Frontend

### `IntegrationsTab.tsx`

- Add `"jira"` `<SelectItem>` to the provider dropdown.
- Add `email` state field (string, initially `""`).
- Render an email `<Input>` (id `integration-email`) conditionally when `provider === "jira"`.
- `canAdd` guard: require `email` to be non-empty when `provider === "jira"`.
- Pass `email: email || undefined` to `client.createConnection(...)`.
- Reset `email` to `""` after a successful add.
- Show hint text under the email field: `"Account email for Basic Auth (Jira Cloud)."`.

### `JiraBoardForm.tsx` (new organism)

Props: `{ value: Record<string, unknown>, onChange: (v: Record<string, unknown>) => void }` — same shape as `GitLabBoardForm`.

Two modes, toggled by a `Switch` labelled "JQL":

**Guided mode** fields:
- Project (text, `project`)
- Status (text, `status`)
- Assignee (text, `assignee`)
- Sprint (text, `sprint`)
- Labels (comma-separated text, stored as `string[]`)

**JQL mode:**
- Single `<textarea>` for raw JQL.
- When switching from guided → JQL, pre-populate the textarea with the composed JQL so the user can see and edit it.
- When switching from JQL → guided, clear the `jql` key and restore individual fields.

`onChange` emits the full query object with either `jql` set (JQL mode) or the guided fields set (guided mode).

### `QueryForm.tsx`

Add `case "jira": return <JiraBoardForm value={value} onChange={onChange} />;`.

### `BoardView.tsx`

Remove the hardcoded `provider: "gitlab"` fallback for draft boards. Instead, derive the provider from the selected connection: when `initialConnectionId` is set, look it up in the connections list from the backend store and read its `provider`. The `BoardDescriptor` stores the correct provider at save time.

---

## 4. Testing

### Backend

- **`adf.test.ts`** — one test per supported node type, nested structures, text marks, unknown node fallback, `null`/empty input.
- **`jira.test.ts`** — `normalizeIssue` with fixture payloads (ADF description, sprint field, subtasks, epic parent), `validateQuery` (JQL path, guided path, empty/invalid), `listTickets`/`getTicket`/`testConnection` with `fetch` mocked.
- **`registry.test.ts`** — assert `getConnector("jira")` returns the Jira connector.

### Shared

- **`connection.test.ts`** — valid Jira create (with email), valid GitLab create (no email), invalid email format rejected.

### Frontend

- **`JiraBoardForm.test.tsx`** — renders guided fields, switches to JQL mode, pre-populates JQL from guided state on switch, calls `onChange` with correct shape in both modes.
- **`IntegrationsTab.test.tsx`** — email field appears when Jira selected, hidden for GitLab, `canAdd` is false when email empty for Jira.

---

## Dependencies

- `@atlaskit/adf-utils` — ADF node-tree utilities. Must be added to `allowBuilds` in `pnpm-workspace.yaml` if it has a postinstall script.

---

## Out of Scope

- Jira Data Center / Server (different auth, API v2, wiki markup descriptions).
- OAuth 2.0 for Jira Cloud.
- Writing back to Jira (status transitions, comments).
- Jira-specific ticket fields in `TicketDetail` (e.g. story points, priority, components).
