# Usage tab — per-account Claude usage across machines — design

**Date:** 2026-06-02
**Status:** Approved, pre-implementation
**Scope:** Atelier 1.x, local desktop app only (no backend)

## Goal

Add a **Usage** tab to Settings that shows Claude Code usage per account,
deduplicated by email (one account may be logged in on several machines), with a
selectable time window. Builds directly on the Machines tab: same hosts (local +
`~/.ssh/config`), same account identity (`oauthAccount.emailAddress`).

## Why not `/usage` / `/stats` / the stats cache

`/usage` and `/stats` are interactive TUI views with no headless/JSON mode. Their
historical data is cached in `~/.claude/stats-cache.json`, but:

- The cache can be **days stale** and there is **no documented way to recompute
  it headlessly** (verified: `claude -p "/stats"` does not refresh it; no CLI
  flag/subcommand exists).
- Per-day rows carry only a **lumped** token total per model (no input/output/
  cache split), so windowed cost would be inaccurate.

The only guaranteed-fresh, full-fidelity source is the transcripts themselves:
`~/.claude/projects/**/*.jsonl`. Each assistant message line carries
`timestamp`, `message.model`, `message.usage.{input_tokens, output_tokens,
cache_read_input_tokens, cache_creation_input_tokens}`, and `sessionId`.

## Metrics (per account, per window)

- **Token totals** by type: input / output / cache-read / cache-creation, and a
  grand total.
- **Estimated cost (USD)** from a bundled per-model price table. Accurate here
  because we keep the per-type split. Unknown models: tokens counted, cost
  excluded with an indicator. Labeled "est." (and meaningless on flat-rate Max
  plans, which is called out).
- **Session and message counts** (distinct `sessionId`; assistant messages).
- **Per-model breakdown** of all of the above (Opus / Sonnet / Haiku / …).

## Time window

Selectable: **Today / 7d / 30d / All**. Because the cache holds full per-file
day-buckets (see Caching), the switcher is a **pure client-side filter** over
already-fetched data — switching windows never triggers a network round-trip.

## Architecture

**One Rust per-file parser + a persisted per-file cache.** No Node, no second
parser — reuses the `cat` + `serde_json` pattern from account detection. The cache
is the core efficiency mechanism: transcripts are append-then-immutable per
session, so a `(size, mtime)` fingerprint tells us exactly which files changed,
and we transfer/parse only those.

### Data model (Rust, `apps/desktop/src-tauri/src/commands/usage.rs`)

```rust
struct UsageTotals {          // serde camelCase
    input_tokens: u64,
    output_tokens: u64,
    cache_read_tokens: u64,
    cache_creation_tokens: u64,
    messages: u64,
}

struct DayModel {             // one bucket within a file
    date: String,             // "YYYY-MM-DD" (UTC, from the message timestamp)
    model: String,
    totals: UsageTotals,
    session_ids: Vec<String>,
}

struct FileStats {            // cached per transcript file
    size: u64,
    mtime: String,            // fingerprint (raw mtime token; remote %T@, local nanos)
    days: Vec<DayModel>,
}

struct UsageStats {           // returned to the frontend
    days: Vec<DayModel>,      // merged across all in-scope files
}
```

### Pure functions

- `parse_file<R: BufRead>(reader: R) -> Vec<DayModel>` — streaming: read line by
  line, `serde_json::from_str::<Value>`, skip lines without `message.usage`,
  extract fields, accumulate into a `HashMap<(date, model), (UsageTotals,
  HashSet<sessionId>)>`, emit buckets. Robust to pretty-printed lines.
- `merge(files: &[FileStats]) -> UsageStats` — sum `days` across files (re-bucket
  by `(date, model)`, union `session_ids`).

### Caching (`app_data_dir/usage-cache.json`)

```jsonc
{ "<host|local>": { "<file path>": FileStats } }
```

Held in a Tauri-managed `Mutex<…>`, loaded once on first use, persisted after each
update. The refresh algorithm (shared by local and remote):

1. **Enumerate** files + fingerprints. Local: walk `~/.claude/projects` with
   `fs::metadata`. Remote: `ssh -C host 'find ~/.claude/projects -name "*.jsonl"
   -printf "%p\t%s\t%T@\n"'` — metadata only, a few KB regardless of history size.
