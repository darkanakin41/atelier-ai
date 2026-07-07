# Live Session Mirroring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A second desktop client can watch another live session's terminal output in real time, view-only, discovered from a "Watch session…" popover in the workspace toolbar.

**Architecture:** Postgres LISTEN/NOTIFY fans out PTY chunk/close events from the ingest path to a per-process in-memory watcher registry (`ws/broadcast.ts`), which a new `GET /sessions/:id/watch` WebSocket route subscribes sockets into after replaying the transcript backlog. On the frontend, a new `"watch"` pane kind reuses the existing pane-tree/split/persist machinery but swaps `usePtySession` for a new read-only `usePtyWatch` hook and is excluded from workspace-restore persistence.

**Tech Stack:** Fastify 5 + `@fastify/websocket`, Drizzle ORM (`node-postgres` driver), `pg-listen` (new dependency), Zod 4, React 19 + xterm.js, Zustand.

## Global Constraints

- No comments except where the *why* is non-obvious (workaround, subtle invariant). Match existing style in each file.
- Every new module gets unit tests; extend existing test files in place rather than duplicating coverage.
- Don't touch code outside what each task requires — no drive-by refactors.
- D.R.Y.: shared logic (transcript formatting, session-existence checks) is extracted once and reused, per this repo's CLAUDE.md.
- WS message wire format is defined once in `@atelier/shared` and consumed by both backend and frontend — never redefine the shape independently on either side.

---

### Task 1: Shared PTY-watch message schemas

**Files:**
- Modify: `packages/shared/src/types/pty.ts`
- Test: `packages/shared/src/types/pty.test.ts`

**Interfaces:**
- Produces: `PtyWatchBacklogMessageSchema`, `PtyWatchChunkMessageSchema`, `PtyWatchClosedMessageSchema`, `PtyWatchMessageSchema` (discriminated union on `type`), and type `PtyWatchMessage`. Consumed by backend (`ws/pty-watch.ts`, `ws/broadcast.ts`) and frontend (`usePtyWatch.ts`).

- [ ] **Step 1: Write the failing test**

Append to `packages/shared/src/types/pty.test.ts`:

```ts
import {
  PtyWatchMessageSchema,
} from "./pty";

describe("PtyWatchMessageSchema", () => {
  it("accepts a backlog message", () => {
    expect(() =>
      PtyWatchMessageSchema.parse({
        type: "backlog",
        events: [{ ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }],
      }),
    ).not.toThrow();
  });

  it("accepts a chunk message", () => {
    expect(() =>
      PtyWatchMessageSchema.parse({ type: "chunk", ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }),
    ).not.toThrow();
  });

  it("accepts a closed message", () => {
    expect(() => PtyWatchMessageSchema.parse({ type: "closed" })).not.toThrow();
  });

  it("rejects an unknown type", () => {
    expect(() => PtyWatchMessageSchema.parse({ type: "bogus" })).toThrow();
  });

  it("rejects a chunk message missing data", () => {
    expect(() => PtyWatchMessageSchema.parse({ type: "chunk", ts: "2024-01-01T00:00:00.000Z" })).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/shared test -- pty.test.ts`
Expected: FAIL — `PtyWatchMessageSchema` is not exported.

- [ ] **Step 3: Write minimal implementation**

Append to `packages/shared/src/types/pty.ts`:

```ts
export const PtyWatchBacklogMessageSchema = z.object({
  type: z.literal("backlog"),
  events: z.array(z.object({ ts: z.string(), data: z.string() })),
});

export const PtyWatchChunkMessageSchema = z.object({
  type: z.literal("chunk"),
  ts: z.string(),
  data: z.string(),
});

export const PtyWatchClosedMessageSchema = z.object({
  type: z.literal("closed"),
});

export const PtyWatchMessageSchema = z.discriminatedUnion("type", [
  PtyWatchBacklogMessageSchema,
  PtyWatchChunkMessageSchema,
  PtyWatchClosedMessageSchema,
]);

export type PtyWatchMessage = z.infer<typeof PtyWatchMessageSchema>;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/shared test -- pty.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/types/pty.ts packages/shared/src/types/pty.test.ts
git commit -m "feat(shared): add PTY watch-channel message schemas"
```

---

### Task 2: Backend Postgres LISTEN subscriber

**Files:**
- Create: `apps/backend/src/db/listener.ts`
- Test: `apps/backend/src/db/listener.test.ts`
- Modify: `apps/backend/package.json` (add `pg-listen` dependency)

**Interfaces:**
- Produces: `CHANNEL: string` (`"pty_session_events"`), `subscriber` (a `pg-listen` `Subscriber` instance), `startListener(): Promise<void>`, `stopListener(): Promise<void>`. Consumed by `ws/broadcast.ts` (imports `subscriber`, `CHANNEL`), `ws/pty-ingest.ts` and `routes/sessions.ts` (import `CHANNEL`), `index.ts` (calls `startListener`).
- Constraint: importing this module must NOT open a real DB connection (no `.connect()` call at module scope) — `buildApp()`/route tests must stay usable without a live Postgres.

- [ ] **Step 1: Add the dependency**

```bash
cd apps/backend && pnpm add pg-listen
```

- [ ] **Step 2: Write the failing test**

Create `apps/backend/src/db/listener.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";

const mockSubscriber = vi.hoisted(() => ({
  connect: vi.fn().mockResolvedValue(undefined),
  listenTo: vi.fn().mockResolvedValue(undefined),
  close: vi.fn().mockResolvedValue(undefined),
  events: { on: vi.fn() },
  notifications: { on: vi.fn() },
}));

vi.mock("pg-listen", () => ({ default: vi.fn(() => mockSubscriber) }));

describe("db/listener", () => {
  it("does not connect at import time", async () => {
    await import("./listener.js");
    expect(mockSubscriber.connect).not.toHaveBeenCalled();
  });

  it("startListener connects and listens to the channel", async () => {
    const { startListener, CHANNEL } = await import("./listener.js");
    await startListener();
    expect(mockSubscriber.connect).toHaveBeenCalled();
    expect(mockSubscriber.listenTo).toHaveBeenCalledWith(CHANNEL);
  });

  it("stopListener closes the subscriber", async () => {
    const { stopListener } = await import("./listener.js");
    await stopListener();
    expect(mockSubscriber.close).toHaveBeenCalled();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test -- listener.test.ts`
Expected: FAIL — `./listener.js` does not exist.

- [ ] **Step 4: Write minimal implementation**

Create `apps/backend/src/db/listener.ts`:

```ts
import createSubscriber from "pg-listen";

export const CHANNEL = "pty_session_events";

export const subscriber = createSubscriber({ connectionString: process.env.DATABASE_URL });

subscriber.events.on("error", (err) => {
  console.error("pty listener error", err);
});

export async function startListener(): Promise<void> {
  await subscriber.connect();
  await subscriber.listenTo(CHANNEL);
}

export async function stopListener(): Promise<void> {
  await subscriber.close();
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test -- listener.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add apps/backend/package.json apps/backend/pnpm-lock.yaml apps/backend/src/db/listener.ts apps/backend/src/db/listener.test.ts
git commit -m "feat(backend): add dedicated Postgres LISTEN subscriber"
```

---

### Task 3: Extract shared transcript/session-existence queries

**Files:**
- Create: `apps/backend/src/db/ptyEvents.ts`
- Test: `apps/backend/src/db/ptyEvents.test.ts`
- Modify: `apps/backend/src/routes/sessions.ts` (transcript handler delegates to the new module)

