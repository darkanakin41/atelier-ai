# Real Machine Presence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 60-second heartbeat-window heuristic for a machine's `online` status with the already-existing control-socket registry (`isMachineOnline`), and replace the heartbeat's incidental stale-pairing detection with a matching signal from the control socket's `1008` close code.

**Architecture:** `apps/backend/src/ws/machine-control.ts` already maintains a live `Map<machineId, WebSocket>` for every paired machine's persistent control connection, with `isMachineOnline(machineId)` reading real socket state. `apps/backend/src/routes/machines.ts` today computes `online` from a `lastSeenAt` timestamp column updated by a REST heartbeat the desktop client polls every 30s — this plan deletes that heuristic (route, DB column, migration, client polling) and points `online` straight at `isMachineOnline`. Separately, `MachineControlClient` (desktop) gains handling for the backend's existing `1008 "machine not found"` close code, wired to clear local pairing — replacing the 404-on-heartbeat detection that is being deleted.

**Tech Stack:** Fastify + Drizzle ORM + PostgreSQL (backend), React + Zustand + native `WebSocket` (desktop), Vitest for all tests.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-07-14-real-machine-presence-design.md`.
- No new "last seen X ago" UI — `lastSeenAt` is removed outright, not replaced.
- No change to `sendCommand`/`awaitLaunchAck`/relay-launch behavior.
- No change to the no-auth baseline on `machineExists`-gated control sockets.

---

### Task 1: Backend — `online` from the control-socket registry, drop the heartbeat

**Files:**
- Modify: `apps/backend/src/db/schema.ts` (remove `lastSeenAt` from `machines` table)
- Modify: `apps/backend/src/db/machines.ts` (remove `isRecentlySeen`, `touchLastSeen`; keep `machineExists`)
- Modify: `apps/backend/src/db/machines.test.ts` (remove the `isRecentlySeen`/`touchLastSeen` describe blocks; keep `machineExists`)
- Modify: `apps/backend/src/routes/machines.ts` (compute `online` via `isMachineOnline`; delete the heartbeat route)
- Modify: `apps/backend/src/routes/machines.test.ts` (mock `isMachineOnline`; delete the heartbeat describe block)
- Create: a drizzle migration dropping the `last_seen_at` column (generated via `db:generate`, not hand-written)

**Interfaces:**
- Consumes: `isMachineOnline(machineId: string): boolean` from `apps/backend/src/ws/machine-control.ts` (already exists, unchanged).
- Produces: `GET /machines` and `POST /machines` responses whose `online` field reflects `isMachineOnline`, not a timestamp. No `lastSeenAt` field in either response or in the `machines` table from this point on.

- [ ] **Step 1: Write the failing test for `GET /machines`**

Replace the full contents of `apps/backend/src/routes/machines.test.ts` with:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { machineRoutes } from "./machines.js";
import { zodErrorHandler } from "../lib/errorHandler.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
}));
vi.mock("../db/client.js", () => ({ db: mockDb }));

const mockIsMachineOnline = vi.hoisted(() => vi.fn());
vi.mock("../ws/machine-control.js", () => ({ isMachineOnline: mockIsMachineOnline }));

const ID = "11111111-1111-4111-8111-111111111111";

describe("machineRoutes", () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify({ logger: false });
    app.setErrorHandler(zodErrorHandler);
    await app.register(machineRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe("GET /machines", () => {
    it("lists machines with online computed from the control-socket registry", async () => {
      const chain = { from: vi.fn() };
      chain.from.mockResolvedValue([
        { id: ID, name: "Work laptop", hostname: "darka-laptop", pairedAt: new Date() },
        { id: "2", name: "Homelab", hostname: "homelab", pairedAt: new Date() },
      ]);
      mockDb.select.mockReturnValue(chain);
      mockIsMachineOnline.mockImplementation((id: string) => id === ID);

      const res = await app.inject({ method: "GET", url: "/machines" });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body[0].online).toBe(true);
      expect(body[1].online).toBe(false);
      expect(mockIsMachineOnline).toHaveBeenCalledWith(ID);
      expect(mockIsMachineOnline).toHaveBeenCalledWith("2");
    });
  });

  describe("POST /machines", () => {
    it("pairs a machine without writing lastSeenAt, online reflecting the socket registry", async () => {
      const chain = { values: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.returning.mockResolvedValue([
        { id: ID, name: "Work laptop", hostname: "darka-laptop", pairedAt: new Date() },
      ]);
      mockDb.insert.mockReturnValue(chain);
      mockIsMachineOnline.mockReturnValue(false);

      const res = await app.inject({
        method: "POST",
        url: "/machines",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "Work laptop", hostname: "darka-laptop" }),
      });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ id: ID, online: false });
      expect(chain.values).toHaveBeenCalledWith({ name: "Work laptop", hostname: "darka-laptop" });
    });

    it("returns 400 with the ZodError body shape when hostname is missing", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/machines",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "Work laptop" }),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: "invalid request" });
    });

    it("strips a client-supplied id (server mints it)", async () => {
      const chain = { values: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.returning.mockResolvedValue([
        { id: ID, name: "Work laptop", hostname: "darka-laptop", pairedAt: new Date() },
      ]);
      mockDb.insert.mockReturnValue(chain);
      mockIsMachineOnline.mockReturnValue(false);

      await app.inject({
        method: "POST",
        url: "/machines",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ id: "attacker-chosen", name: "Work laptop", hostname: "darka-laptop" }),
      });

      expect(chain.values).toHaveBeenCalledWith(
        expect.not.objectContaining({ id: "attacker-chosen" }),
      );
    });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @atelier/backend test machines.test.ts`