2. **Diff** against the host's cache: a file is *stale* if new or its `(size,
   mtime)` differs.
3. **Fetch + parse** only stale files. Local: read each. Remote: `ssh -C host
   'cat <stale files…>'` piped into `parse_file` (streaming). Update those cache
   entries; drop entries for files no longer listed.
4. **Persist** the cache, then `merge` all current entries → `UsageStats`.

Result: a full transfer happens **once** (cold cache); afterwards only the active
session file(s) move — typically a few KB per refresh.

### Tauri commands (registered in `lib.rs`)

- `read_local_usage() -> Result<UsageStats, String>`
- `read_remote_usage(host: String) -> Result<UsageStats, String>` —
  `spawn_blocking`, `ConnectTimeout=5`, `StrictHostKeyChecking=accept-new`;
  non-zero ssh exit → `Err(stderr)`.

No `window` parameter — the command returns all-history day-buckets; the frontend
filters by window.

### Shared pricing (`apps/desktop/src/lib/modelPricing.ts`)

`MODEL_PRICES: Record<string, { input, output, cacheRead, cacheCreation }>` in USD
per million tokens for known Claude models. `costFor(model, totals)` → USD or
`null` if unpriced.

### Frontend (`apps/desktop/src/`)

- `lib/usage.ts` — types mirroring the Rust structs; `invoke` wrappers
  `readLocalUsage()` / `readRemoteUsage(host)`; pure helpers `filterDays(days,
  window)`, `sumTotals(days)`, `byModel(days)`, `distinctSessions(days)`,
  `costForDays(days)`.
- `organisms/UsageTab.tsx` — owns local state: a window switcher; on mount /
  refresh, resolve hosts (`read_ssh_hosts`) + each machine's account (reuse
  `readLocalAccount` / `readRemoteAccount`) and usage (`read*Usage`)
  **concurrently** (like Machines). Joins usage→email, groups by email, renders.
- `molecules/UsageAccountCard.tsx` — one account (email): cost (est.), total
  tokens, sessions + messages, expandable per-model breakdown.
- New tab wired into `SettingsScreen` (`general` / `machines` / `usage`).

## Attribution

Each machine's transcript usage is credited to that machine's **currently
logged-in** email. Same email across machines is **summed**. A machine that is not
logged in (or whose account errored) contributes to an **"Unattributed"** bucket.
(Consequence: historical usage from a previously logged-in account on a machine
counts toward its current account — accepted.)

## States & errors

- Per machine, usage resolves independently (pending → resolved/error), like
  Machines — a slow/dead host never blocks the tab. Cold-cache machines show a
  loading state during the one-time full fetch.
- Host unreachable → that machine's usage shows an error chip; its account row is
  still shown via the Machines join if available.
- No transcripts / empty → zeroes, not an error.

## Testing

- **Rust:** `parse_file` over in-memory fixtures (multi-day, multi-model, per-type
  sums, distinct sessions, lines without usage skipped, pretty-printed tolerated,
  empty → empty); `merge` (cross-file re-bucketing + session union); cache diff
  (unchanged fingerprint → not stale; changed size or mtime → stale; missing file
  → evicted). The cache-diff logic is factored into a pure function taking
  `(listing, cache)` so it is testable without IO.
- **TS:** `modelPricing` (known/unknown/zero); `usage` helpers (window
  derivation, sumTotals, byModel, distinctSessions, cost); email-dedup across
  machines (same email summed; logged-out → Unattributed).
- **Components:** `UsageAccountCard` render (cost/tokens/sessions, expand →
  per-model); `UsageTab` with mocked `invoke` (pending→resolved, window switch
  derives client-side, two machines same email summed).

## Out of scope

- Backend persistence / historical storage (2.0.0+).
- Live subscription quota/limit (`/usage`'s % view) — not available headlessly.
- Auto-refresh; refresh is manual (button), like Machines.
- Cache eviction policy beyond "drop entries for files no longer present" — the
  distilled per-file stats are small; full pruning is unnecessary for v1.

## Addendum — `/usage`-style presentation (2026-06-02, post-MR-!25 feedback)

Approved restyle of the per-account presentation to resemble Claude Code's
`/usage` output (its *visual style* only — the live quota/limit gauges it shows
have no headless data source, so we drive the look with our historical data).

- **Default window:** `Today` (was `30d`).
- **Always-visible per-model rows** (drop the click-to-expand) — `/usage` shows
  everything on one screen.
- Each account renders as a block: header (email + total est. cost), then one
  **proportion bar per model**, sorted by tokens descending, then a
  `N sessions · M messages` footer.
- **Bar = share of that account's total tokens** (`model tokens ÷ account total
  tokens`). Styling mirrors the `claude-cube` analytics look the user referenced:
  gradient + glow horizontal bars, model colors from a shared `MODEL_COLORS`
  palette (`modelColor` in `modelPricing.ts`). Each row shows the bar, formatted
  tokens, est. cost (`—` if unpriced), and the percentage. Footer adds a
  `% cache` stat (`cacheHitRate`).
- New molecule `UsageModelBar` (one model row + bar); `UsageAccountCard` composes
  the header + rows + footer.
- **Loading fix (was: endless "Loading usage…").** `UsageTab` previously used a
  `Promise.all` barrier, so one slow/cold/hung SSH host blocked the entire tab.
  Rewritten to resolve **each machine independently** (like the Machines tab):
  the local machine renders immediately; remotes fill in as they complete; a
  per-machine pending/error state replaces the blocking full-tab spinner.
  `claude-cube` avoids this entirely by being local-only — our multi-machine
  case must not block on the slowest host.

Mockup:

```
 pierre@chiliz.com                              $12.34 est.
   Opus    ████████████████░░░░   8.2M   $9.10   62%
   Sonnet  ███████░░░░░░░░░░░░░░   3.1M   $2.90   23%
   Haiku   ██░░░░░░░░░░░░░░░░░░░   1.9M   $0.34   15%
   12 sessions · 340 messages
```

## Note (carried over, not part of this change)

Project `CLAUDE.md` still claims `src/components/ui/` was fully migrated to atoms;
it is not. Worth reconciling separately.