**Interfaces:**
- Produces: `sessionExists(sessionId: string): Promise<boolean>`, `getTranscript(sessionId: string): Promise<{ts: Date, data: string}[]>`, `getEventById(id: number): Promise<{ts: Date, data: string} | undefined>`. Consumed by `routes/sessions.ts` (transcript route), `ws/pty-watch.ts` (Task 5), `ws/broadcast.ts` (Task 4, via `getEventById`).
- `ts` stays a `Date` (not pre-stringified) — callers that JSON-serialize it (Fastify's reply serializer, or a manual `JSON.stringify`) get the ISO string automatically via `Date.prototype.toJSON`. Do not call `.toISOString()` here — the existing transcript route's tests mock `ts` as a plain string, and calling `.toISOString()` on a string throws.

- [ ] **Step 1: Write the failing test**

Create `apps/backend/src/db/ptyEvents.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockDb = vi.hoisted(() => ({ select: vi.fn() }));
vi.mock("./client.js", () => ({ db: mockDb }));

const SESS_ID = "00000000-0000-4000-8000-000000000011";

describe("db/ptyEvents", () => {
  beforeEach(() => vi.clearAllMocks());

  describe("sessionExists", () => {
    it("returns true when a session row is found", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([{ id: SESS_ID }]);
      mockDb.select.mockReturnValue(chain);

      const { sessionExists } = await import("./ptyEvents.js");
      expect(await sessionExists(SESS_ID)).toBe(true);
    });

    it("returns false when no session row is found", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(chain);

      const { sessionExists } = await import("./ptyEvents.js");
      expect(await sessionExists(SESS_ID)).toBe(false);
    });
  });

  describe("getTranscript", () => {
    it("base64-encodes each event's data and preserves ts", async () => {
      const rawData = Buffer.from("hello pty");
      const chain = { from: vi.fn(), where: vi.fn(), orderBy: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.orderBy.mockResolvedValue([{ id: 1, sessionId: SESS_ID, ts: "2024-01-01T00:00:01.000Z", data: rawData }]);
      mockDb.select.mockReturnValue(chain);

      const { getTranscript } = await import("./ptyEvents.js");
      const events = await getTranscript(SESS_ID);
      expect(events).toEqual([{ ts: "2024-01-01T00:00:01.000Z", data: rawData.toString("base64") }]);
    });
  });

  describe("getEventById", () => {
    it("returns undefined when no event matches", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(chain);

      const { getEventById } = await import("./ptyEvents.js");
      expect(await getEventById(999)).toBeUndefined();
    });

    it("base64-encodes the matched event's data", async () => {
      const rawData = Buffer.from("chunk");
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([{ id: 5, sessionId: SESS_ID, ts: "2024-01-01T00:00:02.000Z", data: rawData }]);
      mockDb.select.mockReturnValue(chain);

      const { getEventById } = await import("./ptyEvents.js");
      expect(await getEventById(5)).toEqual({ ts: "2024-01-01T00:00:02.000Z", data: rawData.toString("base64") });
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test -- ptyEvents.test.ts`
Expected: FAIL — `./ptyEvents.js` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `apps/backend/src/db/ptyEvents.ts`:

```ts
import { asc, eq } from "drizzle-orm";
import { db } from "./client.js";
import { sessions, ptyEvents } from "./schema.js";

export async function sessionExists(sessionId: string): Promise<boolean> {
  const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId));
  return !!session;
}

export async function getTranscript(sessionId: string) {
  const events = await db
    .select()
    .from(ptyEvents)
    .where(eq(ptyEvents.sessionId, sessionId))
    .orderBy(asc(ptyEvents.ts));
  return events.map((e) => ({
    ts: e.ts,
    data: Buffer.from(e.data as unknown as Buffer).toString("base64"),
  }));
}

export async function getEventById(id: number) {
  const [event] = await db.select().from(ptyEvents).where(eq(ptyEvents.id, id));
  if (!event) return undefined;
  return { ts: event.ts, data: Buffer.from(event.data as unknown as Buffer).toString("base64") };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test -- ptyEvents.test.ts`
Expected: PASS

- [ ] **Step 5: Delegate the transcript route to the new module**

In `apps/backend/src/routes/sessions.ts`, replace the imports and the transcript handler:

```ts
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { sessions } from "../db/schema.js";
import { CreateSessionSchema, CloseSessionSchema } from "@atelier/shared";
import { sessionExists, getTranscript } from "../db/ptyEvents.js";
```

(drops the now-unused `asc` and `ptyEvents` imports)

```ts
  app.get<{ Params: { id: string } }>("/sessions/:id/transcript", async (req, reply) => {
    if (!(await sessionExists(req.params.id))) return reply.status(404).send({ error: "not found" });
    return getTranscript(req.params.id);
  });
```

- [ ] **Step 6: Run the existing route tests to confirm no regression**

Run: `pnpm --filter @atelier/backend test -- sessions.test.ts`
Expected: PASS (all existing transcript tests, unchanged, still pass against the refactored handler)

- [ ] **Step 7: Commit**

```bash
git add apps/backend/src/db/ptyEvents.ts apps/backend/src/db/ptyEvents.test.ts apps/backend/src/routes/sessions.ts
git commit -m "refactor(backend): extract transcript/session-existence queries"
```

---

### Task 4: Watcher broadcast registry

**Files:**
- Create: `apps/backend/src/ws/broadcast.ts`
- Test: `apps/backend/src/ws/broadcast.test.ts`

**Interfaces:**
- Consumes: `subscriber`, `CHANNEL` from `../db/listener.js` (Task 2); `getEventById` from `../db/ptyEvents.js` (Task 3).
- Produces: `registerWatcher(sessionId: string, socket: WebSocket): void`, `handleNotification(payload: unknown): Promise<void>`. `ws/pty-watch.ts` (Task 5) calls `registerWatcher`. `handleNotification` is wired to `subscriber.notifications.on(CHANNEL, handleNotification)` at module scope, and is also exported directly so tests can drive it without touching the real subscriber.

- [ ] **Step 1: Write the failing test**

Create `apps/backend/src/ws/broadcast.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockSubscriber = vi.hoisted(() => ({ notifications: { on: vi.fn() } }));
vi.mock("pg-listen", () => ({ default: vi.fn(() => mockSubscriber) }));

const mockGetEventById = vi.hoisted(() => vi.fn());
vi.mock("../db/ptyEvents.js", () => ({ getEventById: mockGetEventById }));

function fakeSocket() {
  const handlers: Record<string, () => void> = {};
  return {
    send: vi.fn(),
    close: vi.fn(),
    on: vi.fn((event: string, cb: () => void) => { handlers[event] = cb; }),
    triggerClose: () => handlers.close?.(),
  };
}

describe("ws/broadcast", () => {
  beforeEach(() => vi.clearAllMocks());

  it("registers a watcher on subscriber.notifications", async () => {
    await import("./broadcast.js");
    expect(mockSubscriber.notifications.on).toHaveBeenCalledWith("pty_session_events", expect.any(Function));
  });

  it("sends a chunk frame to registered watchers of that session", async () => {
    mockGetEventById.mockResolvedValue({ ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" });
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-1", socket as never);

    await handleNotification({ sessionId: "sess-1", kind: "chunk", eventId: 42 });

    expect(mockGetEventById).toHaveBeenCalledWith(42);
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "chunk", ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }),
    );
  });

  it("does not send to watchers of a different session", async () => {
    mockGetEventById.mockResolvedValue({ ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" });
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-other", socket as never);

    await handleNotification({ sessionId: "sess-1", kind: "chunk", eventId: 42 });

    expect(socket.send).not.toHaveBeenCalled();
  });

  it("closes and clears watchers on a closed notification", async () => {
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-2", socket as never);

    await handleNotification({ sessionId: "sess-2", kind: "closed" });

    expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ type: "closed" }));
    expect(socket.close).toHaveBeenCalledWith(1000, "session closed");
  });

  it("removes a watcher when its socket closes", async () => {
    mockGetEventById.mockResolvedValue({ ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" });
    const { registerWatcher, handleNotification } = await import("./broadcast.js");
    const socket = fakeSocket();
    registerWatcher("sess-3", socket as never);
    socket.triggerClose();

    await handleNotification({ sessionId: "sess-3", kind: "chunk", eventId: 1 });

    expect(socket.send).not.toHaveBeenCalled();
  });

  it("ignores a malformed payload", async () => {
    const { handleNotification } = await import("./broadcast.js");
    await expect(handleNotification({ bogus: true })).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test -- broadcast.test.ts`
Expected: FAIL — `./broadcast.js` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `apps/backend/src/ws/broadcast.ts`:

```ts
import type { WebSocket } from "ws";
import { z } from "zod";
import { subscriber, CHANNEL } from "../db/listener.js";
import { getEventById } from "../db/ptyEvents.js";

const NotifyPayloadSchema = z.union([
  z.object({ sessionId: z.string(), kind: z.literal("chunk"), eventId: z.number() }),
  z.object({ sessionId: z.string(), kind: z.literal("closed") }),
]);

const watchers = new Map<string, Set<WebSocket>>();

export function registerWatcher(sessionId: string, socket: WebSocket): void {
  const set = watchers.get(sessionId) ?? new Set<WebSocket>();
  set.add(socket);
  watchers.set(sessionId, set);
  socket.on("close", () => {
    const current = watchers.get(sessionId);
    if (!current) return;
    current.delete(socket);
    if (current.size === 0) watchers.delete(sessionId);
  });
}

function sendToWatchers(sessionId: string, message: unknown): void {
  const set = watchers.get(sessionId);
  if (!set) return;
  const payload = JSON.stringify(message);
  for (const socket of set) socket.send(payload);
}

export async function handleNotification(payload: unknown): Promise<void> {
  const parsed = NotifyPayloadSchema.safeParse(payload);
  if (!parsed.success) return;
  const event = parsed.data;

  if (event.kind === "chunk") {
    const row = await getEventById(event.eventId);
    if (!row) return;
    sendToWatchers(event.sessionId, { type: "chunk", ts: row.ts, data: row.data });
    return;
  }

  sendToWatchers(event.sessionId, { type: "closed" });
  const set = watchers.get(event.sessionId);
  if (set) {
    for (const socket of set) socket.close(1000, "session closed");
    watchers.delete(event.sessionId);
  }
}

subscriber.notifications.on(CHANNEL, handleNotification);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test -- broadcast.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/backend/src/ws/broadcast.ts apps/backend/src/ws/broadcast.test.ts
git commit -m "feat(backend): add watcher broadcast registry for live PTY mirroring"
```

---

### Task 5: `/sessions/:id/watch` WebSocket route

**Files:**
- Create: `apps/backend/src/ws/pty-watch.ts`
- Test: `apps/backend/src/ws/pty-watch.test.ts`
- Modify: `apps/backend/src/app.ts` (register the route)

**Interfaces:**
- Consumes: `sessionExists`, `getTranscript` from `../db/ptyEvents.js` (Task 3); `registerWatcher` from `./broadcast.js` (Task 4).
- Produces: `ptyWatchRoutes(app: FastifyInstance): Promise<void>`, registered in `app.ts` alongside `ptyIngestRoutes`.

- [ ] **Step 1: Write the failing test**

Create `apps/backend/src/ws/pty-watch.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import { WebSocket } from "ws";
import type { AddressInfo } from "net";
import { ptyWatchRoutes } from "./pty-watch.js";

const mockSessionExists = vi.hoisted(() => vi.fn());
const mockGetTranscript = vi.hoisted(() => vi.fn());
const mockRegisterWatcher = vi.hoisted(() => vi.fn());

vi.mock("../db/ptyEvents.js", () => ({
  sessionExists: mockSessionExists,
  getTranscript: mockGetTranscript,
}));
vi.mock("./broadcast.js", () => ({ registerWatcher: mockRegisterWatcher }));

const SESS_ID = "00000000-0000-4000-8000-000000000011";

function buildApp() {
  const app = Fastify({ logger: false });
  app.register(websocket);
  app.register(ptyWatchRoutes);
  return app;
}

function openWs(port: number, path: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function waitClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
  });
}

function waitMessage(ws: WebSocket): Promise<string> {
  return new Promise((resolve) => {
    ws.once("message", (data) => resolve(data.toString()));
  });
}

describe("ptyWatchRoutes", () => {
  let app: ReturnType<typeof buildApp>;
  let port: number;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = buildApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    port = (app.server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    await app.close();
  });

  it("closes with 1008 when the session does not exist", async () => {
    mockSessionExists.mockResolvedValue(false);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/watch`);
    const { code, reason } = await waitClose(ws);

    expect(code).toBe(1008);
    expect(reason).toBe("session not found");
    expect(mockRegisterWatcher).not.toHaveBeenCalled();
  });

  it("sends a backlog message then registers the watcher", async () => {
    mockSessionExists.mockResolvedValue(true);
    mockGetTranscript.mockResolvedValue([{ ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }]);

    const ws = await openWs(port, `/sessions/${SESS_ID}/watch`);
    const message = await waitMessage(ws);

    expect(JSON.parse(message)).toEqual({
      type: "backlog",
      events: [{ ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }],
    });
    expect(mockRegisterWatcher).toHaveBeenCalledWith(SESS_ID, expect.anything());

    ws.close();
    await waitClose(ws);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test -- pty-watch.test.ts`
Expected: FAIL — `./pty-watch.js` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `apps/backend/src/ws/pty-watch.ts`:

```ts
import type { FastifyInstance } from "fastify";
import { sessionExists, getTranscript } from "../db/ptyEvents.js";
import { registerWatcher } from "./broadcast.js";

export async function ptyWatchRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>(
    "/sessions/:id/watch",
    { websocket: true },
    async (socket, req) => {
      const sessionId = req.params.id;

      if (!(await sessionExists(sessionId))) {
        socket.close(1008, "session not found");
        return;
      }

      const events = await getTranscript(sessionId);
      socket.send(JSON.stringify({ type: "backlog", events }));
      registerWatcher(sessionId, socket);
    },
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test -- pty-watch.test.ts`
Expected: PASS

- [ ] **Step 5: Register the route**

In `apps/backend/src/app.ts`, add the import and registration alongside the existing ingest route:

```ts
import { ptyIngestRoutes } from "./ws/pty-ingest.js";
import { ptyWatchRoutes } from "./ws/pty-watch.js";
```

```ts
  await app.register(ptyIngestRoutes);
  await app.register(ptyWatchRoutes);
```

- [ ] **Step 6: Run the full backend test suite**

Run: `pnpm --filter @atelier/backend test`
Expected: PASS (including `app.test.ts`, confirming registering the route doesn't open any DB connection at build time)

- [ ] **Step 7: Commit**

```bash
git add apps/backend/src/ws/pty-watch.ts apps/backend/src/ws/pty-watch.test.ts apps/backend/src/app.ts
git commit -m "feat(backend): add GET /sessions/:id/watch route"
```

---

### Task 6: Transactional NOTIFY on chunk ingest

**Files:**
- Modify: `apps/backend/src/ws/pty-ingest.ts`
- Modify: `apps/backend/src/ws/pty-ingest.test.ts`

**Interfaces:**
- Consumes: `CHANNEL` from `../db/listener.js` (Task 2).
- Behavior change: every successful chunk insert now runs inside `db.transaction(...)`, and issues `select pg_notify(CHANNEL, payload)` in the same transaction so a notification is only ever sent for a row that committed.

- [ ] **Step 1: Update the test file's mock and assertions**

Replace `apps/backend/src/ws/pty-ingest.test.ts` in full:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import { WebSocket } from "ws";
import type { AddressInfo } from "net";
import { ptyIngestRoutes } from "./pty-ingest.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("../db/client.js", () => ({ db: mockDb }));

const SESS_ID = "00000000-0000-4000-8000-000000000011";
const WS_ID = "00000000-0000-4000-8000-000000000001";

const sampleSession = {
  id: SESS_ID,
  workspaceId: WS_ID,
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: null,
  exitCode: null,
};

function buildApp() {
  const app = Fastify({ logger: false });
  app.register(websocket);
  app.register(ptyIngestRoutes);
  return app;
}

function openWs(port: number, path: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function waitClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
  });
}

// mockTx.insert(...).values(...).returning(...) resolves with a row whose
// id increments per call, so multi-chunk tests can assert distinct NOTIFY payloads.
function makeMockTx() {
  let nextId = 1;
  const execute = vi.fn().mockResolvedValue(undefined);
  const returning = vi.fn().mockImplementation(() => Promise.resolve([{ id: nextId++ }]));
  const values = vi.fn().mockReturnValue({ returning });
  const insert = vi.fn().mockReturnValue({ values });
  return { insert, execute, values, returning };
}

describe("ptyIngestRoutes", () => {
  let app: ReturnType<typeof buildApp>;
  let port: number;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = buildApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    port = (app.server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    await app.close();
  });

  describe("GET /sessions/:id/stream (WebSocket)", () => {
    it("closes with code 1008 when the session does not exist", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(sessionChain);

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/stream`);
      const { code, reason } = await waitClose(ws);

      expect(code).toBe(1008);
      expect(reason).toBe("session not found");
    });

    it("does not open a transaction when the session does not exist", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(sessionChain);

      const ws = new WebSocket(`ws://127.0.0.1:${port}/sessions/${SESS_ID}/stream`);
      await waitClose(ws);

      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it("stays open when the session exists", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      expect(ws.readyState).toBe(WebSocket.OPEN);
      ws.close();
      await waitClose(ws);
    });

    it("inserts a pty_event row and notifies within one transaction", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const tx = makeMockTx();
      let txDoneResolve!: () => void;
      const txDone = new Promise<void>((r) => { txDoneResolve = r; });
      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
        await cb(tx);
        txDoneResolve();
      });

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      const chunkTs = 1704067201000;
      const rawBytes = Buffer.from("hello pty");
      ws.send(JSON.stringify({ ts: chunkTs, data: rawBytes.toString("base64") }));

      await txDone;

      expect(tx.insert).toHaveBeenCalled();
      expect(tx.values).toHaveBeenCalledWith({
        sessionId: SESS_ID,
        ts: new Date(chunkTs),
        data: rawBytes,
      });
      expect(tx.execute).toHaveBeenCalledTimes(1);
      const [sqlArg] = tx.execute.mock.calls[0];
      expect(String(sqlArg)).toContain("pg_notify");

      ws.close();
      await waitClose(ws);
    });

    it("converts the base64 data field to a Buffer before inserting", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const tx = makeMockTx();
      let txDoneResolve!: () => void;
      const txDone = new Promise<void>((r) => { txDoneResolve = r; });
      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
        await cb(tx);
        txDoneResolve();
      });

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      const originalText = "\x1b[32mhello\x1b[0m";
      ws.send(JSON.stringify({ ts: 1000000000000, data: Buffer.from(originalText).toString("base64") }));

      await txDone;

      const { data } = tx.values.mock.calls[0][0] as { data: Buffer };
      expect(Buffer.isBuffer(data)).toBe(true);
      expect(data.toString()).toBe(originalText);

      ws.close();
      await waitClose(ws);
    });

    it("closes with 1008 and does not open a transaction when a malformed frame is received", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      ws.send("not valid json");
      const { code, reason } = await waitClose(ws);

      expect(code).toBe(1008);
      expect(reason).toBe("invalid frame");
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it("runs one transaction per chunk for multiple messages", async () => {
      const sessionChain = { from: vi.fn(), where: vi.fn() };
      sessionChain.from.mockReturnValue(sessionChain);
      sessionChain.where.mockResolvedValue([sampleSession]);
      mockDb.select.mockReturnValue(sessionChain);

      const tx = makeMockTx();
      let callCount = 0;
      let secondDoneResolve!: () => void;
      const secondDone = new Promise<void>((r) => { secondDoneResolve = r; });
      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
        await cb(tx);
        callCount++;
        if (callCount === 2) secondDoneResolve();
      });

      const ws = await openWs(port, `/sessions/${SESS_ID}/stream`);
      ws.send(JSON.stringify({ ts: 1000000000001, data: Buffer.from("chunk 1").toString("base64") }));
      ws.send(JSON.stringify({ ts: 1000000000002, data: Buffer.from("chunk 2").toString("base64") }));

      await secondDone;

      expect(mockDb.transaction).toHaveBeenCalledTimes(2);
      expect(tx.values.mock.calls[0][0]).toMatchObject({ sessionId: SESS_ID, ts: new Date(1000000000001) });
      expect(tx.values.mock.calls[1][0]).toMatchObject({ sessionId: SESS_ID, ts: new Date(1000000000002) });

      ws.close();
      await waitClose(ws);
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test -- pty-ingest.test.ts`
Expected: FAIL — implementation still does a plain `db.insert`, never calls `db.transaction`.

- [ ] **Step 3: Write minimal implementation**

Replace `apps/backend/src/ws/pty-ingest.ts` in full:

```ts
import type { FastifyInstance } from "fastify";
import { eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { sessions, ptyEvents } from "../db/schema.js";
import { PtyChunkSchema } from "@atelier/shared";
import { CHANNEL } from "../db/listener.js";

const HEARTBEAT_INTERVAL_MS = 30_000;

export async function ptyIngestRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>(
    "/sessions/:id/stream",
    { websocket: true },
    async (socket, req) => {
      const sessionId = req.params.id;

      const [session] = await db
        .select()
        .from(sessions)
        .where(eq(sessions.id, sessionId));

      if (!session) {
        socket.close(1008, "session not found");
        return;
      }

      socket.on("message", async (raw: Buffer) => {
        try {
          const chunk = PtyChunkSchema.parse(JSON.parse(raw.toString()));
          await db.transaction(async (tx) => {
            const [inserted] = await tx
              .insert(ptyEvents)
              .values({
                sessionId,
                ts: new Date(chunk.ts),
                data: Buffer.from(chunk.data, "base64"),
              })
              .returning({ id: ptyEvents.id });
            await tx.execute(
              sql`select pg_notify(${CHANNEL}, ${JSON.stringify({ sessionId, kind: "chunk", eventId: inserted.id })})`,
            );
          });
        } catch (err) {
          if (err instanceof Error && err.name === "ZodError") {
            socket.close(1008, "invalid frame");
          } else if (err instanceof SyntaxError) {
            socket.close(1008, "invalid frame");
          } else {
            app.log.error(err);
          }
        }
      });

      let alive = true;
      socket.on("pong", () => {
        alive = true;
      });
      const heartbeat = setInterval(() => {
        if (!alive) {
          socket.terminate();
          return;
        }
        alive = false;
        socket.ping();
      }, HEARTBEAT_INTERVAL_MS);
      socket.on("close", () => clearInterval(heartbeat));
    },
  );
}
```

Note: the original code used `err instanceof ZodError` from a direct `zod` import; this rewrite keeps identical closing behavior (`1008 invalid frame` for both a Zod validation failure and a `JSON.parse` failure) via `err.name === "ZodError"`, which avoids adding a redundant `zod` import purely for an `instanceof` check — but if the existing `zod` import is still present elsewhere in your working copy, prefer keeping `instanceof ZodError` as before. Use whichever the actual current file does; the important, tested change is that everything is inside `db.transaction`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test -- pty-ingest.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/backend/src/ws/pty-ingest.ts apps/backend/src/ws/pty-ingest.test.ts
git commit -m "feat(backend): notify watchers transactionally on chunk ingest"
```

---

### Task 7: Transactional NOTIFY on session close

**Files:**
- Modify: `apps/backend/src/routes/sessions.ts`
- Modify: `apps/backend/src/routes/sessions.test.ts` (PATCH /close describe block only)

**Interfaces:**
- Consumes: `CHANNEL` from `../db/listener.js` (Task 2).

- [ ] **Step 1: Update the PATCH /sessions/:id/close tests**

Replace the `describe("PATCH /sessions/:id/close", ...)` block in `apps/backend/src/routes/sessions.test.ts` with:

```ts
  describe("PATCH /sessions/:id/close", () => {
    function mockTxUpdate(rows: unknown[]) {
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue(rows);
      const execute = vi.fn().mockResolvedValue(undefined);
      const tx = { update: vi.fn().mockReturnValue(chain), execute };
      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(tx));
      return { chain, execute, tx };
    }

    it("closes the session and returns the updated record", async () => {
      const closed = { ...sampleSession, exitedAt: "2024-01-01T01:00:00.000Z", exitCode: 0 };
      mockTxUpdate([closed]);

      const res = await app.inject({
        method: "PATCH",
        url: `/sessions/${SESS_ID}/close`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ exitCode: 0 }),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ id: SESS_ID, exitCode: 0 });
    });

    it("accepts null exitCode", async () => {
      const closed = { ...sampleSession, exitedAt: "2024-01-01T01:00:00.000Z", exitCode: null };
      mockTxUpdate([closed]);

      const res = await app.inject({
        method: "PATCH",
        url: `/sessions/${SESS_ID}/close`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ exitCode: null }),
      });

      expect(res.statusCode).toBe(200);
    });

    it("sets exitedAt to a Date in the set() call", async () => {
      const { chain } = mockTxUpdate([{ ...sampleSession, exitedAt: "2024-01-01T01:00:00.000Z", exitCode: 1 }]);

      await app.inject({
        method: "PATCH",
        url: `/sessions/${SESS_ID}/close`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ exitCode: 1 }),
      });

      expect(chain.set).toHaveBeenCalledWith(expect.objectContaining({ exitedAt: expect.any(Date), exitCode: 1 }));
    });

    it("notifies the closed channel after a successful update", async () => {
      const { execute } = mockTxUpdate([{ ...sampleSession, exitedAt: "2024-01-01T01:00:00.000Z", exitCode: 0 }]);

      await app.inject({
        method: "PATCH",
        url: `/sessions/${SESS_ID}/close`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ exitCode: 0 }),
      });

      expect(execute).toHaveBeenCalledTimes(1);
      const [sqlArg] = execute.mock.calls[0];
      expect(String(sqlArg)).toContain("pg_notify");
    });

    it("returns 404 and does not notify when no session matches the id", async () => {
      const { execute } = mockTxUpdate([]);

      const res = await app.inject({
        method: "PATCH",
        url: "/sessions/nonexistent/close",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ exitCode: 0 }),
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "not found" });
      expect(execute).not.toHaveBeenCalled();
    });
  });
```

Also add `transaction: vi.fn()` to the `mockDb` hoisted object at the top of the file:

```ts
const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
}));
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test -- sessions.test.ts`
Expected: FAIL — the close handler still calls `db.update` directly, never `db.transaction`.

- [ ] **Step 3: Write minimal implementation**

In `apps/backend/src/routes/sessions.ts`, add `sql` to the drizzle-orm import and `CHANNEL` to the listener import:

```ts
import { eq, sql } from "drizzle-orm";
import { CHANNEL } from "../db/listener.js";
```

Replace the close handler:

```ts
  app.patch<{ Params: { id: string } }>("/sessions/:id/close", async (req, reply) => {
    const body = CloseSessionSchema.parse(req.body);
    const sessionId = req.params.id;
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(sessions)
        .set({ exitedAt: new Date(), exitCode: body.exitCode })
        .where(eq(sessions.id, sessionId))
        .returning();
      if (!row) return undefined;
      await tx.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify({ sessionId, kind: "closed" })})`);
      return row;
    });
    if (!updated) return reply.status(404).send({ error: "not found" });
    return updated;
  });
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test -- sessions.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/backend/src/routes/sessions.ts apps/backend/src/routes/sessions.test.ts
git commit -m "feat(backend): notify watchers transactionally on session close"
```

---

### Task 8: Start the listener in production

**Files:**
- Modify: `apps/backend/src/index.ts`

**Interfaces:**
- Consumes: `startListener` from `./db/listener.js`.

- [ ] **Step 1: Wire it in**

Replace `apps/backend/src/index.ts` in full:

```ts
import { buildApp } from "./app.js";
import { startListener } from "./db/listener.js";