Expected: FAIL — `routes/machines.ts` still imports `touchLastSeen`/`isRecentlySeen` from `../db/machines.js`, not `isMachineOnline` from `../ws/machine-control.js`, and the `PATCH /machines/:id/heartbeat` route (now untested) still exists; the mocked `isMachineOnline` is never called, and `POST /machines` still writes `lastSeenAt`.

- [ ] **Step 3: Implement `routes/machines.ts`**

Replace the full contents of `apps/backend/src/routes/machines.ts` with:

```ts
import type { FastifyInstance } from "fastify";
import { PairMachineSchema } from "@atelier/shared";
import { db } from "../db/client.js";
import { machines } from "../db/schema.js";
import { isMachineOnline } from "../ws/machine-control.js";

export async function machineRoutes(app: FastifyInstance) {
  app.get("/machines", async () => {
    const rows = await db.select().from(machines);
    return rows.map((row) => ({ ...row, online: isMachineOnline(row.id) }));
  });

  app.post("/machines", async (req, reply) => {
    const body = PairMachineSchema.parse(req.body);
    const [created] = await db.insert(machines).values(body).returning();
    return reply.status(201).send({ ...created, online: isMachineOnline(created.id) });
  });
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @atelier/backend test machines.test.ts`
Expected: PASS

- [ ] **Step 5: Update `db/machines.ts` and its test**

Replace the full contents of `apps/backend/src/db/machines.ts` with:

```ts
import { eq } from "drizzle-orm";
import { db } from "./client.js";
import { machines } from "./schema.js";

export async function machineExists(id: string): Promise<boolean> {
  const [machine] = await db.select().from(machines).where(eq(machines.id, id));
  return !!machine;
}
```

Replace the full contents of `apps/backend/src/db/machines.test.ts` with:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockDb = vi.hoisted(() => ({ select: vi.fn() }));
vi.mock("./client.js", () => ({ db: mockDb }));

const MACHINE_ID = "00000000-0000-4000-8000-000000000021";

