# Hookbird — Webhook Client Design

**Date:** 2026-06-15
**Status:** Approved

## Overview

A standalone, self-hosted webhook inspection and forwarding tool. Receives inbound HTTP calls on named routes, stores them with full request data, displays them in a real-time browser UI, and optionally forwards them to a configured target URL.

Inspired by webhook.cool. Runs locally, fully owned.

---

## Architecture

Separate repository (`hookbird`). Two build artifacts, one Node.js process:

- **Backend** (`src/server/`) — Fastify. Owns the inbound webhook listener, management REST API, WebSocket live-push, auth, and static file serving in production.
- **Frontend** (`src/client/`) — React 19 + Vite SPA, Tailwind v4 + shadcn/ui (radix-nova preset, neutral base). Talks to the backend REST API and WebSocket.
- **Database** — single SQLite file via Drizzle ORM.

### Stack

| Concern | Choice |
|---|---|
| Runtime | Node.js |
| Backend framework | Fastify |
| ORM | Drizzle + better-sqlite3 |
| Frontend | React 19 + Vite |
| Styling | Tailwind v4 + shadcn/ui |
| State | Zustand |
| Package manager | pnpm |

### Dev workflow

- `pnpm dev` — runs Fastify (`tsx watch`) + Vite dev server concurrently
- `pnpm build` — builds SPA to `dist/`; Fastify serves it as static files in production
- `pnpm db:migrate` — runs Drizzle migrations

---

## Data Model

### `users`

| Column | Type | Notes |
|---|---|---|
| `id` | integer PK | |
| `email` | text unique | |
| `password_hash` | text | bcrypt |
| `created_at` | integer | Unix ms |

### `routes`

| Column | Type | Notes |
|---|---|---|
| `id` | integer PK | |
| `slug` | text unique | becomes `/hooks/:slug`; locked after creation |
| `description` | text | |
| `forward_url` | text nullable | null = no forwarding |
| `created_at` | integer | Unix ms |

### `webhooks`

| Column | Type | Notes |
|---|---|---|
| `id` | integer PK | |
| `route_id` | integer FK → routes | cascade delete |
| `received_at` | integer | Unix ms |
| `method` | text | HTTP method |
| `headers` | text | JSON-serialized key/value |
| `query` | text | JSON-serialized key/value |
| `body` | text | raw body |
| `body_parsed` | text nullable | JSON-parsed body (set when Content-Type is JSON or form) |
| `forward_status` | integer nullable | HTTP status from forward call |
| `forward_error` | text nullable | error message if forward failed |

Webhooks are written immediately on receipt. The forward result is written back asynchronously once the call completes or fails.

---

## Auth

- Session-cookie auth (`httpOnly`, `sameSite: strict`).
- `POST /hooks/:slug` is explicitly **excluded** from auth — it must be reachable by external services.
- All `/api/*` routes and the WebSocket require a valid session.
- **First-run setup:** if no users exist, the app redirects to `/setup` to create the initial admin account. After that, `/setup` is locked.
- No in-app registration or password reset in v1. Additional accounts created via `node scripts/create-user.js`.

---

## API Surface

### Public (no auth)

| Method | Path | Description |
|---|---|---|
| `POST` | `/hooks/:slug` | Receive a webhook; store immediately, forward if configured, return `200 OK` |

### Auth endpoints

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/auth/login` | Authenticate, set session cookie |
| `POST` | `/api/auth/logout` | Clear session cookie |
| `GET` | `/api/auth/me` | Current user info |

### Routes

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/routes` | List all routes |
| `POST` | `/api/routes` | Create a route |
| `PATCH` | `/api/routes/:id` | Update description or forward_url |
| `DELETE` | `/api/routes/:id` | Delete route and all its webhooks |

### Webhooks

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/routes/:id/webhooks` | Paginated history (`?limit=50&before=<id>`, newest first) |

### WebSocket

| Path | Description |
|---|---|
| `GET /ws` | Authenticated. Server pushes `{ type: "webhook", routeId, webhook }` on each inbound hook |

---

## UI Screens

### Login

Centered card with email + password form. Submits to `POST /api/auth/login`. Redirects to dashboard on success.

### First-run Setup (`/setup`)

Same card style as login. Creates the initial admin user. Locked (redirects to login) once a user exists.

### Dashboard

Two-panel layout:

**Left sidebar:**
- App logo / name
- List of routes (slug + live incoming count badge, updates via WebSocket)
- "+ New route" button
- Settings link at bottom

**Main area (right):**
- Full-width table of webhooks for the selected route
- Columns: method, event summary (first line of body or Content-Type), time ago, forward status (green 2xx / red error / grey = no forwarding configured)
- Clicking a row expands a detail drawer below the table
- New hooks pushed via WebSocket appear at the top without a page refresh

### Detail Drawer (expanded row)

Tabbed panel:
- **Headers** — key/value table of all request headers
- **Body** — pretty-printed JSON if parseable, otherwise raw text; copy button
- **Query** — key/value table of query string params; empty state if none
- **Forwarding** — target URL, HTTP status, timestamp, error message if failed; "Not configured" if `forward_url` is null

### Route Editor (modal)

Fields: slug (locked after first save), description, forward URL (optional). Save and Delete buttons. Delete requires confirmation.

### Settings

Change-password form. No other settings in v1.

---

## Forwarding Behavior

- Each route has at most one `forward_url`.
- When a webhook arrives and `forward_url` is set, Fastify makes a `POST` to that URL with the original body and headers (pass-through). The original `Host` header is replaced with the target host.
- The forward call is fire-and-forget from the caller's perspective: the inbound `POST /hooks/:slug` always returns `200 OK` immediately. The forward result (status or error) is written back to the `webhooks` row asynchronously.
- No retries in v1.

---

## Out of Scope (v1)

- Multiple users / team access
- Per-route auth tokens on inbound hooks
- Webhook replay (re-send a stored hook)
- Forwarding retries
- Response inspection (what the forward target returned)
- Export / import of stored webhooks