const app = await buildApp();
await startListener();

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "0.0.0.0";

try {
  await app.listen({ port, host });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
```

There is no unit test for `index.ts` today (it's the process entrypoint, excluded per this repo's CLAUDE.md testing rules — "Tauri IPC wrappers ... need integration tests outside unit scope"; the equivalent boundary here is the process bootstrap file).

- [ ] **Step 2: Typecheck**

Run: `pnpm --filter @atelier/backend typecheck`
Expected: no errors

- [ ] **Step 3: Commit**

```bash
git add apps/backend/src/index.ts
git commit -m "feat(backend): start the PTY-session LISTEN subscriber on boot"
```

---

### Task 9: `backendClient.getSessions`

**Files:**
- Modify: `apps/desktop/src/lib/backendClient.ts`
- Modify: `apps/desktop/src/lib/backendClient.test.ts`

**Interfaces:**
- Produces: `getSessions(workspaceId: string): Promise<Session[]>` on the object returned by `makeBackendClient`. Consumed by `WatchPopover.tsx` (Task 17).

- [ ] **Step 1: Write the failing test**

Add to `apps/desktop/src/lib/backendClient.test.ts` (mirror the existing pattern for `getWorkspaces` in that file — same `fetch` mock setup already present):

```ts
  it("getSessions fetches a workspace's sessions", async () => {
    const sessions = [{ id: "s1", workspaceId: "ws1", startedAt: "2024-01-01T00:00:00.000Z", exitedAt: null, exitCode: null }];
    mockFetch.mockResolvedValue(jsonResponse(sessions));

    const client = makeBackendClient("http://localhost:3000");
    const result = await client.getSessions("ws1");

    expect(mockFetch).toHaveBeenCalledWith(
      "http://localhost:3000/workspaces/ws1/sessions",
      expect.objectContaining({ method: "GET" }),
    );
    expect(result).toEqual(sessions);
  });
```

If the file's existing tests use a different mock/helper naming than `mockFetch`/`jsonResponse`, match whatever names the file already uses for its `getWorkspaces` test — this step must follow the file's established pattern exactly, not introduce a new one.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- backendClient.test.ts`
Expected: FAIL — `client.getSessions` is not a function.

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/lib/backendClient.ts`, add `Session` is already imported; add the method after `deleteWorkspace`:

```ts
    getSessions: (workspaceId: string) => req<Session[]>("GET", `/workspaces/${workspaceId}/sessions`),
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- backendClient.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/backendClient.ts apps/desktop/src/lib/backendClient.test.ts
git commit -m "feat(desktop): add backendClient.getSessions"
```

---

### Task 10: `PtyWatcher` transport + local-session tracking

**Files:**
- Modify: `apps/desktop/src/lib/ptyStreaming.ts`
- Modify: `apps/desktop/src/lib/ptyStreaming.test.ts`

**Interfaces:**
- Produces: `fromBase64(base64: string): Uint8Array`, `localStreamSessionIds: Set<string>` (populated by `PtyStreamer.start`/cleared by `PtyStreamer.close`), and class `PtyWatcher` with `connect(sessionId, onMessage: (raw: string) => void): Promise<void>` and `close(): void`. Consumed by `usePtyWatch.ts` (Task 12, `PtyWatcher`, `fromBase64`) and `WatchPopover.tsx` (Task 17, `localStreamSessionIds`, to exclude locally-owned sessions from the watch list).

- [ ] **Step 1: Write the failing tests**

Append to `apps/desktop/src/lib/ptyStreaming.test.ts` (reuse the file's existing `WebSocket` mock setup, described in its top-of-file comment, for the new tests below):

```ts
describe("localStreamSessionIds", () => {
  it("adds the id on start and removes it on close", async () => {
    const { PtyStreamer, localStreamSessionIds } = await import("./ptyStreaming");
    const streamer = new PtyStreamer(SESSION_ID);
    await streamer.start(WORKSPACE_ID);
    expect(localStreamSessionIds.has(SESSION_ID)).toBe(true);

    await streamer.close(0);
    expect(localStreamSessionIds.has(SESSION_ID)).toBe(false);
  });
});

describe("PtyWatcher.connect", () => {
  it("resolves once the socket opens", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    const watcher = new PtyWatcher();
    await expect(watcher.connect(SESSION_ID, () => {})).resolves.toBeUndefined();
  });

  it("invokes onMessage with each raw frame received", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    const watcher = new PtyWatcher();
    const onMessage = vi.fn();
    await watcher.connect(SESSION_ID, onMessage);

    lastSocket!.onmessage?.({ data: '{"type":"closed"}' } as MessageEvent);

    expect(onMessage).toHaveBeenCalledWith('{"type":"closed"}');
  });
});