describe("db/machines", () => {
  beforeEach(() => vi.clearAllMocks());

  describe("machineExists", () => {
    it("returns true when a machine row is found", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([{ id: MACHINE_ID }]);
      mockDb.select.mockReturnValue(chain);

      const { machineExists } = await import("./machines.js");
      expect(await machineExists(MACHINE_ID)).toBe(true);
    });

    it("returns false when no machine row is found", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(chain);

      const { machineExists } = await import("./machines.js");
      expect(await machineExists(MACHINE_ID)).toBe(false);
    });
  });
});
```

- [ ] **Step 6: Run the full backend test suite**

Run: `pnpm --filter @atelier/backend test`
Expected: PASS (no leftover references to `isRecentlySeen`/`touchLastSeen`)

- [ ] **Step 7: Remove `lastSeenAt` from the schema and generate the migration**

In `apps/backend/src/db/schema.ts`, remove this line from the `machines` table definition:

```ts
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
```

so the table reads:

```ts
export const machines = pgTable("machines", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  hostname: text("hostname").notNull(),
  pairedAt: timestamp("paired_at", { withTimezone: true }).notNull().defaultNow(),
});
```

Run: `pnpm --filter @atelier/backend db:generate`
Expected: drizzle-kit prompts/creates a new file `apps/backend/src/db/migrations/0004_<generated-name>.sql` containing `ALTER TABLE "machines" DROP COLUMN "last_seen_at";`, and updates `apps/backend/src/db/migrations/meta/_journal.json` + a new snapshot in `meta/`. Verify the generated SQL file contains exactly that `DROP COLUMN` statement (open it and check) before continuing — if drizzle-kit asks an interactive question about the column rename vs drop, choose "drop column".

- [ ] **Step 8: Commit**

```bash
git add apps/backend/src/db/schema.ts apps/backend/src/db/machines.ts apps/backend/src/db/machines.test.ts apps/backend/src/routes/machines.ts apps/backend/src/routes/machines.test.ts apps/backend/src/db/migrations
git commit -m "feat(backend): compute machine online status from the control-socket registry"
```

---

### Task 2: Shared type — drop `lastSeenAt` from `MachineSchema`

**Files:**
- Modify: `packages/shared/src/types/machine.ts`
- Modify: `packages/shared/src/types/machine.test.ts`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces: `Machine` type (used by `apps/desktop/src/lib/backendClient.ts`, `store/machine.ts`, `store/machines.ts`) with no `lastSeenAt` field — Task 4 relies on this to clean up desktop fixtures.

- [ ] **Step 1: Write the failing test**

In `packages/shared/src/types/machine.test.ts`, remove the `lastSeenAt` key from `VALID_MACHINE` and delete the `"accepts a non-null lastSeenAt"` test case. The file's `VALID_MACHINE` constant and surrounding tests become:

```ts
import { describe, it, expect } from "vitest";
import { MachineSchema, PairMachineSchema } from "./machine";

const VALID_MACHINE = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Work laptop",
  hostname: "darka-laptop",
  pairedAt: "2024-01-01T00:00:00.000Z",
  online: true,
};

describe("MachineSchema", () => {
  it("accepts a valid machine", () => {
    expect(() => MachineSchema.parse(VALID_MACHINE)).not.toThrow();
  });

  it("rejects a non-uuid id", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, id: "not-a-uuid" })).toThrow();
  });

  it("rejects an empty name", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, name: "" })).toThrow();
  });

  it("rejects an empty hostname", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, hostname: "" })).toThrow();
  });

  it("rejects a name over 255 chars", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, name: "a".repeat(256) })).toThrow();
  });

  it("rejects a hostname over 255 chars", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, hostname: "a".repeat(256) })).toThrow();
  });

  it("rejects a non-datetime pairedAt", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, pairedAt: "not-a-date" })).toThrow();
  });

  it("rejects a non-boolean online", () => {
    expect(() => MachineSchema.parse({ ...VALID_MACHINE, online: "yes" })).toThrow();
  });

  it("rejects a missing id", () => {
    const { id: _id, ...withoutId } = VALID_MACHINE;
    expect(() => MachineSchema.parse(withoutId)).toThrow();
  });

  it("rejects a missing pairedAt", () => {
    const { pairedAt: _pairedAt, ...withoutPairedAt } = VALID_MACHINE;
    expect(() => MachineSchema.parse(withoutPairedAt)).toThrow();
  });

  it("rejects a missing online", () => {
    const { online: _online, ...withoutOnline } = VALID_MACHINE;
    expect(() => MachineSchema.parse(withoutOnline)).toThrow();
  });
});

