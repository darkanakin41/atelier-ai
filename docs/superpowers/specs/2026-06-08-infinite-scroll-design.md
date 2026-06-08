# Infinite Scroll for Ticket Lists

**Date:** 2026-06-08
**Status:** Approved

## Problem

The current `/tickets/list` backend endpoint fetches every page from the provider (Jira, GitLab) in a single request and returns the full list to the frontend. For large Jira projects this makes the initial load slow and memory-heavy. We need true server-side pagination so the frontend fetches one page at a time, loading more as the user scrolls.

## Approach

Cursor pass-through: the shared API exposes an opaque `pageToken` string. Each connector interprets it in terms of its own pagination mechanism. The frontend treats it as a black box — stores it, passes it back, never inspects it.

- **Jira** — `pageToken` maps directly to Jira Cloud's `nextPageToken` on `POST /rest/api/3/search/jql`. Response includes `isLast` boolean.
- **GitLab** — `pageToken` is a page-number string (default `"1"`). GitLab returns `x-next-page` response header; absence of that header signals the last page.

## Data Flow

```
BoardView
  → BackendClient.listTickets(connId, query, pageToken?)
  → POST /tickets/list { connectionId, query, pageToken? }
  → TicketConnector.listTickets(conn, query, pageToken?)
  → Provider API (one page only)
  ← { tickets[], nextPageToken?, isLast }
BoardView appends tickets, stores nextPageToken
IntersectionObserver sentinel fires → load next page
```

## Layer Changes

### `packages/shared/src/types/board.ts`

- `ListTicketsRequestSchema` gains `pageToken: z.string().optional()`
- New `ListTicketsResponseSchema`:
  ```ts
  z.object({
    tickets: z.array(TicketSchema),
    nextPageToken: z.string().optional(),
    isLast: z.boolean(),
  })
  ```
- Export `ListTicketsResponse` type

### `apps/backend/src/connectors/types.ts`

`listTickets` signature changes to:
```ts
listTickets(
  conn: ConnectionContext,
  query: unknown,
  pageToken?: string,
): Promise<{ tickets: Ticket[]; nextPageToken?: string; isLast: boolean }>
```

### `apps/backend/src/connectors/jira.ts`

- Remove the `while(true)` pagination loop — single fetch per call
- Pass `pageToken` as `nextPageToken` in the Jira request body
- Return `{ tickets, nextPageToken: data.nextPageToken, isLast: data.isLast }`

### `apps/backend/src/connectors/gitlab.ts`

- Remove the `for` loop — single fetch per call
- Parse `pageToken` as a page number (default `1`)
- `params.set("page", pageToken ?? "1")`
- Read `x-next-page` from response headers as the next cursor
- `isLast`: true when `x-next-page` header is absent or empty
- Return `{ tickets, nextPageToken: nextPage || undefined, isLast }`

### `apps/backend/src/routes/tickets.ts`

- Parse `pageToken?` from request body (via updated `ListTicketsRequestSchema`)
- Pass to `connector.listTickets(ctx, validated, pageToken)`
- Return the `{ tickets, nextPageToken?, isLast }` response directly

### `apps/desktop/src/lib/backendClient.ts`

- `listTickets` gains `pageToken?: string` parameter
- Return type changes to `Promise<ListTicketsResponse>`

### `apps/desktop/src/components/organisms/BoardView.tsx`

**New state:**
```ts
const [nextPageToken, setNextPageToken] = useState<string | null>(null);
const [isLast, setIsLast] = useState(false);
```

**Existing status values** (`idle | loading | done | error | incomplete`) are unchanged.

**Two new status values:**
- `"loadingMore"` — fetching a subsequent page; existing tickets remain visible; small spinner at the bottom of the list
- `"errorMore"` — subsequent page failed; existing tickets remain visible; retry strip at list bottom

**State transitions:**
- Query/connection change → reset `tickets`, `nextPageToken`, `isLast` → set status `"loading"` → fetch page 1
- Page 1 success → append tickets, update token/isLast → status `"done"`
- Page 1 failure → status `"error"` or `"incomplete"` (unchanged)
- IntersectionObserver fires (guard: status not `loading`/`loadingMore`, `isLast` false) → status `"loadingMore"` → fetch next page
- Subsequent page success → append, update token/isLast → status `"done"`
- Subsequent page failure → status `"errorMore"` (retry button visible)
- Retry click → repeat `loadMore`
- `isLast` becomes true → disconnect observer

**Stale-response guard:** a `loadSerial` ref (incremented on each query/connection reset) prevents a slow in-flight page from appending to a list that has already been reset.

**Sentinel div:** a `<div ref={sentinelRef} />` at the bottom of the scrollable ticket list. `loadMore` is stored in a `useRef` (always current, never a `useEffect` dependency) so the observer `useEffect` doesn't recreate on every render. The observer `useEffect` depends only on `[isLast]` — it creates the observer when `isLast` is false and skips / disconnects when it is true. It also cleans up on unmount.

## Error Handling

| Scenario | Behaviour |
|---|---|
| Page 1 fetch fails | Full error state (existing behaviour unchanged) |
| Page 1 returns 400 | `"incomplete"` state (existing behaviour unchanged) |
| Subsequent page fails | `"errorMore"`: tickets so far remain; retry strip at list bottom |
| `isLast: true` with empty `tickets[]` | Stop paginating; do not append |
| Stale response arrives after query reset | Discarded via `loadSerial` guard |

## Testing

### `packages/shared/src/types/board.test.ts`
- `pageToken` field: valid string, absent (optional)
- `ListTicketsResponseSchema`: valid payload, `nextPageToken` absent, `isLast: false` with token

### `apps/backend/src/connectors/jira.test.ts`
- Single page (`isLast: true`) — no cursor in response
- Two pages — cursor threaded from page 1 response into page 2 request body
- Remove / replace existing `startAt`/`total` pagination test

### `apps/backend/src/connectors/gitlab.test.ts`
- Single page (no `x-next-page` header) — `isLast: true`, no cursor
- Two pages — `x-next-page` header forwarded as `nextPageToken`, page 2 request uses it

### `apps/backend/src/routes/connections.test.ts`
- `pageToken` forwarded to connector

### `apps/desktop/src/lib/backendClient.test.ts`
- Updated `listTickets` call shape

### `apps/desktop/src/components/organisms/BoardView.test.tsx`
- Page 2 loads and appends when IntersectionObserver sentinel fires (mock observer)
- `isLast: true` on page 1 → observer never fires
- `errorMore`: retry button visible; click triggers another `loadMore`
- Stale response discarded after query change