describe("PtyWatcher.close", () => {
  it("closes the underlying socket", async () => {
    const { PtyWatcher } = await import("./ptyStreaming");
    const watcher = new PtyWatcher();
    await watcher.connect(SESSION_ID, () => {});
    watcher.close();
    expect(lastSocket!.close).toHaveBeenCalled();
  });
});

describe("fromBase64", () => {
  it("round-trips through btoa", async () => {
    const { fromBase64 } = await import("./ptyStreaming");
    const original = new TextEncoder().encode("hello pty");
    const b64 = btoa(String.fromCharCode(...original));
    expect(fromBase64(b64)).toEqual(original);
  });
});
```

Read the existing file's top-of-file mock setup (its own comment says `// Auto-resolve onopen asynchronously so PtyStreamer.connect resolves ...`) before writing this step for real — reuse its existing `lastSocket`, `SESSION_ID`, `WORKSPACE_ID` fixture names exactly as already defined there rather than reintroducing new ones, so both describe blocks share one mock `WebSocket` implementation.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- ptyStreaming.test.ts`
Expected: FAIL — `PtyWatcher`, `fromBase64`, `localStreamSessionIds` are not exported.

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/lib/ptyStreaming.ts`, add after the existing `toBase64` function:

```ts
function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export { fromBase64 };

