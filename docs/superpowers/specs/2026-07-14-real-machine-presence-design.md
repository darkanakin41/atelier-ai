# Real machine presence via the control-socket registry

## Problem

`GET /machines` and `POST /machines` (`apps/backend/src/routes/machines.ts`)
report a machine's `online` field via `isRecentlySeen(lastSeenAt)`
(`apps/backend/src/db/machines.ts`) — a 60-second window since the last
`PATCH /machines/:id/heartbeat`, which the desktop client calls every 30 s
(`apps/desktop/src/App.tsx`'s `heartbeatInterval` effect). The comment on
`isRecentlySeen` already calls this out as interim:

> Interim online heuristic until the control-socket registry (a later
> phase) becomes the source of truth.

That later phase already exists: `apps/backend/src/ws/machine-control.ts`
maintains a 1:1 `Map<machineId, WebSocket>` (`controlSockets`) and exports
`isMachineOnline(machineId)`, backed by a live socket that
`MachineControlClient` (`apps/desktop/src/lib/MachineControlClient.ts`)
opens on pairing and reconnects with backoff on drop. The REST heartbeat is
now a fully redundant, coarser-grained liveness signal running alongside it.

One thing the REST heartbeat also does today: a 404 from
`PATCH /machines/:id/heartbeat` means the backend's DB no longer has this
machine (e.g. a DB reset), so the client clears its local pairing and
re-shows the pairing dialog. Removing the heartbeat removes this detection
path too, so it needs a replacement (see below).

`lastSeenAt` is not rendered anywhere in the desktop UI today (verified —
only feeds `isRecentlySeen`), so dropping it loses no user-visible
information.

## Backend changes

- `routes/machines.ts`: `GET /machines` and `POST /machines` compute
  `online` via `isMachineOnline(machine.id)` (from `ws/machine-control.ts`)
  instead of `isRecentlySeen(row.lastSeenAt)`.
- Delete `isRecentlySeen`, `touchLastSeen`, and the
  `PATCH /machines/:id/heartbeat` route entirely.
- Drop the `lastSeenAt` column from the `machines` table
  (`db/schema.ts` + a drizzle migration). Remove the `lastSeenAt: new Date()`
  initializer from `POST /machines`.

## Stale-pairing replacement

`ws/machine-control.ts` already closes the control socket with code
`1008 "machine not found"` when `machineExists(machineId)` fails. Today
`MachineControlClient` only special-cases close code `4000` (superseded);
every other code — including `1008` — triggers the reconnect-with-backoff
loop, which would hammer a machine id the backend has already disowned.

`MachineControlClient` changes:
- Treat close code `1008` as terminal, same as `4000` — no reconnect.
- Add an `onNotFound?: () => void` callback (parallel to the existing
  `onLaunch`), invoked when a `1008` close is observed.

`App.tsx` changes:
- Wire `machineControlClient.onNotFound = () => useMachine.getState().clearPairing()`
  alongside the existing `onLaunch` wiring, replacing the REST-404
  detection that lived in the heartbeat interval.
- Remove the `heartbeatInterval` effect entirely (the `setInterval` calling
  `client.heartbeat(id)`, including its 404-handling `catch`).

## Frontend client changes

- `backendClient.ts`: remove the `heartbeat()` method.
- `PairMachineSchema` / machine store: no change needed beyond what's
  covered above — pairing itself doesn't touch `lastSeenAt`.

## Docs

- `docs/architecture.md`: update the machine-identity section to remove
  references to the heartbeat-based online heuristic and describe
  `isMachineOnline` (control-socket registry) as the sole source of truth.

## Testing

- `machines.test.ts` (backend): mock the control-socket registry (or import
  `isMachineOnline` directly) and assert `online` reflects socket presence,
  not a timestamp window.
- `MachineControlClient.test.ts`: new case — a close event with code `1008`
  invokes `onNotFound` and does not schedule a reconnect (assert no new
  `WebSocket` construction after advancing timers past the backoff delay).
- `App.test.tsx`: remove assertions tied to the heartbeat interval; add
  coverage that a `1008` control-socket close triggers `clearPairing()`.
- `machine-control.test.ts` (backend): no behavioral change to the close
  path, existing coverage should still hold — confirm rather than modify.

## Out of scope

- No change to the no-auth baseline noted in `ws/machine-control.ts`
  (`machineExists(id)` as the only gate on opening a control socket) — that
  limitation is independent of how `online` is computed and is explicitly
  deferred to a future auth layer per the existing comment.
- No "last seen X ago" display — `lastSeenAt` is removed, not replaced with
  an equivalent; nothing in the current UI shows it.
- No changes to `sendCommand`/`awaitLaunchAck`/launch-relay behavior.
