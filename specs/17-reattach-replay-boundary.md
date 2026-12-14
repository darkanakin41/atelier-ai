# #17 — Own the replay/attach split point in Rust

- **Issue:** [#17](https://github.com/darkanakin41/atelier-ai/issues/17)
- **Status:** implemented (merged in PR [#20](https://github.com/darkanakin41/atelier-ai/pull/20))
- **Risk tier:** C — concurrency-flavoured stream-cut atomicity in `src-tauri` plus a reordering
  of the reattach path; it also invalidates #16's criterion 2, and it needs the Windows
  `pnpm check:rust` gate that this Linux host cannot run.
- **Touches:** `apps/desktop/src-tauri/src/commands/pty.rs`,
  `apps/desktop/src-tauri/src/commands/scrollback.rs`, `apps/desktop/src/lib/SessionManager.ts`
  (+ its test), `apps/desktop/src/lib/usePtySession.ts` (+ its test),
  the "PTY lifecycle" steps 4/6 and "Switching workspaces" of `docs/architecture.md`, and a
  superseded note on #16's criterion 2.

## Problem

A backgrounded pane's persisted scrollback is replayed as a snapshot and only then is a
channel attached to the live PTY (`pty_attach`). Every chunk the PTY emits inside that window
is appended to the scrollback file by the reader thread but reaches neither the terminal nor a
later replay, so a reattached pane comes back with a hole in its byte stream — a torn TUI frame,
and a cut escape sequence rendered as raw text.

Reading the snapshot later only shrinks the window. Attaching first inverts the bug into
duplication instead, because the reader thread appends a chunk to the file *before* it sends
that chunk over the channel: the chunk is then both inside the snapshot and on the new channel.

The split point must be owned by Rust, atomically with the channel swap.

## Scope (in landing order)

1. **The reader thread publishes its scrollback position with each chunk.** `append_bytes_blocking`
   returns the *absolute* end offset of the chunk it just persisted (`dropped + len`, see 3).
   The reader stores that offset and sends the chunk under **one** lock on the session's sink,
   so the channel and the published offset can never be observed half-updated:
   `PtySession.channel` becomes `Arc<Mutex<Sink>>` where `Sink { channel, scrollback_end: Option<u64> }`.
   A failed append publishes nothing (the previous offset stands, and the chunk is not in the
   file, so it must not be treated as replayed).
2. **`pty_attach` returns the mark.** It reports `Option<u64>`: the published offset at the exact
   moment it swapped the channel, and `None` **only** when no live session exists for `id` —
   that `None` is what makes the hook fall through to `pty_start`, so it must never also mean
   "attached but nothing to replay" (that would spawn a duplicate child). `pty_start` therefore
   seeds the published offset with the scrollback file's current size (0 when the file does not
   exist) so a live session that has not emitted a chunk yet reports a mark, and a live session
   with no scrollback id at all reports `Some(0)`.
3. **`scrollback_read` accepts an optional `upTo`.** `ScrollbackWriter` gains `dropped` — the
   number of bytes the ring-buffer trim has removed from the front since the writer opened — and
   `absolute_end() == dropped + len`. A limited read returns only the bytes still on disk at or
   below `upTo` (i.e. `file[..min(len, up_to - dropped)]`, empty when `up_to <= dropped`). No
   limit keeps today's "the whole file" behaviour.
4. **The hook replays exactly that prefix.** `PtyTransport.attach` resolves `number | null`.
   `usePtySession` calls `pty_attach` **first**, and:
   - live session (`number`): replay `scrollback_read(id, { upTo: mark })`, then treat everything
     the channel delivered afterwards as live;
   - no live session (`null`): replay the whole file as today, then `pty_start`.

   Live chunks that arrive while the replay is in flight are **held in order** (not dropped, not
   written) and flushed once the replay's parse completes — xterm ordering, so the visible stream
   is `prefix ++ held ++ live` with no hole and no duplicate.
5. **The two guarantees of #16 survive unchanged in substance.** `term.onData` is still subscribed
   only *after* the replay's `term.write(bytes, cb)` callback fires, so replies the replay parse
   emits still go nowhere; `sawOutput` still flips only on a real chunk, and the mount-time
   classify seed still reads the replayed screen.

## Non-goals

- **A forced repaint on reattach** (`ESC[H ESC[2J`, resize-driven redraw). Decided against: the
  replayed prefix covers the entire history up to the attach point and the delivered tail is its
  contiguous continuation, so the reconstructed screen is the stream's own screen. A repaint would
  additionally break scroll position for no gain.
- **A frontend "replaying" drop-flag**, for the reason #16 records: it would swallow the reply to a
  live startup query (Claude blocks on its initial DSR).
- Scrubbing historical junk out of scrollback files; stripping query sequences from the replay.
- Recovering bytes the ring-buffer trim has already dropped, or changing the 2 MiB cap.
- Any new command, event, or persisted state. `pty_attach`'s return value and `scrollback_read`'s
  optional argument are the whole surface.
- Multi-byte/wide-char handling: the split is byte-exact and the tail continues whatever the prefix
  cut mid-sequence, exactly like an uninterrupted read.

## Acceptance criteria (each names its test)

Rust, `apps/desktop/src-tauri/src/commands/pty.rs` (unit, no real PTY — plain stand-ins for the
sink value, as the existing tests already do):

1. **attach reports the mark published by the last sent chunk.** `attach_reports_the_end_published_with_the_last_chunk` — publish chunk A at 5, attach, assert the swap reported `Some(5)` and that A went to the old channel.
2. **a chunk appended but not yet published is not in the reported prefix.** `attach_between_append_and_publish_leaves_the_chunk_to_the_new_channel` — publish A at 5, then append+attach at B, then publish+send B at 10; assert the reported mark is 5 and B was sent to the *new* channel, so B is delivered live and not replayed.
3. **attach reports none when there is no live session.** the existing `attach_swaps_on_live_id_then_reports_missing_after_self_reap` must keep passing with the new return type (swap result `Option<u64>`).
   **A live session without a scrollback id still reports a mark (`Some(0)`)**, never none —
   `a_live_session_without_a_scrollback_id_still_reports_a_mark`.
4. **nothing is ever both replayed and delivered.** `every_chunk_is_replayed_or_delivered_but_never_both` — drive the publish/send helper and the swap helper through all three interleavings (swap between chunks, swap between a publish and its send, swap during a send) and assert the partition is exact.

Rust, `apps/desktop/src-tauri/src/commands/scrollback.rs`:

5. **append reports the absolute end offset.** `append_reports_the_absolute_end_offset` — appending `b"hello "` then `b"world"` reports 6 then 11.
6. **a limited read returns exactly the prefix.** `read_blocking_at_returns_only_the_prefix_at_or_below_the_limit` — 11 bytes appended, limit 6, reads `b"hello "`; limit absent reads all 11.
7. **a trim keeps offsets absolute.** `read_blocking_at_subtracts_the_dropped_front_from_the_limit` — fill past `MAX_SCROLLBACK_BYTES + TRIM_SLACK_BYTES`, append one byte, read with `upTo = absolute_end()`: the result is the surviving suffix (file length), not garbage and not truncated further; `upTo <= dropped` reads empty.
8. **the start-time hint is the file's size or zero.** `scrollback_len_hint_reports_the_file_size_or_zero` — absent file → 0; after appends, the flushed size.
   Test 3's second half (`a_live_session_without_a_scrollback_id_still_reports_a_mark`) lives in
   `pty.rs` and exercises the pure seeding helper, not `pty_start` itself.

Frontend, `apps/desktop/src/lib/SessionManager.test.ts`:

9. **the transport surfaces the mark.** `attach resolves the scrollback mark pty_attach returned` — `invoke("pty_attach")` resolving `3` makes `attach` resolve `3`; resolving `null` makes it resolve `null`.

Frontend, `apps/desktop/src/lib/usePtySession.test.tsx` (extending the existing
`local scrollback persistence` block and its `makeFakeTerm` fixture):

10. **the reattach replays only the prefix Rust reported.** `replays only the prefix pty_attach reported` — `attach` resolves `3` and the fake scrollback holds 5 bytes; assert `invoke("scrollback_read", { id: "sb-1", upTo: 3 })` and that the decoded replay is the first thing written to the terminal.
11. **live bytes that arrive before the replay has parsed are held, then flushed in order.** `holds live chunks until the replay has parsed, then flushes them in order` — attach resolves a mark, `_holdWrites()`, fire two channel chunks, assert neither reached `term.write`, release, assert write order `replay, chunk1, chunk2`.
12. **the replayed prefix's own replies still never reach the PTY on the reattach path.** `does not forward replies the replay parse emits on a reattach` — attach resolves a mark, the replayed bytes contain `\x1b[6n`, the fake term answers during the parse, assert `mockTransport.write` never received the reply, and that a *later* live reply still does.
13. **a mount with no live session still replays everything before `pty_start`.** `falls back to a full replay when attach reports no live session` — `attach` resolves `null`; assert `scrollback_read` was called **without** `upTo`, the replay precedes `start`, and `start` happens.
14. **the reattach's classify seed still reads the replayed screen.** `seeds the classifier from the replayed screen on a reattach` — attach resolves a mark, the replay parses `BLOCKED_FORM`, advance the debounce, assert `blocked`, with a held live chunk proved not to have reached the terminal first.
15. **the existing #16 tests keep their meaning.** `does not forward replies the replay parse emits`, `replays stored scrollback into the terminal, decoded, before live output`, `seeds the classifier from the replayed screen` and the `pendingInput` test stay green; only #16's `attaches only after the replay write has been parsed` is **replaced** (see below).

Frontend, #16's `attaches only after the replay write has been parsed` — **superseded, not
deleted**: it asserts `attach` has not been called while the replay parse is held open, which
this ticket inverts by design. Replace it with `holds live chunks until the replay has parsed,
then flushes them in order` (criterion 11), whose intent is the same — nothing the live channel
carries reaches the terminal before the replayed history has parsed — and record the change as
a superseded note in `specs/16-terminal-replay-query-leak.md`.

## Public API sketch

```rust
// pty.rs
struct Sink { channel: Channel<InvokeResponseBody>, scrollback_end: Option<u64> }

#[tauri::command]
pub fn pty_attach(state: State<'_, PtyMap>, id: String, on_data: Channel<InvokeResponseBody>)
    -> Result<Option<u64>, String>; // None strictly = no live session for `id`

// scrollback.rs
pub fn append_bytes_blocking(app: &AppHandle, locks: &ScrollbackLocks, id: &str, bytes: &[u8])
    -> Result<u64, AppError>;

#[tauri::command]
pub async fn scrollback_read(app: AppHandle, locks: State<'_, ScrollbackLocks>, id: String,
    up_to: Option<u64>) -> Result<String, AppError>;
```

```ts
// SessionManager.ts — PtyTransport
attach(id: string, onData: (bytes: Uint8Array) => void): Promise<number | null>;
```

`usePtySession(id, termRef, options)` keeps its signature and every option name. No new Tauri
command, event, capability, dependency, or manifest change.

## Test plan

No upstream/reference implementation; criteria map to local tests directly.

| Criterion | Test | Fixture |
| --- | --- | --- |
| 1, 2, 4 | `pty.rs` sink tests above | `Sink<Vec<u8>>` stand-in, `Vec<Vec<u8>>` as the "channel" |
| 3 | existing `attach_swaps_on_live_id_then_reports_missing_after_self_reap` | existing `Cell<u64>` stand-in |
| 5, 6, 7, 8 | `scrollback.rs` tests above | scratch files under `std::env::temp_dir()` like the existing ones |
| 9 | `SessionManager.test.ts` attach block | existing channel mock |
| 10–15 | `usePtySession.test.tsx` | existing `makeFakeTerm` (`_holdWrites`/`_releaseWrites`/`_onParse`/`_fireData`/`_setScreen`) and `readReturns`; the attach mock must resolve a number |

## Verification

From the worktree, narrowest to full:

```sh
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --lib commands::scrollback commands::pty
pnpm --filter @atelier/desktop exec vitest run src/lib/usePtySession.test.tsx src/lib/SessionManager.test.ts
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets
pnpm typecheck
pnpm --filter @atelier/desktop lint
pnpm test
```

If the local Rust toolchain cannot build the crate (missing system WebKitGTK/GTK dev packages),
use `make rust` (containerised) instead and say so in the handoff — do not skip the Rust tests.

**Not runnable on this host:** `pnpm check:rust` on Windows. It is required before merge
(`docs/development.md`), stays unmet at review, and is the main reason this ticket is parked.

## Risks

- **Lock ordering.** The reader must take the scrollback lock first and release it before taking
  the sink lock (publish + send inside the sink lock); `pty_attach` takes `PtyMap` then the sink
  lock and touches no scrollback lock; `close_session_detached` drops the session off-lock as
  today. Never take a scrollback lock while holding the sink lock. `Channel::send` under the sink
  lock is already today's behaviour, so a slow channel can still stall the reader — unchanged.
- **The sink lock is now held across the publish.** That is the point (that is what makes the swap
  atomic), but it widens the critical section by one atomic store; keep the store inside the same
  guard as the send and nothing else.
- **`pty_attach` moves earlier in the effect.** A fresh mount now pays one extra IPC round trip
  before it can read (and before its first paint), and a reattach attaches before
  `ensure_status_integration`/`sessionTitleTransport.start`. That is deliberate — the whole
  ordering problem disappears if the mark is known before the read — but if it shows up as a
  first-paint regression, report it rather than reverting the order.
- **Held live chunks and `sawOutput`.** Held chunks are delivered through the normal `onData`
  path once the replay has parsed, so `onFirstOutput`/`sawOutput`/classify/dev-server side
  effects fire on delivery, not on arrival. Do not run them twice.
- **Trim between attach and read.** Handled by `dropped`; a `scrollback_clear` in that same window
  makes the read empty and the replay a no-op. Both are accepted (the byte cap is already lossy).
- **Windows gate.** Nothing in this change is `#[cfg(windows)]`-specific, but `pty.rs`/`scrollback.rs`
  are compiled for MSVC only on Windows; `make rust-windows` is a backstop, not the gate.
- **Spec revised during implementation.** The first draft of criterion 2 let `pty_attach` return
  `None` for "no scrollback id" as well as "no live session". Since the hook reads `None` as
  "fall through to `pty_start`", that would spawn a duplicate child for an attached session
  without persistence. Ruled: `None` means no live session only; a live session without a
  scrollback id reports `Some(0)` and gained its own test (criterion 3).
- **Note (unfixed, out of scope):** the shared full `cargo test --lib` run reports 3 failures in
  untouched modules (`file_watch`, `git_graph`, an `ssh` error-string assertion). They are
  pre-existing on `main` and not caused by this change; see the review notes.

## Review notes

- **Tier at dispatch:** C. **Tier at review:** C (unchanged — concurrency-flavoured atomicity in
  `src-tauri`, a new public shape for `pty_attach`/`scrollback_read`/`PtyTransport.attach`, and a
  reordering of the reattach path).
- **Outcome:** **merged** — approved by the maintainer, PR [#20](https://github.com/darkanakin41/atelier-ai/pull/20)
  merged as `bc94284f` (branch `fix/reattach-replay-boundary` @ `c4da2457`, `origin/main` merged in
  first) after CI went green: lint, typecheck, 8 unit shards, `unit-shared`,
  `rust-check-windows-cross`. Worktree removed and branch deleted (local + remote).
- **Windows gate:** `pnpm check:rust` on a native Windows host was **not** run — the dev host is
  Linux. The merge proceeded on the maintainer's explicit go-ahead with CI's
  `rust-check-windows-cross` (pass, 4m46s) as the only Windows-side backstop, per the PR note. If
  a native MSVC-only break surfaces later, this commit is the one to look at.
- **All 15 criteria met**, with red-then-green evidence in the handoff for 1–11 and 14; criteria 12
  and 13 pin behaviour the old flow already had (12's non-vacuity was shown by mutating
  `term.onData` above the replay, which fails it). Rust: `commands::scrollback` 24/24,
  `commands::pty` 10/10. Frontend: `usePtySession.test.tsx` + `SessionManager.test.ts` 150/150.
- **Gate run by the Lead on the branch:** `pnpm typecheck` clean, `pnpm --filter @atelier/desktop
  lint` clean, `pnpm test` 420 files / 6533 tests green, `cargo check --all-targets` clean (1
  pre-existing `ssh.rs` unused-mut warning). Full `cargo test --lib`: 1094 passed, 3 failed —
  `commands::file_watch::…`, `commands::git_graph::local_graph_reports_parents_and_branch_ref_for_a_merge`
  (`reference 'refs/heads/master' not found`: this checkout's default branch is `main`) and
  `commands::ssh::parse_remote_ls_output_ssh_auth_failure…` — all in untouched modules and
  environment-dependent, i.e. pre-existing on `main`.
- **Gate item outstanding at merge:** `pnpm check:rust` on Windows (`docs/development.md` pre-merge
  check; the branch touches `apps/desktop/src-tauri/`). Not runnable from this Linux host; CI's
  cross-check passed instead — see "Windows gate" above.
- **Diff scope:** `pty.rs` (+228/−35), `scrollback.rs` (+166/−14), `usePtySession.ts` (+74/−44),
  `usePtySession.test.tsx` (+112/−15), `SessionManager.ts` (+7/−5), `SessionManager.test.ts`
  (+15/−6), `docs/architecture.md` (+4/−4). Nothing outside the spec; no manifest, dependency,
  capability or lint-config change.
- **Review round:** the first handoff conflated `None` = "no live session" with "live session
  without a scrollback id", which would have spawned a duplicate child; sent back once, fixed and
  covered by criterion 3's second test. No other findings.
- **What the approver signed off on:** (1) the atomic publish+swap design (`Sink` behind one
  mutex, reader appends outside it, `pty_attach` reads the mark and swaps under it); (2)
  `pty_attach` moving ahead of `ensure_status_integration`/the title watch on every mount; (3) no
  forced repaint on reattach (the prefix + live tail is contiguous); (4) merging on the CI
  cross-check in place of a native Windows `pnpm check:rust`.