export const localStreamSessionIds = new Set<string>();
```

In `PtyStreamer.start`, register the id right before the try block's `await client.createSession(...)` call — add as the first line inside `start`:

```ts
  async start(workspaceId: string): Promise<void> {
    localStreamSessionIds.add(this.sessionId);
    const { client, url } = useBackend.getState();
    try {
      await client.createSession({ id: this.sessionId, workspaceId });
      const wsUrl = `${url.replace(/^http/, "ws")}/sessions/${this.sessionId}/stream`;
      await this.connect(wsUrl);
    } catch {
      // backend unavailable — streaming is best-effort
    }
  }
```

In `PtyStreamer.close`, remove it as the first line inside `close`:

```ts
  async close(exitCode: number | null): Promise<void> {
    localStreamSessionIds.delete(this.sessionId);
    if (this.closed) return;
    this.closed = true;

    this.ws?.close();
    this.ws = null;

    const { client } = useBackend.getState();
    try {
      await client.closeSession(this.sessionId, exitCode);
    } catch {
      // best-effort
    }
  }
```

Add the `PtyWatcher` class at the end of the file:

```ts
export class PtyWatcher {
  private ws: WebSocket | null = null;

  connect(sessionId: string, onMessage: (raw: string) => void): Promise<void> {
    const { url } = useBackend.getState();
    const wsUrl = `${url.replace(/^http/, "ws")}/sessions/${sessionId}/watch`;
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timeout = setTimeout(() => reject(new Error("ws timeout")), 5000);
      ws.onopen = () => {
        clearTimeout(timeout);
        this.ws = ws;
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timeout);
        reject(new Error("ws error"));
      };
      ws.onmessage = (ev) => onMessage(ev.data as string);
    });
  }

  close(): void {
    this.ws?.close();
    this.ws = null;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- ptyStreaming.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/ptyStreaming.ts apps/desktop/src/lib/ptyStreaming.test.ts
git commit -m "feat(desktop): add PtyWatcher transport and local-session tracking"
```

---

### Task 11: `usePtySession` opt-out guard

**Files:**
- Modify: `apps/desktop/src/lib/usePtySession.ts`
- Modify: `apps/desktop/src/lib/usePtySession.test.tsx`

**Interfaces:**
- Produces: new optional `Options.enabled?: boolean` (default `true` when omitted — every existing call site is unaffected). Consumed by `Terminal.tsx` (Task 16) to disable the normal PTY hook for `"watch"` panes while still calling it unconditionally (Rules of Hooks).

- [ ] **Step 1: Write the failing test**

Append to `apps/desktop/src/lib/usePtySession.test.tsx`:

```ts
  it("does nothing when enabled is false", async () => {
    const ref = { current: makeFakeTerm() };
    renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [], enabled: false }),
    );
    await flushMicrotasks();

    expect(tauriTransport.start).not.toHaveBeenCalled();
  });
```

Match this test's exact helper names (`makeFakeTerm`, `flushMicrotasks`, `tauriTransport`) to whatever the rest of the file already uses — check the file before writing this step; every other test in it already exercises this same setup pattern.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- usePtySession.test.tsx`
Expected: FAIL — `tauriTransport.start` is still called (no `enabled` guard exists yet).

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/lib/usePtySession.ts`, add `enabled?: boolean;` to the `Options` type:

```ts
type Options = {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  workspaceId?: string;
  onExit?: (code: number) => void;
  onEvent?: (event: SessionEvent) => void;
  onFirstOutput?: () => void;
  deterministic?: boolean;
  remoteHost?: string;
  statusPath?: string;
  enabled?: boolean;
};
```

Add the guard right after the existing StrictMode-yield check inside the async IIFE:

```ts
      await Promise.resolve();
      if (disposed) return;
      if (options.enabled === false) return;

      const term = termRef.current;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- usePtySession.test.tsx`
Expected: PASS (including all pre-existing tests, unaffected since they never pass `enabled: false`)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/usePtySession.ts apps/desktop/src/lib/usePtySession.test.tsx
git commit -m "feat(desktop): add enabled guard to usePtySession"
```

