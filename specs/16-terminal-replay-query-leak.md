# #16 — Stop the scrollback replay from answering historical terminal queries

- **Issue:** [#16](https://github.com/darkanakin41/atelier-ai/issues/16)
- **Status:** implemented (merged in PR #19)
- **Risk tier:** C — spec deviation from the obvious fix is the crux (see "Non-goals"), the
  change reorders stream setup on the reattach path, and the behaviour it corrects had no
  coverage. Parked for approval after review.
- **Touches:** `apps/desktop/src/lib/usePtySession.ts`,
  `apps/desktop/src/lib/usePtySession.test.tsx`, plus the "Switching workspaces" and
  "PTY lifecycle" sections of `docs/architecture.md`.

## Problem

Switching away from a workspace unmounts its panes; switching back mounts a fresh
`Terminal`, and `usePtySession` replays that pane's persisted scrollback into it
(`scrollback_read` → `term.write`, then `pty_attach` to the still-running PTY).

The replayed bytes are the raw historical PTY output, which includes every terminal
*query* the program that ran there emitted — `ESC[6n` (DSR), `ESC[c` (DA1),
`ESC[?Ns$p` (DECRQM), `ESC]10;?`/`ESC]11;?` (colour probes), `ESC[?u` (kitty flags), …

A fresh xterm must answer those, and the answers leave through `term.onData`, which
`usePtySession` forwards to the live PTY. So the running process receives replies to
queries it sent long ago and already had answered: `ESC[<row>;<col>R`, `ESC[?1;2c`,
`ESC[?2026;2$y`, `ESC]10;rgb:…`. At a shell prompt those are echoed as literal text
(`;1R`, `1;2c`, `1016;2$y`, `10;rgb:e5e5/…`), and because they land in the input line
they are persisted into scrollback and re-answered on the next switch — the junk
compounds. See the issue for the captured scrollback proving 354 such batches from two
original queries.

## Scope (in landing order)

1. The replay write completes **before** `usePtySession` subscribes `term.onData` and
   before it calls `pty_attach`/`pty_start`, so replies the parser emits while replaying
   historical bytes have no subscriber and cannot reach the PTY.
2. The existing live path keeps working unchanged: a reply the parser emits for a *live*
   query is still forwarded, including when it fires before `pty_start` resolves (the
   `pendingInput` queue must survive).
3. The mount-time classify seed and the `onFirstOutput` gate keep their current meaning:
   the seed still runs after the replay write, `sawOutput` still flips only on a real
   chunk.

The replay itself stays exactly where it is today in the sequence (top of the mount
effect), so a restored pane still paints its history before anything else.

## Non-goals

- **Closing the replay/attach gap** (bytes emitted between the snapshot and the attach are
  persisted but never displayed, and a cut escape sequence renders as raw text). Owned by
  [#17](https://github.com/darkanakin41/atelier-ai/issues/17); it needs a Rust-side
  high-water mark and a Windows `pnpm check:rust`.
- **The tempting drop-flag fix:** a `replaying` boolean that discards `onData` while the
  replay parses is wrong and must not be used — it also discards the reply to a *live*
  startup query (Claude Code blocks on its startup DSR), which is exactly the hang the
  `pendingInput` queue exists to prevent. Do not resurrect this shape in review
  follow-ups.
- **Scrubbing previously persisted junk** out of existing scrollback files, or stripping
  query sequences from the replayed bytes. The replay is a faithful record; suppressing
  its *replies* is the fix.
- Any `src-tauri` change. This ticket is frontend-only, so the Windows `pnpm check:rust`
  gate does not apply, and touching Rust would make it apply.

## Acceptance criteria (each names its test)

All in `apps/desktop/src/lib/usePtySession.test.tsx`, extending the existing
`local scrollback persistence` describe block and its `makeFakeTerm` fixture.

1. **A reply emitted while the replay is being parsed never reaches the PTY.**
   `does not forward replies the replay parse emits` — scrollback contains `\x1b[6n`, the
   fake term's `write(bytes, cb)` fires `_fireData("\x1b[1;1R")` and then calls `cb`;
   assert `mockTransport.write` was never called with that reply.
2. **The attach/start happens only after the replay has finished parsing.**
   `attaches only after the replay write has been parsed` — hold the fake's `write`
   callback open, assert neither `mockTransport.attach` nor `mockTransport.start` has been
   called, then resolve it and assert they are.
   **Superseded by [#17](17-reattach-replay-boundary.md):** the attach *must* now precede the
   read, because Rust owns the split point and reports it from `pty_attach`. The test is
   replaced by #17's criterion 11 — live chunks are held until the replay has parsed, then
   flushed in order — which preserves this criterion's intent (nothing the live channel
   carries reaches the terminal ahead of the replayed history). Criteria 1, 3, 4 and 5 are
   unaffected, and criterion 1's guarantee (replies emitted while parsing the replay never
   reach the PTY) remains the reason the parse still gates `term.onData`.
3. **A live reply is still forwarded, before `pty_start` resolves.** The existing
   `buffers terminal input emitted before start() resolves and flushes it after` must stay
   green, unmodified.
4. **Replay bytes are still written decoded and in one write, before any live chunk.**
   The existing `replays stored scrollback into the terminal, decoded, before live output`
   keeps its behaviour assertion; only its arity assertion may gain the new completion
   callback (`toHaveBeenNthCalledWith(1, REPLAY_BYTES, expect.any(Function))`, which is
   stricter, not weaker). Revised after implementation: the original "unmodified" wording
   contradicted criterion 1's mandated `term.write(data, cb)` shape, since that recorded
   call now carries a second argument and vitest compares arity exactly.
5. **The mount-time classify seed still observes the replayed screen.**
   `seeds the classifier from the replayed screen` — with a stored scrollback containing
   `BLOCKED_FORM`, the pane emits `blocked` after the replay and before any live chunk.

Fixture note: `makeFakeTerm`'s `write: vi.fn()` must gain a parse-completion model —
`write(bytes, cb)` calling `cb?.()` — plus a per-test hook to fire `_fireData` *before*
`cb` and a way to hold `cb` open. Without that the criteria cannot be expressed; extending
the fixture is in scope, changing the transport/hook mocks is not.

## Public API sketch

`none — internal change`. `usePtySession(id, termRef, options)` keeps its signature and
option names; `PtyTransport` is untouched.

## Test plan

No upstream/reference implementation — this is a local fix, so the plan maps criteria to
tests rather than upstream tests.

| Criterion | Test | Fixture |
| --- | --- | --- |
| 1 | `does not forward replies the replay parse emits` | fake term that fires a reply before `write`'s callback; `scrollback_read` resolving base64 of `\x1b[6n` |
| 2 | `attaches only after the replay write has been parsed` | fake term whose `write` callback is held open by the test |
| 3 | existing `buffers terminal input emitted before start() resolves…` | none beyond the current ones |
| 4 | existing `replays stored scrollback into the terminal, decoded, before live output` | existing `mockInvoke` scrollback routing |
| 5 | `seeds the classifier from the replayed screen` | `_setScreen(BLOCKED_FORM)` driven through the replayed write |

## Verification

From the worktree, narrowest to full:

```sh
pnpm --filter @atelier/desktop exec vitest run src/lib/usePtySession.test.tsx
pnpm typecheck
pnpm --filter @atelier/desktop lint
pnpm test
```

## Risks

- **Ordering change on the spawn path.** A first-spawn pane with a large restored
  scrollback now reaches `pty_start` after the replay has parsed instead of after it was
  issued. Live chunks queue behind the replay in xterm either way, so the visible stream
  order is unchanged; the cost is that a big replay defers the spawn by its parse time.
  If that shows up as a first-paint regression, report it rather than reordering the
  replay back above the status integration (see non-goals).
- **`write` callback availability.** xterm's `write(data, cb)` is the supported
  completion signal; the hook must not depend on `onWriteParsed` ordering instead.
- **Spec revised during implementation.** Criterion 4 originally forbade touching the
  existing replay test at all; the mandated `term.write(data, callback)` shape makes its
  recorded call carry a second argument, so the arity expectation had to admit the
  callback. Behaviour guarantee unchanged, tier unchanged: still C, still parked.
- While this spec was written, the main checkout carried unrelated uncommitted edits to
  `apps/desktop/src/lib/agents.ts` and `docs/architecture.md`; the worktree branches from
  committed `main`, so the docs edit must be re-read before merging to avoid clobbering
  that work.

## Review notes

- **Tier at dispatch:** C. **Tier at review:** C (unchanged — no public API, no manifest,
  but it reorders stream setup on the reattach path, which is the concurrency-flavoured
  ambiguity that reads as C).
- **Outcome:** **merged** — approved by the maintainer, PR [#19](https://github.com/darkanakin41/atelier-ai/pull/19) merged as `aa06a389` after CI (lint, typecheck, 8 unit shards, `rust-check-windows-cross`) went green.
- **Branch / worktree:** `fix/terminal-replay-query-leak` @ `d5ab93dd`, worktree removed and
  branch deleted (local + remote) after the merge.
- **Spec revision mid-flight:** criterion 4's "unmodified" contradicted the mandated
  `term.write(data, cb)` shape (vitest compares call arity). Ruled: the arity expectation
  admits the callback, behaviour assertion untouched. Spec commit `6bb208c6`.
- **Gate:** all criteria met. Red then green evidence in the handoff for criteria 1, 2 and
  5 (criterion 5's test was written as a guard and was green pre-fix, as the plan expected).
  Re-run by the Lead on the branch: `usePtySession.test.tsx` 118/118, `pnpm typecheck`,
  `pnpm --filter @atelier/desktop lint`, full `pnpm test` 420 files / 6526 tests green.
  No `src-tauri` diff, so no Windows `pnpm check:rust`.
- **Diff scope:** `usePtySession.ts` (+19/-1), `usePtySession.test.tsx` (+100), one
  `docs/architecture.md` section pair. Nothing outside the spec.
- **Open question for the approver:** the fix relies on `term.write`'s callback firing;
  if xterm is disposed mid-replay the promise simply never resolves — harmless (cleanup
  has already run and the closure is dropped) but worth a second opinion on the reattach
  path. [#17](https://github.com/darkanakin41/atelier-ai/issues/17) still owns the byte-loss
  half of the original investigation.
