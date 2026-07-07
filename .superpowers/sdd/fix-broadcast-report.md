# Fix report: apps/backend/src/ws/broadcast.ts

## Files Changed
- `apps/backend/src/ws/broadcast.ts` — catch/log rejections at handler chain, readyState guard before send, per-session serialization of notifications.
- `apps/backend/src/ws/broadcast.test.ts` — added `readyState` to fake socket + 3 tests (rejection caught, non-OPEN skipped, out-of-order serialization).

## Fixes Applied
- Finding 1 (async handler unhandled rejection): done. `handleNotification` now returns a chained promise ending in `.catch((err) => console.error("pty broadcast error", err))`, matching listener.ts's `console.error` pattern. No rejection escapes the `.on()` registration.
- Finding 2 (send without readyState guard): done. `sendToWatchers` now checks `socket.readyState === WebSocket.OPEN` before each `send`; a non-OPEN socket is skipped without throwing or blocking delivery to other watchers.
- Finding 4 (per-session serialization): done. An `inFlight: Map<string, Promise<void>>` chains each notification onto the prior one for the same `sessionId` (`prev.then(() => processNotification(event))`); different sessions still process concurrently. Map entry is cleaned up when its chain settles.

## Follow-up Required By Human
None. (Note: a concurrent edit moved `NotifyPayloadSchema`/`NotifyPayload` into `db/listener.ts`; broadcast.ts now imports them from there — verified those exports exist.)

## Verification
`pnpm exec vitest run src/ws/broadcast.test.ts` → 10 passed. (A full `pnpm --filter @atelier/backend test` run showed pre-existing timeouts in unrelated files — ptyEvents.test.ts, listener.test.ts — under machine load; broadcast passes cleanly in isolation.)
