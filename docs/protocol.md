# Atelier 2.0.0 — WebSocket Protocol (Draft)

## Purpose

This document defines the WebSocket message schema for the Atelier 2.0.0 backend. It exists to allow the desktop client and the k8s-hosted backend to be developed in parallel against a shared contract. The 1.x line runs PTY sessions locally via Tauri commands and events; this schema is the wire equivalent that the thin client will use instead. This is a draft — shapes will evolve, and open questions are tracked at the bottom.

---

## Transport

- **Protocol:** WebSocket (`ws://` or `wss://`)
- **URL:** `ws://<host>/ws`
- **Multiplexing:** one connection per client; all sessions and workspaces share it
- **Authentication:** placeholder — bearer token in the HTTP upgrade request (`Authorization: Bearer <token>`); exact mechanism TBD

---

## Message Envelope

Every message in both directions is a JSON object with this shape:

```typescript
type Message<T extends string, P> = {
  type: T;
  payload: P;
};
```

`type` is a namespaced string (`"session.start"`, `"workspace.list"`, etc.). `payload` is message-specific.

---

## Client → Server Messages

### `session.start`

Mirrors `pty_start`. In 2.0.0, `agentKind` replaces the literal `command`/`args` pair — the server resolves the actual process.

```typescript
type SessionStartMessage = Message<"session.start", {
  sessionId: string;
  workspaceId: string;
  agentKind: string;         // e.g. "claude-code"; replaces command + args
  cwd: string;
  env?: Record<string, string>;
  rows: number;
  cols: number;
}>;
```

### `session.input`

Mirrors `pty_write`.

```typescript
type SessionInputMessage = Message<"session.input", {
  sessionId: string;
  data: string;
}>;
```

### `session.resize`

Mirrors `pty_resize`.

```typescript
type SessionResizeMessage = Message<"session.resize", {
  sessionId: string;
  rows: number;
  cols: number;
}>;
```

### `session.stop`

Mirrors `pty_kill`.

```typescript
type SessionStopMessage = Message<"session.stop", {
  sessionId: string;
}>;
```

### `workspace.list`

Request all workspaces visible to the authenticated user.

```typescript
type WorkspaceListRequestMessage = Message<"workspace.list", Record<string, never>>;
```

### `workspace.create`

Create a new workspace.

```typescript
type WorkspaceCreateMessage = Message<"workspace.create", {
  name: string;
  folder: string;
  agentId: string;
  remoteHost?: string;
  env?: Record<string, string>;
}>;
```

### `workspace.delete`

Delete a workspace by id.

```typescript
type WorkspaceDeleteMessage = Message<"workspace.delete", {
  workspaceId: string;
}>;
```

---

## Server → Client Messages

### `session.output`

Mirrors the `pty-data` Tauri event.

```typescript
type SessionOutputMessage = Message<"session.output", {
  sessionId: string;
  data: string;
}>;
```

### `session.exit`

Mirrors the `pty-exit` Tauri event.

```typescript
type SessionExitMessage = Message<"session.exit", {
  sessionId: string;
  exitCode: number | null;
}>;
```

### `workspace.list`

Response to a `workspace.list` request.

```typescript
type Workspace = {
  id: string;
  name: string;
  folder: string;
  agentId: string;
  remoteHost?: string;
  env?: Record<string, string>;
  createdAt: number;
};

type WorkspaceListResponseMessage = Message<"workspace.list", {
  workspaces: Workspace[];
}>;
```

### `workspace.created`

Confirmation (and broadcast to other connected clients) after a workspace is created.

```typescript
type WorkspaceCreatedMessage = Message<"workspace.created", {
  workspace: Workspace;
}>;
```

### `workspace.deleted`

Confirmation (and broadcast) after a workspace is deleted.

```typescript
type WorkspaceDeletedMessage = Message<"workspace.deleted", {
  workspaceId: string;
}>;
```

---

## Open Questions

- **Authentication:** OAuth2, API key, or mTLS? How are tokens scoped (per user, per workspace, per cluster)?
- **Filesystem access:** agents need a working directory on the backend node; how is `cwd` mounted or mapped in the k8s pod?
- **Session recovery:** if the client disconnects and reconnects, can it reattach to a running session and replay missed output? What is the buffer limit?
- **Multi-client broadcast:** should `session.output` be broadcast to all clients watching the same session (e.g. shared view), or scoped to the session owner only?
- **Storage backend:** where are workspaces persisted on the server side — a database, a config store, or a k8s CRD?
- **Layout state:** `WorkspaceLayout` (split direction, active session) is currently client-local; should it be synced to the server so it roams across machines?
- **Error envelope:** do we need a generic `error` message type for rejected commands, or is HTTP-level rejection on upgrade sufficient?
- **Workspace-scoped vs global sessions:** a session is currently tied 1-to-1 with a workspace; does 2.0.0 change that (e.g. multiple concurrent sessions per workspace)?