---

### Task 12: `usePtyWatch` hook

**Files:**
- Create: `apps/desktop/src/lib/usePtyWatch.ts`
- Test: `apps/desktop/src/lib/usePtyWatch.test.tsx`

**Interfaces:**
- Consumes: `PtyWatcher`, `fromBase64` from `./ptyStreaming.js` (Task 10); `PtyWatchMessageSchema` from `@atelier/shared` (Task 1).
- Produces: `usePtyWatch(paneId: string, termRef: RefObject<XTerm | null>, options: { watchSessionId?: string }): void`. Consumed by `Terminal.tsx` (Task 16).

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/lib/usePtyWatch.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Terminal as XTerm } from "@xterm/xterm";

const mockConnect = vi.hoisted(() => vi.fn());
const mockClose = vi.hoisted(() => vi.fn());

vi.mock("./ptyStreaming", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ptyStreaming")>();
  return {
    ...actual,
    PtyWatcher: class {
      connect = mockConnect;
      close = mockClose;
    },
  };
});

const { usePtyWatch } = await import("./usePtyWatch");

function makeFakeTerm(): XTerm {
  return {
    write: vi.fn(),
    writeln: vi.fn(),
  } as unknown as XTerm;
}

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("usePtyWatch", () => {
  beforeEach(() => {
    mockConnect.mockReset();
    mockClose.mockReset();
  });

  it("does nothing when watchSessionId is not provided", async () => {
    const ref = { current: makeFakeTerm() };
    renderHook(() => usePtyWatch("pane-1", ref as any, {}));
    await flushMicrotasks();

    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("connects with the watchSessionId and writes backlog events into the terminal", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
      onMessage(JSON.stringify({ type: "backlog", events: [{ ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }] }));
    });

    renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    expect(mockConnect).toHaveBeenCalledWith("sess-1", expect.any(Function));
    expect(term.write).toHaveBeenCalledWith(new TextEncoder().encode("hello"));
  });

  it("writes live chunk events into the terminal", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
      onMessage(JSON.stringify({ type: "chunk", ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }));
    });

    renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    expect(term.write).toHaveBeenCalledWith(new TextEncoder().encode("hello"));
  });

  it("prints a line and stops on a closed message", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
      onMessage(JSON.stringify({ type: "closed" }));
    });

    renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    expect(term.writeln).toHaveBeenCalledWith("\r\n[session ended]");
  });

  it("closes the watcher on unmount", async () => {
    const ref = { current: makeFakeTerm() };
    mockConnect.mockResolvedValue(undefined);
    const { unmount } = renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    unmount();

    expect(mockClose).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- usePtyWatch.test.tsx`
Expected: FAIL — `./usePtyWatch` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `apps/desktop/src/lib/usePtyWatch.ts`:

```ts
import { useEffect } from "react";
import type { RefObject } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import { PtyWatcher, fromBase64 } from "./ptyStreaming";
import { PtyWatchMessageSchema } from "@atelier/shared";

type Options = {
  watchSessionId?: string;
};

export function usePtyWatch(paneId: string, termRef: RefObject<XTerm | null>, options: Options) {
  useEffect(() => {
    if (!options.watchSessionId) return;
    let disposed = false;
    const watcher = new PtyWatcher();

    (async () => {
      const term = termRef.current;
      if (!term) return;
      try {
        await watcher.connect(options.watchSessionId!, (raw) => {
          if (disposed) return;
          const parsed = PtyWatchMessageSchema.safeParse(JSON.parse(raw));
          if (!parsed.success) return;
          const message = parsed.data;
          if (message.type === "backlog") {
            for (const event of message.events) term.write(fromBase64(event.data));
          } else if (message.type === "chunk") {
            term.write(fromBase64(message.data));
          } else {
            term.writeln("\r\n[session ended]");
          }
        });
      } catch (err) {
        term.writeln(`\r\n[failed to watch session: ${String(err)}]`);
      }
    })();

    return () => {
      disposed = true;
      watcher.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paneId, options.watchSessionId]);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- usePtyWatch.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/usePtyWatch.ts apps/desktop/src/lib/usePtyWatch.test.tsx
git commit -m "feat(desktop): add usePtyWatch read-only PTY hook"
```

---

### Task 13: `"watch"` pane kind — types and pane-tree pruning

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts`
- Modify: `apps/desktop/src/lib/paneTree.ts`
- Modify: `apps/desktop/src/lib/paneTree.test.ts`

**Interfaces:**
- Produces: `Session["kind"]` widened to `"agent" | "terminal" | "watch"`; new optional `Session.watchSessionId?: string` (the backend session id being mirrored). New `pruneKind(root: PaneNode | null, kind: Session["kind"]): PaneNode | null` in `paneTree.ts`, used by `store/workspaces.ts` (Task 15) to strip watch leaves before persisting the restore blueprint.

- [ ] **Step 1: Write the failing test**

Append to `apps/desktop/src/lib/paneTree.test.ts` (reuse whatever `leaf(id, kind?)`/tree-building helpers the file already defines for `makeLeaf`/`splitLeaf` tests):

```ts
describe("pruneKind", () => {
  it("returns null when the whole tree is the pruned kind", () => {
    const root = makeLeaf({ sessionId: "a", kind: "watch", status: "working" });
    expect(pruneKind(root, "watch")).toBeNull();
  });

  it("removes only leaves of the given kind from a split", () => {
    const a = makeLeaf({ sessionId: "a", kind: "agent", status: "working" });
    const b = makeLeaf({ sessionId: "b", kind: "watch", status: "working" });
    const split = { id: "split-1", type: "split" as const, direction: "horizontal" as const, children: [a, b], sizes: [0.5, 0.5] };

    const result = pruneKind(split, "watch");

    expect(result).toEqual(a);
  });

  it("returns null for a null root", () => {
    expect(pruneKind(null, "watch")).toBeNull();
  });

  it("leaves a tree with no matching kind unchanged", () => {
    const a = makeLeaf({ sessionId: "a", kind: "agent", status: "working" });
    expect(pruneKind(a, "watch")).toEqual(a);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- paneTree.test.ts`
Expected: FAIL — `pruneKind` is not exported.

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/lib/workspaceTypes.ts`, update `Session`:

```ts
export type Session = {
  sessionId: string;
  kind: "agent" | "terminal" | "watch";
  status: SessionStatus;
  flagged?: boolean; // persisted to the restore blueprint; cleared as undefined (not false) to keep blueprints clean
  unread?: boolean;
  name?: string;
  epoch?: number;
  launchOptions?: LaunchOptions;
  // Injected on first launch only; intentionally NOT persisted to the restore blueprint.
  initialPrompt?: string;
  // The backend session id being mirrored; only set when kind === "watch".
  watchSessionId?: string;
};
```

In `apps/desktop/src/lib/paneTree.ts`, add (matching the file's existing style for tree-recursion helpers — use whatever recursive pattern `removeLeaf` already uses there as the template):

```ts
export function pruneKind(root: PaneNode | null, kind: Session["kind"]): PaneNode | null {
  if (!root) return null;
  if (root.type === "leaf") return root.session.kind === kind ? null : root;

  const children: PaneNode[] = [];
  const sizes: number[] = [];
  root.children.forEach((child, i) => {
    const pruned = pruneKind(child, kind);
    if (pruned) {
      children.push(pruned);
      sizes.push(root.sizes[i]);
    }
  });

  if (children.length === 0) return null;
  if (children.length === 1) return children[0];
  const total = sizes.reduce((a, b) => a + b, 0);
  return { ...root, children, sizes: sizes.map((s) => s / total) };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- paneTree.test.ts`
Expected: PASS

- [ ] **Step 5: Typecheck**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: errors at every place that types a `SessionKind`/`Session["kind"]`-derived union without `"watch"` — these are fixed in Tasks 14–16. If this task is landed standalone, note the expected failures; do not attempt to fix them here.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts apps/desktop/src/lib/paneTree.ts apps/desktop/src/lib/paneTree.test.ts
git commit -m "feat(desktop): add watch pane kind and pane-tree pruning"
```

---

### Task 14: Widen `SessionKind` in `sessionStatus.ts`

**Files:**
- Modify: `apps/desktop/src/lib/sessionStatus.ts`
- Modify: `apps/desktop/src/lib/sessionStatus.test.ts`

**Interfaces:**
- Produces: `SessionKind` widened to `"agent" | "terminal" | "watch"`; `reduceStatus` returns `current` unchanged for `kind === "watch"` (mirrors the `kind === "terminal"` early-return shape, but without the `submitted` transition — a watch pane never receives a `submitted` event since it has no `term.onData` wiring).

- [ ] **Step 1: Write the failing test**

Append to `apps/desktop/src/lib/sessionStatus.test.ts` (match the file's existing `describe("reduceStatus", ...)` structure):

```ts
  it("stays unchanged for a watch-kind session regardless of event", () => {
    expect(reduceStatus("idle", "submitted", "watch")).toBe("idle");
    expect(reduceStatus("working", "blocked", "watch")).toBe("working");
  });

  it("still transitions to exited for a watch-kind session", () => {
    expect(reduceStatus("working", "exited", "watch")).toBe("exited");
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- sessionStatus.test.ts`
Expected: FAIL — TypeScript rejects `"watch"` as a `SessionKind`, and/or the watch branch falls through to agent-style transitions.

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/lib/sessionStatus.ts`:

```ts
export type SessionKind = "agent" | "terminal" | "watch";
```

Add the watch branch immediately alongside the existing `kind === "terminal"` check:

```ts
  if (kind === "terminal") {
    return event === "submitted" ? "working" : current;
  }
  if (kind === "watch") {
    return current;
  }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- sessionStatus.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/sessionStatus.ts apps/desktop/src/lib/sessionStatus.test.ts
git commit -m "feat(desktop): add watch kind to session status reducer"
```

---

### Task 15: `addWatchSession` store action + restore pruning

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts`
- Modify: `apps/desktop/src/store/workspaces.test.ts`

**Interfaces:**
- Consumes: `pruneKind` from `../lib/paneTree.js` (Task 13).
- Produces: new store action `addWatchSession(workspaceId: string, watchSessionId: string): void`. `makeSession`'s `kind` parameter widened to `Session["kind"]`. `persistSessions` prunes `kind === "watch"` leaves before serializing, so watch panes never survive an app restart.

- [ ] **Step 1: Write the failing tests**

Append to `apps/desktop/src/store/workspaces.test.ts` (match the file's existing setup for `addTerminalSession`/`addSession` tests — same workspace/layout fixture pattern already used there):

```ts
  it("addWatchSession seeds a watch-kind leaf carrying the watchSessionId", () => {
    const id = seedWorkspace();
    useWorkspaces.getState().addWatchSession(id, "remote-sess-1");

    const layout = useWorkspaces.getState().layouts[id];
    const leaves = collectLeaves(layout.root!);
    const watchLeaf = leaves.find((l) => l.session.kind === "watch")!;

    expect(watchLeaf.session.watchSessionId).toBe("remote-sess-1");
    expect(watchLeaf.session.launchOptions).toBeUndefined();
  });

  it("persistSessions drops watch leaves from the saved blueprint", async () => {
    const id = seedWorkspace();
    useWorkspaces.getState().addWatchSession(id, "remote-sess-1");
    await flushPersist();

    const saved = useWorkspaces.getState().restorable[id];
    const kinds = collectBlueprintKinds(saved.root);
    expect(kinds).not.toContain("watch");
  });
```

The exact fixture/helper names (`seedWorkspace`, `flushPersist`, `collectBlueprintKinds`) must match whatever this test file already uses for the equivalent `addTerminalSession persists the updated layouts...` test near line 942 — read that test first and reuse its setup verbatim rather than inventing new helpers.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts`
Expected: FAIL — `addWatchSession` is not a function.

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/store/workspaces.ts`, widen `makeSession`'s signature:

```ts
function makeSession(
  kind: Session["kind"] = "agent",
  launchOptions?: LaunchOptions,
  initialPrompt?: string,
): Session {
  return { sessionId: crypto.randomUUID(), kind, status: "working", launchOptions, initialPrompt };
}
```

Add `addWatchSession` to the `State` type:

```ts
  addWatchSession: (workspaceId: string, watchSessionId: string) => void;
```

Add the implementation near `addTerminalSession`:

```ts
  addWatchSession: (workspaceId, watchSessionId) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    let nextWorkspaces: Workspace[] | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const session: Session = { ...makeSession("watch"), watchSessionId };
      const root: PaneNode = splitOrSeed(layout, layout.activeSessionId, "vertical", session);
      nextWorkspaces = s.workspaces.map((w) =>
        w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
      );
      nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
      return { workspaces: nextWorkspaces, layouts: nextLayouts };
    });
    if (nextWorkspaces) void persistCache(nextWorkspaces);
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },
```

Update `persistSessions` to prune watch leaves before serializing each workspace's root. Find its current definition (around line 162) and wrap the root passed into `toBlueprint`:

```ts
async function persistSessions(
  layouts: Record<string, WorkspaceLayout>,
  restorable: Record<string, RestorableLayout>,
) {
  const saved: Record<string, RestorableLayout> = {};
  for (const [id, layout] of Object.entries(layouts)) {
    const prunedRoot = pruneKind(layout.root, "watch");
    saved[id] = toBlueprint({ ...layout, root: prunedRoot });
  }
  // ... keep the rest of the existing function body (persistence write) unchanged
}
```

(Adjust to the function's actual existing body shape — only the `root` fed into `toBlueprint` changes; the write-to-store logic stays as-is.)

Add the import:

```ts
import { collectLeaves, makeLeaf, splitLeaf, removeLeaf, moveLeaf, resizeChild, replaceSession, pruneKind } from "@/lib/paneTree";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- workspaces.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(desktop): add addWatchSession action, prune watch panes from restore"
```

---

### Task 16: Wire `"watch"` into `SessionPane` and `Terminal`

**Files:**
- Modify: `apps/desktop/src/components/SessionPane.tsx`
- Modify: `apps/desktop/src/components/Terminal.tsx`
- Modify: `apps/desktop/src/App.tsx` (renderLeaf: pass `kind`/`watchSessionId` through, skip command-building for watch)
- Test: extend `apps/desktop/src/components/Terminal.test.tsx` (or the file's actual existing test filename for this component — verify it before editing)

**Interfaces:**
- Consumes: `usePtyWatch` (Task 12), `enabled` option on `usePtySession` (Task 11).
- `Terminal` gets two new props: `kind: Session["kind"]`, `watchSessionId?: string`. `SessionPane` threads them through unchanged (it already passes every other pane-identity prop straight to `Terminal`).

- [ ] **Step 1: Write the failing test**

Append to Terminal's test file (confirm its exact path first — likely `apps/desktop/src/components/Terminal.test.tsx`; match its existing render/mock setup for `usePtySession`):

```tsx
  it("calls usePtyWatch instead of usePtySession when kind is watch", () => {
    render(
      <Terminal
        sessionId="s1"
        ptyId="s1:0"
        command=""
        args={[]}
        kind="watch"
        watchSessionId="remote-1"
        visible
      />,
    );

    expect(mockUsePtySession).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ enabled: false }));
    expect(mockUsePtyWatch).toHaveBeenCalledWith(expect.anything(), expect.anything(), { watchSessionId: "remote-1" });
  });

  it("passes enabled: true for a non-watch kind", () => {
    render(
      <Terminal
        sessionId="s1"
        ptyId="s1:0"
        command="pwsh"
        args={[]}
        kind="terminal"
        visible
      />,
    );

    expect(mockUsePtySession).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ enabled: true }));
  });
```

This requires the test file's existing `vi.mock("@/lib/usePtySession", ...)` to expose a `mockUsePtySession` spy (add one following the file's current mocking convention) and a new `vi.mock("@/lib/usePtyWatch", () => ({ usePtyWatch: mockUsePtyWatch }))`. Read the file's current top-of-file mocks before writing this step and match its style exactly.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- Terminal.test.tsx`
Expected: FAIL — `Terminal` doesn't accept a `kind` prop yet, and never calls `usePtyWatch`.

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/components/Terminal.tsx`:

Add the import:

```ts
import { usePtyWatch } from "@/lib/usePtyWatch";
import type { Session } from "@/lib/workspaceTypes";
```

Add `kind` and `watchSessionId` to `Props`:

```ts
type Props = {
  sessionId: string;
  ptyId: string;
  kind: Session["kind"];
  watchSessionId?: string;
  workspaceId?: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  deterministic?: boolean;
  remoteHost?: string;
  statusPath?: string;
  fontSize?: number;
  visible: boolean;
  rendererPool?: RendererPool;
  onExit?: (exitCode: number, elapsedMs: number) => void;
  onEvent?: (event: SessionEvent) => void;
  onShortcut?: (e: KeyboardEvent) => boolean;
};
```

Destructure the new props in the component signature:

```ts
export const Terminal = forwardRef<TerminalHandle, Props>(function Terminal(
  { sessionId, ptyId, kind, watchSessionId, workspaceId, command, args, cwd, env, deterministic, remoteHost, statusPath, fontSize, visible, rendererPool = DEFAULT_RENDERER_POOL, onExit, onEvent, onShortcut },
  ref,
) {
```

In the xterm construction effect (the `new XTerm({...})` call around line 120), add `disableStdin`:

```ts
    const term = new XTerm({
      allowProposedApi: true,
      cursorBlink: true,
      fontFamily: "'Geist Mono Variable', 'Symbols Nerd Font Mono', ui-monospace, monospace",
      fontSize: fontSize ?? 14,
      theme: getTerminalTheme(terminalTheme),
      disableStdin: kind === "watch",
    });
```

At the `usePtySession` call site, add `enabled`, and add the new `usePtyWatch` call immediately after it:

```ts
  usePtySession(ptyId, xtermRef, {
    command,
    args,
    cwd,
    env,
    workspaceId,
    deterministic,
    remoteHost,
    statusPath,
    enabled: kind !== "watch",
    onFirstOutput: () => setConnecting(false),
    onExit: (code) => {
      setConnecting(false);
      onExit?.(code, Date.now() - startedAtRef.current);
    },
    onEvent,
  });

  usePtyWatch(ptyId, xtermRef, { watchSessionId: kind === "watch" ? watchSessionId : undefined });
```

In `apps/desktop/src/components/SessionPane.tsx`, thread the two new props through to `Terminal` (find the existing `<Terminal ... />` call and add `kind={session.kind}` and `watchSessionId={session.watchSessionId}`), and extend the label branch:

```ts
  const defaultLabel =
    session.kind === "terminal" ? "SHELL" : session.kind === "watch" ? "WATCH" : `#${String(index + 1).padStart(2, "0")}`;
```

In `apps/desktop/src/App.tsx`, in the `renderLeaf` callback, guard the command-building so a watch pane doesn't call `buildCommand`/`buildTerminalCommand` (which are meaningless for it) and pass the new props to `SessionPane`:

```ts
                            const cmd =
                              session.kind === "terminal"
                                ? buildTerminalCommand(ws.folder, ws.remoteHost)
                                : session.kind === "watch"
                                  ? { command: "", args: [] as string[], cwd: undefined }
                                  : buildCommand(ws.agentId, ws.folder, ws.remoteHost, remoteStatus, session.launchOptions, session.initialPrompt);
```

and in the `<SessionPane ... />` JSX, add:

```ts
                                kind={session.kind}
                                watchSessionId={session.watchSessionId}
```

(`SessionPane`'s own `Props` type needs `kind`/`watchSessionId` too — since it already has `session: Session` in its props and `Session` now carries both fields, no new prop is needed on `SessionPane` itself beyond what it already reads off `session` — only the `<Terminal>` call inside `SessionPane.tsx` needs the explicit `kind={session.kind}` / `watchSessionId={session.watchSessionId}` props, since `Terminal` doesn't receive the whole `session` object.)

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- Terminal.test.tsx`
Expected: PASS

- [ ] **Step 5: Run the full desktop test suite and typecheck**

Run: `pnpm --filter @atelier/desktop test && pnpm --filter @atelier/desktop typecheck`
Expected: PASS — this is the point where every `Session["kind"]`-widening from Tasks 13–14 should now be fully consumed and typecheck clean.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/components/Terminal.tsx apps/desktop/src/components/SessionPane.tsx apps/desktop/src/App.tsx apps/desktop/src/components/Terminal.test.tsx
git commit -m "feat(desktop): wire watch pane kind into Terminal and SessionPane"
```

---

### Task 17: "Watch session…" popover

**Files:**
- Create: `apps/desktop/src/components/molecules/WatchPopover.tsx`
- Test: `apps/desktop/src/components/molecules/WatchPopover.test.tsx`
- Modify: `apps/desktop/src/App.tsx` (render it in the toolbar)

**Interfaces:**
- Consumes: `useBackend((s) => s.client).getSessions` (Task 9), `localStreamSessionIds` from `@/lib/ptyStreaming` (Task 10), `useWorkspaces((s) => s.addWatchSession)` (Task 15).
- Follows the existing `LaunchPopover.tsx` pattern (shadcn `Popover`/`PopoverTrigger`/`PopoverContent`, `Button` icon trigger).

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/components/molecules/WatchPopover.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { WatchPopover } from "./WatchPopover";

const mockGetSessions = vi.hoisted(() => vi.fn());
vi.mock("@/store/backend", () => ({
  useBackend: (selector: (s: { client: { getSessions: typeof mockGetSessions } }) => unknown) =>
    selector({ client: { getSessions: mockGetSessions } }),
}));

vi.mock("@/lib/ptyStreaming", () => ({ localStreamSessionIds: new Set(["local-1"]) }));

describe("WatchPopover", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists live sessions excluding locally-owned ones, and calls onWatch when clicked", async () => {
    mockGetSessions.mockResolvedValue([
      { id: "local-1", workspaceId: "ws1", startedAt: "2024-01-01T00:00:00.000Z", exitedAt: null, exitCode: null },
      { id: "remote-1", workspaceId: "ws1", startedAt: "2024-01-01T00:00:01.000Z", exitedAt: null, exitCode: null },
      { id: "exited-1", workspaceId: "ws1", startedAt: "2024-01-01T00:00:02.000Z", exitedAt: "2024-01-01T00:01:00.000Z", exitCode: 0 },
    ]);
    const onWatch = vi.fn();

    render(<WatchPopover workspaceId="ws1" onWatch={onWatch} />);
    fireEvent.click(screen.getByTitle("Watch a live session"));

    await waitFor(() => expect(screen.getByText(/remote-1/)).toBeInTheDocument());
    expect(screen.queryByText(/local-1/)).not.toBeInTheDocument();
    expect(screen.queryByText(/exited-1/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByText(/remote-1/));
    expect(onWatch).toHaveBeenCalledWith("remote-1");
  });

  it("shows an empty state when there is nothing to watch", async () => {
    mockGetSessions.mockResolvedValue([]);

    render(<WatchPopover workspaceId="ws1" onWatch={vi.fn()} />);
    fireEvent.click(screen.getByTitle("Watch a live session"));

    await waitFor(() => expect(screen.getByText(/no live sessions/i)).toBeInTheDocument());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- WatchPopover.test.tsx`
Expected: FAIL — `./WatchPopover` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `apps/desktop/src/components/molecules/WatchPopover.tsx`:

```tsx
import { useState } from "react";
import { Eye } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { useBackend } from "@/store/backend";
import { localStreamSessionIds } from "@/lib/ptyStreaming";
import type { Session as BackendSession } from "@atelier/shared";

export function WatchPopover({
  workspaceId,
  onWatch,
}: {
  workspaceId: string;
  onWatch: (sessionId: string) => void;
}) {
  const client = useBackend((s) => s.client);
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<BackendSession[]>([]);
  const [loading, setLoading] = useState(false);

  async function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) return;
    setLoading(true);
    try {
      const all = await client.getSessions(workspaceId);
      setSessions(all.filter((s) => s.exitedAt === null && !localStreamSessionIds.has(s.id)));
    } catch {
      setSessions([]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" title="Watch a live session" aria-label="Watch a live session">
          <Eye className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 flex flex-col gap-2" align="end">
        {loading && <p className="text-xs text-muted-foreground">Loading…</p>}
        {!loading && sessions.length === 0 && (
          <p className="text-xs text-muted-foreground">No live sessions to watch</p>
        )}
        {!loading &&
          sessions.map((s) => (
            <Button
              key={s.id}
              variant="ghost"
              size="sm"
              className="justify-start font-mono text-xs"
              onClick={() => {
                onWatch(s.id);
                setOpen(false);
              }}
            >
              {s.id}
            </Button>
          ))}
      </PopoverContent>
    </Popover>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test -- WatchPopover.test.tsx`
Expected: PASS

- [ ] **Step 5: Wire it into the toolbar**

In `apps/desktop/src/App.tsx`, import it and add `addWatchSession` from the store:

```ts
import { WatchPopover } from "@/components/molecules/WatchPopover";
```

```ts
  const addWatchSession = useWorkspaces((s) => s.addWatchSession);
```

Render it next to `LaunchPopover` in the toolbar block:

```tsx
                {activeId && (
                  <LaunchPopover
                    defaults={activeWorkspace?.launchDefaults ?? {}}
                    onLaunch={(opts) => addSession(activeId, opts)}
                    onSaveDefault={(opts) => updateLaunchDefaults(activeId, opts)}
                  />
                )}
                {activeId && (
                  <WatchPopover
                    workspaceId={activeId}
                    onWatch={(sessionId) => addWatchSession(activeId, sessionId)}
                  />
                )}
```

- [ ] **Step 6: Run the full desktop test suite**

Run: `pnpm --filter @atelier/desktop test`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/components/molecules/WatchPopover.tsx apps/desktop/src/components/molecules/WatchPopover.test.tsx apps/desktop/src/App.tsx
git commit -m "feat(desktop): add Watch session popover to the workspace toolbar"
```

---

## Manual verification (after all tasks land)

1. Start the backend against a real Postgres (`pnpm dev` from `apps/backend/`, migrations applied).
2. Launch two desktop instances pointed at the same backend URL (`Settings → Backend URL`), both with the same workspace open (same folder path is fine on one machine for this check).
3. On instance A, launch an agent/terminal session — confirm a `sessions` row appears (`GET /workspaces/:id/sessions`) with `exitedAt: null`.
4. On instance B, open the "Watch a live session" popover — confirm the session from A appears (and A's own session, if A also has one open, is excluded from A's own list).
5. Click it on B — confirm the transcript-so-far appears, then new keystrokes typed on A appear live on B, and B's terminal does not accept keyboard input.
6. Close the session on A — confirm B's pane prints `[session ended]`.
7. Restart B's app — confirm the watch pane does not reappear (dropped from the restore blueprint).
