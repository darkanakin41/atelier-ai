# Ticket → session linking — design

> Issue: [#128](https://gitlab.local.darkanakin41.com/project/atelier-ai/-/work_items/128) · Date: 2026-07-20 · Status: approved, pre-implementation

## Goal

Today, "Send to agent" (`sendTicketToAgent` in `store/workspaces.ts`) is a one-shot, fire-and-forget action: it writes a `.atelier/TICKET-<key>.md` file and seeds a new agent session's `initialPrompt` with a short pointer ("Read ./…TICKET-<key>.md and start working on it."). Nothing records that the resulting session is *about* that ticket, and the ticket content itself has no comments — only title/description/labels/parent.

This design adds two independent, additive pieces:

1. **Comments** in the seeded ticket context (title/description/comments, as the issue requests), fetched only for the single-ticket "send to agent" path — not the board list view.
2. **A session-level ticket reference**, persisted on the `Session` that `sendTicketToAgent` creates, surfaced as a small badge in the pane header.

Scope boundary (explicit, decided during design): no persistent workspace-level link, no remote-workspace support, no "refresh ticket context" action. Relaunching a session normally (not via "Send to agent") does not auto-seed anything — this is not a durable workspace↔ticket binding, just a marker on the one session that was created from a ticket.

## 1. Shared schema — `packages/shared/src/types/ticket.ts`

Add a comment shape and a `comments` field on `Ticket`, defaulting to empty so existing `listTickets` responses (which never populate it) validate unchanged:

```ts
export const TicketCommentSchema = z.object({
  id: z.string(),
  author: z.string().nullable(),
  body: z.string(),
  createdAt: z.string().nullable(),
});
export type TicketComment = z.infer<typeof TicketCommentSchema>;

export const TicketSchema = z.object({
  // ...existing fields...
  comments: z.array(TicketCommentSchema).default([]),
});
```

## 2. Backend connectors — fetch comments only in `getTicket`

`normalizeIssue()` stays pure/sync in both connectors (no fetch, no signature change) and always returns `comments: []`. Each connector's `getTicket` fetches comments as a second call and splices them into the normalized result — `listTickets` is untouched, so browsing a board incurs no extra API calls.

**`connectors/gitlab.ts`** — add a `getIssueNotes` fetch and merge in `getTicket` (currently gitlab.ts:107-112):

```ts
interface GitLabNote {
  id: number;
  body: string;
  author?: { username: string } | null;
  created_at?: string;
  system: boolean;
}

async function getIssueNotes(conn: ConnectionContext, project: string, iid: string): Promise<TicketComment[]> {
  const url = `${apiRoot(conn.baseUrl)}/projects/${encodeURIComponent(project)}/issues/${encodeURIComponent(iid)}/notes`;
  const res = await gitlabFetch(url, conn.token);
  const notes = (await res.json()) as GitLabNote[];
  return notes
    .filter((n) => !n.system) // exclude "changed the description" / "closed" activity notes
    .map((n) => ({ id: String(n.id), author: n.author?.username ?? null, body: n.body, createdAt: n.created_at ?? null }));
}

async getTicket(conn, id) {
  const [project, iid] = String(id).split("/");
  const url = `${apiRoot(conn.baseUrl)}/projects/${encodeURIComponent(project)}/issues/${encodeURIComponent(iid)}`;
  const res = await gitlabFetch(url, conn.token);
  const ticket = normalizeIssue((await res.json()) as GitLabIssue);
  ticket.comments = await getIssueNotes(conn, project, iid);
  return ticket;
},
```

**`connectors/jira.ts`** — add a comments fetch, reusing the existing `adfToMarkdown` (already imported for description) and merge in `getTicket` (currently jira.ts:106-118):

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

async getTicket(conn, id) {
  const res = await jiraFetch(/* ...unchanged... */);
  if (!res.ok) throw new Error(/* ...unchanged... */);
  const ticket = normalizeIssue((await res.json()) as JiraIssue, conn.baseUrl);
  ticket.comments = await getIssueComments(conn, id);
  return ticket;
},
```

## 3. TICKET.md generation — `apps/desktop/src/lib/ticketMarkdown.ts`

Append a `## Comments` section after `## Description`, only when non-empty, oldest first (API order):

```ts
if (ticket.comments.length) {
  lines.push("", "## Comments", ...ticket.comments.flatMap((c) => [`**${c.author ?? "unknown"}:**`, c.body, ""]));
}
```

## 4. Session-level ticket reference

**`apps/desktop/src/lib/workspaceTypes.ts`** — add to `Session`, next to `claudeSessionId`:

```ts
// Set only on a session created via "Send to agent" (store/workspaces.ts's
// sendTicketToAgent). Persisted to the restore blueprint so the badge survives
// a restart; not re-derived or refreshed after creation.
linkedTicket?: { connectionId: string; provider: Provider; key: string; url: string };
```

**`apps/desktop/src/lib/sessionRestore.ts`** — mirror the three existing `flagged` touch points (blueprint type, `toBlueprint`, `rehydrate`) for `linkedTicket`.

**`apps/desktop/src/store/workspaces.ts`**:
- `makeSession` gains a `linkedTicket?: Session["linkedTicket"]` parameter, stamped straight onto the returned session (mirrors how `initialPrompt` is threaded today).
- `addSessionOfKind` gains the same parameter, passed through to `makeSession`.
- `sendTicketToAgent`'s input type gains `connectionId: string` and `provider: Provider` (the caller already has both in scope — see below), and its final call becomes:
  ```ts
  addSessionOfKind(set, workspaceId, "agent", undefined, instruction, {
    connectionId, provider, key: ticket.key, url: ticket.url,
  });
  ```

**Call site — `apps/desktop/src/components/organisms/BoardView.tsx`**: it already holds `connectionId` (line 33) and `provider` (line 49) in scope where `SendToAgentDialog` is rendered (line 317-322). Pass both through as new props:
```tsx
<SendToAgentDialog ticket={sendTicket} connectionId={connectionId!} provider={provider} open onOpenChange={...} />
```
`SendToAgentDialog` forwards them into its two `sendTicketToAgent(...)` calls (currently lines 59/61) unchanged otherwise.

## 5. UI badge — `apps/desktop/src/components/SessionPane.tsx`

A small pill next to `StatusDot` (around line 234), shown only when `session.linkedTicket` is set:

```tsx
{session.linkedTicket && (
  <button
    type="button"
    onClick={(e) => { e.stopPropagation(); void openUrl(session.linkedTicket!.url); }}
    className="rounded px-1 font-mono text-[10px] text-muted-foreground/60 hover:bg-muted/60 hover:text-foreground"
    tabIndex={-1}
    title={`Open ${session.linkedTicket.key}`}
  >
    {session.linkedTicket.key}
  </button>
)}
```

`openUrl` from `@tauri-apps/plugin-shell`, same import already used in `SendToAgentDialog.tsx` for opening ticket links.

## 6. Testing

- `packages/shared` — `TicketSchema`/`TicketCommentSchema`: valid payload, missing `comments` defaults to `[]`, rejects a comment missing `body`.
- `apps/backend` connector tests — GitLab: `getTicket` fetches notes and filters `system: true` entries; Jira: `getTicket` fetches comments and runs each through `adfToMarkdown`. `listTickets` unchanged (no notes/comment call).
- `apps/desktop/src/lib/ticketMarkdown.test.ts` — comments section omitted when `comments: []`; rendered in order when present.
- `apps/desktop/src/store/workspaces.test.ts` — `sendTicketToAgent` stamps `linkedTicket` on the created session with the passed `connectionId`/`provider`/`key`/`url`.
- `apps/desktop/src/lib/sessionRestore.test.ts` — `linkedTicket` round-trips through `toBlueprint`/`rehydrate` (mirror existing `flagged` coverage).
- `apps/desktop/src/components/SessionPane.test.tsx` — badge renders only when `linkedTicket` is set, shows the key, and calls `openUrl` with the ticket URL on click.

## Scope boundary / non-goals

- No persistent workspace-level ticket link (no `Workspace.linkedTicket`, no backend schema/route change) — only the one session created by "Send to agent" carries the reference.
- No remote-workspace support — `sendTicketToAgent` still bails on `ws.remoteHost` (unchanged existing behavior).
- No "refresh ticket context" action, no re-fetch of comments after the initial send, no UI for browsing comments outside the generated TICKET.md.
- No change to `listTickets`/`BoardView`'s list rendering — comments are never fetched or shown in the board list, only in the single-ticket send-to-agent path.
