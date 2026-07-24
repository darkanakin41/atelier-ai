# SSH Hosts Registry — Design

## Problem

Remote hosts today are never explicitly registered. Three separate screens
(`MachineAccounts`, `UsageTab`, `NewWorkspacePage`) each independently
`invoke("read_ssh_hosts")` to live-parse `~/.ssh/config` and show every host
found there. There is no way to add a host that isn't in `~/.ssh/config`, no
way to hide a host that is, and no single place that owns "which remote
hosts does Atelier know about."

## Goal

A settings screen for managing remote hosts explicitly:
- No remote host registered by default.
- Register a host by importing from `~/.ssh/config` (multi-select) or by
  adding one manually (alias, hostname, user, port).
- Registered hosts can be edited and removed.
- The registry becomes the single source of truth for every host list in
  the app (Machines tab, Usage tab, New Workspace host picker).

## Architecture

```
~/.ssh/config --[read_ssh_hosts, read-only, unchanged]--> Import dialog --[user picks + confirms]--> Registry (ssh-hosts.json)
                                                                                                          |
                                        Manual "Add Host" dialog ------------------------------------------+
                                                                                                          |
                                    MachineAccounts / UsageTab / NewWorkspacePage <-----------------------+ (read registry)
```

`read_ssh_hosts` (existing Rust command, `apps/desktop/src-tauri/src/commands/ssh.rs`)
is unchanged and kept — it is now only used as the import source, not as the
live list. No new Rust commands are needed; the registry is a frontend-only
persisted store.

## Data model & store

`apps/desktop/src/store/sshHosts.ts` — Zustand + `LazyStore("ssh-hosts.json")`,
following the pattern already used by `store/claudeAccounts.ts`
(`getPersisted`/`setPersisted` from `lib/lazyStorePersist.ts`):

```ts
export type RegisteredSshHost = SshHost; // { alias, hostname, user, port } from lib/agents.ts

type State = {
  hosts: RegisteredSshHost[];
  load: () => Promise<void>;
  addHost: (host: RegisteredSshHost) => Promise<void>;
  updateHost: (alias: string, patch: Partial<RegisteredSshHost>) => Promise<void>;
  removeHost: (alias: string) => Promise<void>;
  importHosts: (hosts: RegisteredSshHost[]) => Promise<void>;
};
```

- Keyed by `alias` (unique, per the existing `SshHost` shape).
- `addHost`/`importHosts` reject/skip aliases already present in the registry.
- No fields beyond `alias, hostname, user, port` — no identity-file support,
  relies on default SSH key resolution / ssh-agent, matching the existing
  `SshHost` struct exactly.
- Default state: empty array. This alone satisfies "no remote host by
  default."

## UI

New **"SSH Hosts"** tab in `SettingsScreen.tsx`, alongside (not replacing)
the existing "Machines" tab — Machines shows per-host Claude account login
status; this tab manages the registry itself.

- **`organisms/SshHostsTab.tsx`** — list of registered hosts (one
  `SshHostRow` per entry: alias, `user@hostname:port`, Edit/Remove buttons),
  "Add Host" button, "Import from SSH Config" button, empty state ("No
  remote hosts registered yet").
- **`organisms/SshHostDialog.tsx`** — single add/edit form dialog (edit mode
  via an optional `host` prop). Fields: alias, hostname, user, port. Inline
  validation: alias required and unique (excluding the host being edited),
  hostname required, port numeric 1–65535.
- **`organisms/ImportSshHostsDialog.tsx`** — calls `read_ssh_hosts`, filters
  out aliases already in the registry, renders a checkbox list, "Import
  selected" calls `importHosts` with the checked subset. Empty state when
  everything is already imported or `~/.ssh/config` has no hosts.
- **`molecules/SshHostRow.tsx`** — presentational row (alias/host summary +
  Edit/Remove callbacks), used by the list.

## Consumer migration

`MachineAccounts.tsx`, `UsageTab.tsx`, `NewWorkspacePage.tsx` currently do
`useAsyncList(() => invoke<SshHost[]>("read_ssh_hosts"))` to get their host
list. Each switches to `useSshHosts().hosts` (calling `load()` once on
mount), dropping the `invoke`/`useAsyncList`/reload-button plumbing that
existed purely to fetch the host list. The registry can't fail to load the
way a live ssh-config parse can, so the "failed to load hosts" error-banner
paths in these components are removed; an empty registry falls through to
each screen's existing empty state, and `NewWorkspacePage`'s empty state
points the user at Settings → SSH Hosts.

## Testing

- `store/sshHosts.test.ts` — `vi.hoisted` + class-mock `LazyStore` (per
  `claudeAccounts.test.ts`): add/update/remove/import, duplicate-alias
  rejection, loading persisted state.
- `SshHostDialog.test.tsx` — validation paths (empty alias, duplicate
  alias, bad port, missing hostname), add vs. edit mode, correct store
  action on submit.
- `ImportSshHostsDialog.test.tsx` — filters already-registered aliases,
  empty state, multi-select import calls `importHosts` with the selected
  subset.
- `SshHostsTab.test.tsx` — renders rows, empty state, opens add/edit/import
  dialogs, remove wired to the store.
- `SshHostRow` — presentational only; covered indirectly through
  `SshHostsTab.test.tsx` rather than a standalone test.
- Update `MachineAccounts.test.tsx`, `UsageTab.test.tsx`,
  `NewWorkspacePage.test.tsx` to seed `useSshHosts` state instead of mocking
  `read_ssh_hosts` for the host list; `ImportSshHostsDialog.test.tsx` is the
  only place that still mocks `read_ssh_hosts`.

## Out of scope

- Identity file / private key selection per host.
- Writing manually-added hosts back to `~/.ssh/config`.
- Connection testing / health-check for registered hosts.
- Any change to `ssh.rs`, `ssh_exec`, or remote command execution — this is
  purely about which hosts are known to the UI, not how they're connected
  to.