describe("PairMachineSchema", () => {
  it("accepts a valid pairing payload", () => {
    expect(() =>
      PairMachineSchema.parse({ name: "Work laptop", hostname: "darka-laptop" }),
    ).not.toThrow();
  });

  it("strips extra fields not in the pick", () => {
    const result = PairMachineSchema.safeParse({
      name: "Work laptop",
      hostname: "darka-laptop",
      id: "attacker-chosen",
    });
    expect(result.success).toBe(true);
    expect(result.success && "id" in result.data).toBe(false);
  });

  it("rejects an empty name", () => {
    expect(() => PairMachineSchema.parse({ name: "", hostname: "darka-laptop" })).toThrow();
  });

  it("rejects a missing hostname", () => {
    expect(() => PairMachineSchema.parse({ name: "Work laptop" })).toThrow();
  });

  it("rejects an empty hostname", () => {
    expect(() => PairMachineSchema.parse({ name: "Work laptop", hostname: "" })).toThrow();
  });
});
```

(This mirrors the file's existing test names/assertions — only `VALID_MACHINE` loses `lastSeenAt` and the now-inapplicable "accepts a non-null lastSeenAt" case is dropped. If the existing "strips extra fields" test body differs from what's shown, keep the existing body — only the `VALID_MACHINE` fixture and the removed test case matter here.)

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @atelier/shared test machine.test.ts`
Expected: FAIL — `MachineSchema` still requires `lastSeenAt`, so parsing `VALID_MACHINE` (which no longer has it) throws in the "accepts a valid machine" test.

- [ ] **Step 3: Implement the schema change**

In `packages/shared/src/types/machine.ts`, remove this line:

```ts
  lastSeenAt: z.string().datetime().nullable(),
```

so the file reads:

```ts
import { z } from "zod";

export const MachineSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(255),
  hostname: z.string().min(1).max(255),
  pairedAt: z.string().datetime(),
  // Server-computed from whether this machine has an open control-socket
  // connection right now — not a stored column.
  online: z.boolean(),
});

// Pairing is server-arbitrated: the backend mints id/pairedAt, so a client
// only ever submits name+hostname (unlike Create*Schema resources elsewhere,
// where the client mints the id).
export const PairMachineSchema = MachineSchema.pick({ name: true, hostname: true });

export type Machine = z.infer<typeof MachineSchema>;
export type PairMachine = z.infer<typeof PairMachineSchema>;
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @atelier/shared test machine.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/types/machine.ts packages/shared/src/types/machine.test.ts
git commit -m "feat(shared): drop lastSeenAt from Machine — online is control-socket-derived"
```

---

### Task 3: `MachineControlClient` — treat a `1008` close as not-found

**Files:**
- Modify: `apps/desktop/src/lib/MachineControlClient.ts`
- Test: `apps/desktop/src/lib/MachineControlClient.test.ts`

**Interfaces:**
- Consumes: nothing from Tasks 1–2.
- Produces: `MachineControlClient.onNotFound?: () => void` — Task 4 wires this to `useMachine.getState().clearPairing()`.

- [ ] **Step 1: Write the failing test**

In `apps/desktop/src/lib/MachineControlClient.test.ts`, add this test inside the existing `describe("MachineControlClient reconnect", ...)` block (which already has `beforeEach(() => vi.useFakeTimers())` / `afterEach(() => vi.useRealTimers())`), placed after the `"does not reconnect on a 4000 (superseded) close"` test:

```ts
  it("calls onNotFound and does not reconnect on a 1008 (machine not found) close", () => {
    const client = new MachineControlClient();
    client.onNotFound = vi.fn();
    client.connect(MACHINE_ID);
    instances[0].onclose?.({ code: 1008 } as unknown as Event);

    expect(client.onNotFound).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(instances).toHaveLength(1);
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @atelier/desktop test MachineControlClient.test.ts`
Expected: FAIL — `onNotFound` is never called (property doesn't exist yet on the class), and today's `onclose` handler schedules a reconnect for any code other than `4000`.

- [ ] **Step 3: Implement `onNotFound` handling**

In `apps/desktop/src/lib/MachineControlClient.ts`, add the new field next to `onLaunch` (around line 31):

```ts
  onLaunch?: (workspace: Workspace, spawned: SpawnedSession) => void;

  // Set by App.tsx to clear local pairing when the backend no longer
  // recognizes this machine id (e.g. its DB was reset) — mirrors the
  // pre-existing REST-heartbeat 404 detection this replaces.
  onNotFound?: () => void;
```

Then replace the `ws.onclose` handler (currently):

```ts
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      // Code 4000 = superseded by another connection for this machine id
      // (see ws/machine-control.ts) — reconnecting would just re-supersede
      // and thrash forever, so treat it as terminal like a deliberate close.
      if (!this.deliberateClose && (ev as CloseEvent).code !== 4000) this.scheduleReconnect();
    };
```

with:

```ts
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      const code = (ev as CloseEvent).code;
      // Code 1008 = the backend no longer knows this machine id (see
      // ws/machine-control.ts's machineExists check) — reconnecting would
      // just get closed again forever, so surface it instead.
      if (code === 1008) {
        this.onNotFound?.();
        return;
      }
      // Code 4000 = superseded by another connection for this machine id
      // (see ws/machine-control.ts) — reconnecting would just re-supersede
      // and thrash forever, so treat it as terminal like a deliberate close.
      if (!this.deliberateClose && code !== 4000) this.scheduleReconnect();
    };
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @atelier/desktop test MachineControlClient.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/MachineControlClient.ts apps/desktop/src/lib/MachineControlClient.test.ts
git commit -m "feat(desktop): treat a 1008 control-socket close as machine-not-found"
```

---

### Task 4: Desktop — remove the REST heartbeat, wire `onNotFound`, update docs

**Files:**
- Modify: `apps/desktop/src/App.tsx`
- Modify: `apps/desktop/src/App.test.tsx`
- Modify: `apps/desktop/src/lib/backendClient.ts`
- Modify: `apps/desktop/src/lib/backendClient.test.ts`
- Modify: `apps/desktop/src/store/machine.test.ts`
- Modify: `apps/desktop/src/store/machines.test.ts`
- Modify: `apps/desktop/src/components/molecules/WorkspaceRow.test.tsx`
- Modify: `docs/architecture.md`

**Interfaces:**
- Consumes: `MachineControlClient.onNotFound` from Task 3; `Machine` type (no `lastSeenAt`) from Task 2.
- Produces: no more `heartbeat()` on the backend client; no more 30s REST heartbeat timer in `App.tsx`.

- [ ] **Step 1: Write the failing tests in `App.test.tsx`**

Delete the entire `describe("machine heartbeat", ...)` block (the block starting at `describe("machine heartbeat", () => {` and ending at its matching `});`, currently spanning what were lines 826–888).

In the `beforeEach` that resets mocks (the block containing `mockMachine.clearPairing.mockClear().mockResolvedValue(undefined);`), delete this now-orphaned line:

```ts
  mockBackend.client.heartbeat.mockClear().mockResolvedValue(undefined);
```

In the `mockBackend` fixture near the top of the file, remove `heartbeat` from the `client` object:

```ts
const mockBackend = vi.hoisted(() => ({
  load: vi.fn(() => Promise.resolve()),
  online: false,
  url: "http://localhost:3000",
  client: { relayLaunch: vi.fn() },
}));
```

In the `mockControlClient` fixture, add `onNotFound`:

```ts
const mockControlClient = vi.hoisted(() => ({
  connect: vi.fn(),
  close: vi.fn(),
  onLaunch: undefined as undefined | ((workspace: { name: string }, spawned: { sessionId: string }) => void),
  onNotFound: undefined as undefined | (() => void),
}));
```

Then add these two tests inside the existing `describe("machine control socket", ...)` block, right after the `"shows a passive-indicator toast when the control client reports a relay launch"` test:

```ts
  it("clears the stale pairing when the control client reports the machine not found", () => {
    mockBackend.url = "http://myserver:4000";
    mockMachine.machineId = "machine-1";
    renderApp();

    mockControlClient.onNotFound?.();

    expect(mockMachine.clearPairing).toHaveBeenCalledTimes(1);
  });

  it("does not throw if onNotFound fires with no machine ever paired", () => {
    mockBackend.url = "http://myserver:4000";
    mockMachine.machineId = null;
    renderApp();

    expect(() => mockControlClient.onNotFound?.()).not.toThrow();
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test App.test.tsx`
Expected: FAIL — `App.tsx` never sets `machineControlClient.onNotFound`, so the mock's `onNotFound` stays `undefined` and `mockControlClient.onNotFound?.()` is a no-op; `clearPairing` is never called.

- [ ] **Step 3: Remove the heartbeat effect and wire `onNotFound` in `App.tsx`**

Replace this effect (the one containing `loadBackend().then(() => load());` through its `return () => { ... }`):

```ts
  useEffect(() => {
    // Load backend config first so workspaces.load() uses the correct URL
    loadBackend().then(() => load());
    loadSettings();
    loadMachine();
    loadMachines();
    checkAgentAvailability();
    // Warm up highlight.js in the background so first file open is instant
    const t = setTimeout(() => { getHljs().catch(() => {}); }, 1500);
    // Probe backend every 30 s to detect reconnect and sync pending mutations
    const probeInterval = setInterval(() => { probe().catch(() => {}); }, 30_000);
    // Heartbeat every 30 s once paired — best-effort, keeps other machines'
    // "online" view of this one accurate. Read machineId and the backend URL
    // fresh each tick rather than depending on them, so pairing mid-session
    // (or reverting the backend URL to the default) doesn't need a separate
    // effect restart — and doesn't wrongly heartbeat against a URL the user
    // has since pointed away from pairing entirely. A 404 means the backend
    // no longer knows this machine (e.g. its DB was reset) — drop the stale
    // pairing so the dialog reappears instead of heartbeating a 404 forever.
    const heartbeatInterval = setInterval(() => {
      const id = useMachine.getState().machineId;
      if (!id || useBackend.getState().url === DEFAULT_URL) return;
      useBackend.getState().client.heartbeat(id).catch((err: unknown) => {
        if ((err as { status?: number })?.status === 404) {
          useMachine.getState().clearPairing().catch(() => {});
        }
      });
    }, 30_000);
    return () => {
      clearTimeout(t);
      clearInterval(probeInterval);
      clearInterval(heartbeatInterval);
    };
  }, [load, loadSettings, loadBackend, loadMachine, loadMachines, probe, checkAgentAvailability]);
```

with:

```ts
  useEffect(() => {
    // Load backend config first so workspaces.load() uses the correct URL
    loadBackend().then(() => load());
    loadSettings();
    loadMachine();
    loadMachines();
    checkAgentAvailability();
    // Warm up highlight.js in the background so first file open is instant
    const t = setTimeout(() => { getHljs().catch(() => {}); }, 1500);
    // Probe backend every 30 s to detect reconnect and sync pending mutations
    const probeInterval = setInterval(() => { probe().catch(() => {}); }, 30_000);
    return () => {
      clearTimeout(t);
      clearInterval(probeInterval);
    };
  }, [load, loadSettings, loadBackend, loadMachine, loadMachines, probe, checkAgentAvailability]);
```

Then replace the control-socket effect:

```ts
  useEffect(() => {
    if (!machineId || !backendConfigured) return;
    machineControlClient.onLaunch = (workspace) => {
      toast.info("Hosting a remote session", {
        description: `${workspace.name} was launched here on another machine's behalf.`,
      });
    };
    machineControlClient.connect(machineId);
    return () => {
      machineControlClient.onLaunch = undefined;
      machineControlClient.close();
    };
  }, [machineId, backendConfigured]);
