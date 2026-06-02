# Machine ↔ Claude account detection — design

**Date:** 2026-06-02
**Status:** Approved, pre-implementation
**Scope:** Atelier 1.x, local desktop app only (no backend, no persistence)

## Goal

Add a **Machines** section to Settings that lists every machine reachable
from this one — the local machine plus every host in `~/.ssh/config` — and
for each shows which Claude account is logged in. Surface clear indicators
when Claude Code is not installed or the host is unreachable. Styled after
the skills drawer list.

## Detection model

The logged-in Claude account lives in `~/.claude.json` under `oauthAccount`:
`emailAddress`, `organizationName`, `displayName`. No `claude` CLI call is
needed to read identity — only to confirm the binary is installed.

Each machine resolves to one of four states:

| State | Meaning | Indicator |
| --- | --- | --- |
| `ok` | Claude installed and logged in | green dot + email / org / display name |
| `not_logged_in` | Claude installed, no `oauthAccount.emailAddress` | amber dot + "Not logged in" |
| `not_installed` | `claude` not on PATH | neutral dot + "Claude Code not installed" |
| `error` | SSH/connection failed | red dot + "Connection failed" + error tooltip |

## Architecture

**Approach: per-host Tauri commands, frontend fans out.** Two new Rust
commands mirror the existing `read_local_*` / `read_remote_*` pairs. The
frontend resolves the local machine and each SSH host **independently** so a
slow or dead host never blocks the rest of the list (progressive reveal,
like the skills drawer). Rejected alternative: a single
`read_all_claude_accounts()` that resolves everything server-side in one
call — simpler frontend but the whole list blocks on the slowest/timing-out
host.

### Rust (`apps/desktop/src-tauri/src/commands/`)

New module `claude_account.rs`, registered in `lib.rs` `generate_handler!`.

```rust
enum AccountStatus { Ok, NotLoggedIn, NotInstalled, Error }

struct ClaudeAccount {
    status: AccountStatus,
    email: Option<String>,
    organization_name: Option<String>,
    display_name: Option<String>,
    error: Option<String>,
}
```

- `read_local_claude_account() -> ClaudeAccount`
  - Resolve home via `USERPROFILE` / `HOME`.
  - Read `~/.claude.json`; parse with `serde_json`, pull
    `oauthAccount.{emailAddress, organizationName, displayName}`.
  - File missing or no email → `not_logged_in`. (Local installed-check is
    best-effort; absence of the file is treated as not-logged-in rather than
    not-installed, since the desktop app itself implies a working install.)
- `read_remote_claude_account(host: String) -> ClaudeAccount`
  - Reuse `ssh_command()` with the existing flags: `ConnectTimeout=5`,
    `BatchMode=no`, `StrictHostKeyChecking=accept-new`.
  - One `bash -l -c` invocation (login shell, so nvm/npm PATH resolves, same
    as `buildCommand`): check `command -v claude`, then extract **only** the
    three fields from `~/.claude.json` with `grep -o` so the oauth token
    never crosses the wire.
  - SSH non-zero exit → `error` with trimmed stderr; `claude` absent →
    `not_installed`; no email field → `not_logged_in`; else `ok`.
  - Wrapped in `spawn_blocking` like the other remote commands.

### Frontend (`apps/desktop/src/components/`)

No Zustand store — state is local to the section component, since nothing
else consumes it.

- New organism `MachineAccounts.tsx`:
  - On mount / refresh: `invoke("read_ssh_hosts")` → rows =
    `[{ kind: "local" }, ...hosts]`, each starting `pending`.
  - Fire `read_local_claude_account` + `read_remote_claude_account(host)`
    concurrently; each row updates itself on resolve.
  - Row visual mirrors `SkillList`: machine label ("This machine" / SSH
    alias) + status indicator; on `ok`, email bold with org + display name as
    subtitle.
  - Manual **Refresh** button re-runs detection. No persistence.
- New molecule `MachineAccountRow.tsx` for a single row (one component per
  file rule).

### Settings modal restructure (`SettingsModal.tsx`)

- Add shadcn `tabs` primitive: `pnpm dlx shadcn@latest add tabs -y` →
  `@/components/ui/tabs` (matches the existing `@/components/ui/*` imports).
- Widen `DialogContent` from `max-w-sm` to ~`max-w-3xl` with a bounded height
  so the Machines list scrolls.
- **Left vertical rail** tab layout (`Tabs orientation="vertical"`): tab list
  down the left, panel on the right.
  - **General** tab — existing controls (terminal font size, default agent,
    backend URL), moved verbatim.
  - **Machines** tab — renders `<MachineAccounts />`.

## Testing

- **Rust:** unit-test `~/.claude.json` parse + status mapping with fixtures
  for each of the 4 states (ok, not_logged_in, malformed/missing file).
- **Frontend:** `MachineAccounts.test.tsx` mocks `invoke` for
  `read_ssh_hosts` and both account commands; asserts pending → resolved
  rendering and each of the four indicator states. `SettingsModal.test.tsx`
  updated for tab switching (General ↔ Machines).

## Out of scope

- Backend persistence / cross-machine roster (2.0.0+).
- Auto-refresh / live polling — refresh is manual.
- Logging into / switching accounts from the UI.

## Note (not part of this change)

Project `CLAUDE.md` states `src/components/ui/` was fully migrated to atoms
and no longer exists, but it is still present and in active use. Worth
reconciling separately.