```

with:

```ts
  useEffect(() => {
    if (!machineId || !backendConfigured) return;
    machineControlClient.onLaunch = (workspace) => {
      toast.info("Hosting a remote session", {
        description: `${workspace.name} was launched here on another machine's behalf.`,
      });
    };
    // The backend closes the control socket with code 1008 when it no longer
    // recognizes this machine id (e.g. its DB was reset) — drop the stale
    // local pairing so the pairing dialog reappears, mirroring the old
    // REST-heartbeat 404 handling this replaces.
    machineControlClient.onNotFound = () => {
      useMachine.getState().clearPairing().catch(() => {});
    };
    machineControlClient.connect(machineId);
    return () => {
      machineControlClient.onLaunch = undefined;
      machineControlClient.onNotFound = undefined;
      machineControlClient.close();
    };
  }, [machineId, backendConfigured]);
```

Check whether `DEFAULT_URL` and `useBackend` are still referenced elsewhere in `App.tsx` after this edit (both were already imported/used before this change for other purposes, e.g. `backendConfigured`/`mockBackend.url` gating) — do not remove their imports if other code in the file still uses them.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test App.test.tsx`
Expected: PASS

- [ ] **Step 5: Remove `heartbeat()` from `backendClient.ts`**

In `apps/desktop/src/lib/backendClient.ts`, delete this line:

```ts
    heartbeat: (id: string) => req<void>("PATCH", `/machines/${id}/heartbeat`),
```

In `apps/desktop/src/lib/backendClient.test.ts`, delete this entire block:

```ts
  describe("heartbeat()", () => {
    it("calls PATCH /machines/:id/heartbeat", async () => {
      mockFetch.mockResolvedValue(mockResponse(204));

      const client = makeBackendClient(BASE);
      await client.heartbeat("machine-1");

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/machines/machine-1/heartbeat`);
      expect(init.method).toBe("PATCH");
    });

    it("rejects with a 404 status attached when the machine no longer exists", async () => {
      mockFetch.mockResolvedValue(mockResponse(404, { error: "not found" }));

      const client = makeBackendClient(BASE);
      await expect(client.heartbeat("machine-1")).rejects.toMatchObject({ status: 404 });
    });
  });
```

Since `Machine` no longer has `lastSeenAt` (Task 2), also remove it from this file's two machine fixtures:

```ts
        { id: "1", name: "Work laptop", hostname: "darka-laptop", pairedAt: "2024-01-01", lastSeenAt: null, online: false },
```

becomes:

```ts
        { id: "1", name: "Work laptop", hostname: "darka-laptop", pairedAt: "2024-01-01", online: false },
```

and:

```ts
      const machine = { id: "1", name: "Work laptop", hostname: "darka-laptop", pairedAt: "2024-01-01", lastSeenAt: null, online: true };
```

becomes:

```ts
      const machine = { id: "1", name: "Work laptop", hostname: "darka-laptop", pairedAt: "2024-01-01", online: true };
```

- [ ] **Step 6: Clean up remaining `lastSeenAt` fixtures**

In `apps/desktop/src/store/machine.test.ts`, there are two identical `mockPairMachine.mockResolvedValue({...})` fixtures (in `"reads the hostname, pairs via the backend, and persists the result"` and `"rejects and leaves state unpaired when persisting the result fails"`). In both, change:

```ts
    mockPairMachine.mockResolvedValue({
      id: "machine-1",
      name: "Work laptop",
      hostname: "darka-laptop",
      pairedAt: "2024-01-01T00:00:00.000Z",
      lastSeenAt: null,
      online: true,
    });
```

to:

```ts
    mockPairMachine.mockResolvedValue({
      id: "machine-1",
      name: "Work laptop",
      hostname: "darka-laptop",
      pairedAt: "2024-01-01T00:00:00.000Z",
      online: true,
    });
```

In `apps/desktop/src/store/machines.test.ts`, change:

```ts
const MACHINE = {
  id: "machine-1",
  name: "Work laptop",
  hostname: "darka-laptop",
  pairedAt: "2024-01-01T00:00:00.000Z",
  lastSeenAt: null,
  online: true,
};
```

to:

```ts
const MACHINE = {
  id: "machine-1",
  name: "Work laptop",
  hostname: "darka-laptop",
  pairedAt: "2024-01-01T00:00:00.000Z",
  online: true,
};
```

In `apps/desktop/src/components/molecules/WorkspaceRow.test.tsx`, change the inline type:

```ts
  machines: [] as Array<{ id: string; name: string; hostname: string; pairedAt: string; lastSeenAt: string | null; online: boolean }>,
```

to:

```ts
  machines: [] as Array<{ id: string; name: string; hostname: string; pairedAt: string; online: boolean }>,
```

and remove `lastSeenAt: null, ` from each of this file's three fixture objects, e.g.:

```ts
{ id: "other-machine", name: "Homelab", hostname: "homelab", pairedAt: "2024-01-01", lastSeenAt: null, online: true },
```

becomes:

```ts
{ id: "other-machine", name: "Homelab", hostname: "homelab", pairedAt: "2024-01-01", online: true },
```

(apply the same `lastSeenAt: null, ` removal to the `online: false` and `this-machine`/`online: true` variants of this fixture in the same file).

In `apps/desktop/src/App.test.tsx`, change the `mockMachines` inline type:

```ts
  machines: [] as Array<{ id: string; name: string; hostname: string; pairedAt: string; lastSeenAt: string | null; online: boolean }>,
```

to:

```ts
  machines: [] as Array<{ id: string; name: string; hostname: string; pairedAt: string; online: boolean }>,
```

and remove `lastSeenAt: null, ` from each of this file's seven `{ id: "other-machine", name: "Homelab", hostname: "homelab", pairedAt: "2024-01-01", lastSeenAt: null, online: true }` fixture occurrences, e.g.:

```ts
{ id: "other-machine", name: "Homelab", hostname: "homelab", pairedAt: "2024-01-01", lastSeenAt: null, online: true },
```

becomes:

```ts
{ id: "other-machine", name: "Homelab", hostname: "homelab", pairedAt: "2024-01-01", online: true },
```

- [ ] **Step 7: Run the full desktop test suite and typecheck**

Run: `pnpm --filter @atelier/desktop test`
Expected: PASS

Run: `pnpm -r typecheck`
Expected: PASS (no remaining reference to `lastSeenAt`, `heartbeat`, `isRecentlySeen`, or `touchLastSeen` anywhere in `apps/desktop` or `apps/backend`)

- [ ] **Step 8: Update `docs/architecture.md`**

In the backend components table, change:

```
| `routes/machines.ts` | `GET /machines` (with a computed `online` field), `POST /machines` (pairing, server-mints `id`), `PATCH /machines/:id/heartbeat`. See Machine identity below. |
```

to:

```
| `routes/machines.ts` | `GET /machines` (with a computed `online` field), `POST /machines` (pairing, server-mints `id`). See Machine identity below. |
```

Change:

```
| `db/machines.ts` | `machineExists`, `touchLastSeen`, `isRecentlySeen` (interim online heuristic — see below). |
```

to:

```
| `db/machines.ts` | `machineExists`. |
```

In the "Machine identity" section, change this sentence:

> The result persists in the desktop's `config.json` (`store/machine.ts`, alongside `backendUrl`) and a 30s heartbeat (`PATCH /machines/:id/heartbeat`) keeps `lastSeenAt` fresh. `GET /machines` computes an `online` field from `lastSeenAt` recency — an interim heuristic (`isRecentlySeen`, 60s threshold) that a later phase's control-socket presence will supersede.

to:

> The result persists in the desktop's `config.json` (`store/machine.ts`, alongside `backendUrl`). `GET /machines` computes an `online` field directly from the control-socket registry (`isMachineOnline`, below) — no separate heartbeat or timestamp heuristic.

In the paragraph beginning "Each paired machine now also holds a persistent **control socket**", after the existing sentence ending "...a dropped control connection directly gates whether other machines can reach this one.", add:

> If the backend no longer recognizes a machine id (e.g. its DB was reset), it closes that machine's control socket with code `1008`; `MachineControlClient` treats this as terminal (no reconnect) and clears the desktop's local pairing so `MachinePairingDialog` reappears — the same recovery path a REST-heartbeat 404 used to trigger before the heartbeat was removed.

In the "Tray/background support" paragraph, change:

> keeps the app reachable (control socket connected, heartbeat firing) even when its window isn't open

to:

> keeps the app reachable (control socket connected) even when its window isn't open

- [ ] **Step 9: Commit**

```bash
git add apps/desktop/src/App.tsx apps/desktop/src/App.test.tsx apps/desktop/src/lib/backendClient.ts apps/desktop/src/lib/backendClient.test.ts apps/desktop/src/store/machine.test.ts apps/desktop/src/store/machines.test.ts apps/desktop/src/components/molecules/WorkspaceRow.test.tsx docs/architecture.md
git commit -m "feat(desktop): drop the REST heartbeat, clear pairing on a 1008 control-socket close"
```

---

## Final verification

- [ ] Run `pnpm -r typecheck && pnpm -r test` from the repo root and confirm everything is green before opening an MR (per project convention).
- [ ] Run the `code-review:ready-for-review` gate on the branch before opening the MR.
