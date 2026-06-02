# Machine ↔ Claude Account Detection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a **Machines** tab to Settings that lists the local machine plus every `~/.ssh/config` host and shows which Claude account is logged in on each, with install / connection indicators.

**Architecture:** Two new Rust Tauri commands (`read_local_claude_account`, `read_remote_claude_account`) read `~/.claude.json`'s `oauthAccount` (locally via serde, remotely via a single SSH `grep` so the oauth token never crosses the wire). A new `MachineAccounts` organism fans the per-host detection out concurrently so a slow/dead host never blocks the list. `SettingsModal` is widened and restructured into a left-vertical-rail tab layout (General / Machines).

**Tech Stack:** Rust (`portable-pty`-adjacent `std::process::Command` over `ssh`), `serde_json`, React 19 + TypeScript, Zustand-free local component state, shadcn/Radix Tabs, Vitest + Testing Library.

---

## File Structure

**Rust (`apps/desktop/src-tauri/src/`)**
- Create `commands/claude_account.rs` — `ClaudeAccount` struct, `AccountStatus` enum, pure helpers (`build_account`, `parse_claude_json`, `parse_grep_fields`), the two `#[tauri::command]`s, and `#[cfg(test)]` unit tests.
- Modify `commands/mod.rs` — add `pub mod claude_account;`.
- Modify `lib.rs` — register both commands in `generate_handler!`.

**Frontend (`apps/desktop/src/`)**
- Create `lib/claudeAccount.ts` — types + invoke wrappers + pure mapping helpers (`accountDot`, `accountSummary`).
- Create `lib/claudeAccount.test.ts` — tests for the pure helpers.
- Create `components/molecules/MachineAccountRow.tsx` — one machine row.
- Create `components/molecules/MachineAccountRow.test.tsx`.
- Create `components/organisms/MachineAccounts.tsx` — list + concurrent fan-out + refresh.
- Create `components/organisms/MachineAccounts.test.tsx`.
- Create `components/ui/tabs.tsx` — via shadcn CLI.
- Modify `components/organisms/SettingsModal.tsx` — widen + vertical tabs.
- Modify `components/organisms/SettingsModal.test.tsx` — tab switching.

**Docs**
- Modify `docs/architecture.md` — note the two new commands.
- Modify `docs/development.md` — note the Machines settings tab + how account detection works.

---

## Task 1: Rust — pure account model + helpers (TDD)

**Files:**
- Create: `apps/desktop/src-tauri/src/commands/claude_account.rs`
- Modify: `apps/desktop/src-tauri/src/commands/mod.rs`

- [ ] **Step 1: Write the module with failing tests**

Create `apps/desktop/src-tauri/src/commands/claude_account.rs`:

```rust
use serde::Serialize;
use serde_json::Value;

use super::ssh::ssh_command;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum AccountStatus {
    Ok,
    NotLoggedIn,
    NotInstalled,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeAccount {
    pub status: AccountStatus,
    pub email: Option<String>,
    pub organization_name: Option<String>,
    pub display_name: Option<String>,
}

/// Core state machine, shared by local and remote detection.
fn build_account(
    installed: bool,
    email: Option<String>,
    organization_name: Option<String>,
    display_name: Option<String>,
) -> ClaudeAccount {
    if !installed {
        return ClaudeAccount {
            status: AccountStatus::NotInstalled,
            email: None,
            organization_name: None,
            display_name: None,
        };
    }
    match email {
        None => ClaudeAccount {
            status: AccountStatus::NotLoggedIn,
            email: None,
            organization_name: None,
            display_name: None,
        },
        Some(email) => ClaudeAccount {
            status: AccountStatus::Ok,
            email: Some(email),
            organization_name,
            display_name,
        },
    }
}

/// Extract the three fields from a full `~/.claude.json` (local path).
fn parse_claude_json(content: &str) -> (Option<String>, Option<String>, Option<String>) {
    let Ok(v) = serde_json::from_str::<Value>(content) else {
        return (None, None, None);
    };
    let acct = &v["oauthAccount"];
    let s = |key: &str| acct[key].as_str().map(str::to_string);
    (s("emailAddress"), s("organizationName"), s("displayName"))
}

/// Parse the `grep -oE` output produced by the remote command: lines of the
/// form `"key":"value"`.
fn parse_grep_fields(stdout: &str) -> (Option<String>, Option<String>, Option<String>) {
    let mut email = None;
    let mut org = None;
    let mut display = None;
    for line in stdout.lines() {
        let line = line.trim();
        let Some((key, value)) = line.split_once("\":\"") else {
            continue;
        };
        let key = key.trim_start_matches('"');
        let value = value.trim_end_matches('"');
        match key {
            "emailAddress" => email = Some(value.to_string()),
            "organizationName" => org = Some(value.to_string()),
            "displayName" => display = Some(value.to_string()),
            _ => {}
        }
    }
    (email, org, display)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn not_installed_when_binary_missing() {
        let a = build_account(false, Some("x@y.z".into()), None, None);
        assert_eq!(a.status, AccountStatus::NotInstalled);
        assert_eq!(a.email, None);
    }

    #[test]
    fn not_logged_in_when_installed_but_no_email() {
        let a = build_account(true, None, Some("Acme".into()), None);
        assert_eq!(a.status, AccountStatus::NotLoggedIn);
        assert_eq!(a.organization_name, None);
    }

    #[test]
    fn ok_when_installed_with_email() {
        let a = build_account(
            true,
            Some("x@y.z".into()),
            Some("Acme".into()),
            Some("Jane".into()),
        );
        assert_eq!(a.status, AccountStatus::Ok);
        assert_eq!(a.email.as_deref(), Some("x@y.z"));
        assert_eq!(a.organization_name.as_deref(), Some("Acme"));
        assert_eq!(a.display_name.as_deref(), Some("Jane"));
    }

    #[test]
    fn parse_claude_json_extracts_oauth_fields() {
        let json = r#"{"userID":"u","oauthAccount":{"emailAddress":"x@y.z","organizationName":"Acme","displayName":"Jane"}}"#;
        assert_eq!(
            parse_claude_json(json),
            (
                Some("x@y.z".into()),
                Some("Acme".into()),
                Some("Jane".into())
            )
        );
    }

    #[test]
    fn parse_claude_json_missing_oauth_is_all_none() {
        assert_eq!(parse_claude_json("{}"), (None, None, None));
    }

    #[test]
    fn parse_claude_json_invalid_is_all_none() {
        assert_eq!(parse_claude_json("not json"), (None, None, None));
    }

    #[test]
    fn parse_grep_fields_reads_quoted_pairs() {
        let out = "\"emailAddress\":\"x@y.z\"\n\"organizationName\":\"Acme\"\n\"displayName\":\"Jane\"\n";
        assert_eq!(
            parse_grep_fields(out),
            (
                Some("x@y.z".into()),
                Some("Acme".into()),
                Some("Jane".into())
            )
        );
    }

    #[test]
    fn parse_grep_fields_empty_is_all_none() {
        assert_eq!(parse_grep_fields(""), (None, None, None));
    }
}
```

Add to `apps/desktop/src-tauri/src/commands/mod.rs` (keep the list alphabetical — insert after `pub mod and ` line for `fs`... actually after the existing `jetbrains` line is fine; place it first to stay sorted):

```rust
pub mod claude_account;
pub mod fs;
pub mod jetbrains;
pub mod pty;
pub mod skills;
pub mod ssh;
pub mod watcher;
pub mod workspace_tools;
```

- [ ] **Step 2: Run tests to verify they pass**

Run: `cd apps/desktop/src-tauri && cargo test claude_account`
Expected: 8 tests pass. (`build_account`/`parse_*` are exercised; the `#[tauri::command]`s come in Task 2.)

> Note: `ssh_command` import is unused until Task 2 — if `cargo test` fails on an unused-import warning-as-error, defer the `use super::ssh::ssh_command;` line to Task 2. Otherwise leave it.

- [ ] **Step 3: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/claude_account.rs apps/desktop/src-tauri/src/commands/mod.rs
git commit -m "feat(desktop): claude account detection model + parsers"
```

---

## Task 2: Rust — local + remote commands, registered

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/claude_account.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs`

- [ ] **Step 1: Add the two commands**

Append to `claude_account.rs` (above the `#[cfg(test)]` module):

```rust
#[tauri::command]
pub fn read_local_claude_account() -> ClaudeAccount {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_default();
    let path = std::path::Path::new(&home).join(".claude.json");
    // The desktop app running implies a working local install, so a missing
    // file is "not logged in" rather than "not installed".
    let (email, org, display) = match std::fs::read_to_string(&path) {
        Ok(content) => parse_claude_json(&content),
        Err(_) => (None, None, None),
    };
    build_account(true, email, org, display)
}

fn read_remote_claude_account_inner(host: &str) -> Result<ClaudeAccount, String> {
    // Single login-shell command: report whether `claude` is on PATH, then
    // grep ONLY the three identity fields out of ~/.claude.json so the oauth
    // token never crosses the wire. `|| true` keeps the remote exit code 0 on
    // a clean connection (grep exits non-zero when the file/keys are absent),
    // so a non-zero ssh exit unambiguously means a connection failure.
    let remote_cmd = r#"bash -lc 'command -v claude >/dev/null 2>&1 && echo INSTALLED || echo MISSING; grep -oE "\"(emailAddress|organizationName|displayName)\":\"[^\"]*\"" ~/.claude.json 2>/dev/null || true'"#;

    let output = ssh_command()
        .args([
            "-o", "ConnectTimeout=5",
            "-o", "BatchMode=no",
            "-o", "StrictHostKeyChecking=accept-new",
            host,
            remote_cmd,
        ])
        .output()
        .map_err(|e| e.to_string())?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("ssh exited with status {}", output.status)
        } else {
            stderr
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut lines = stdout.lines();
    let installed = lines.next().map(str::trim) == Some("INSTALLED");
    let rest: String = lines.collect::<Vec<_>>().join("\n");
    let (email, org, display) = parse_grep_fields(&rest);
    Ok(build_account(installed, email, org, display))
}

#[tauri::command]
pub async fn read_remote_claude_account(host: String) -> Result<ClaudeAccount, String> {
    tauri::async_runtime::spawn_blocking(move || read_remote_claude_account_inner(&host))
        .await
        .map_err(|e| e.to_string())?
}
```

- [ ] **Step 2: Register both commands in `lib.rs`**

In `apps/desktop/src-tauri/src/lib.rs`, add to the `generate_handler!` list (e.g. right after the `commands::ssh::remote_ls,` line):

```rust
            commands::claude_account::read_local_claude_account,
            commands::claude_account::read_remote_claude_account,
```

- [ ] **Step 3: Verify it compiles and tests still pass**

Run: `cd apps/desktop/src-tauri && cargo test claude_account`
Expected: builds cleanly, 8 tests pass.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/claude_account.rs apps/desktop/src-tauri/src/lib.rs
git commit -m "feat(desktop): read_local/remote_claude_account tauri commands"
```

---

## Task 3: Frontend — types + pure helpers (TDD)

**Files:**
- Create: `apps/desktop/src/lib/claudeAccount.ts`
- Create: `apps/desktop/src/lib/claudeAccount.test.ts`

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/lib/claudeAccount.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { accountDot, accountSummary, errorAccount, type ClaudeAccount } from "./claudeAccount";

const ok: ClaudeAccount = {
  status: "ok",
  email: "x@y.z",
  organizationName: "Acme",
  displayName: "Jane",
};

describe("accountDot", () => {
  it("maps each status to a StatusDot status", () => {
    expect(accountDot("ok")).toBe("running");
    expect(accountDot("not_logged_in")).toBe("waiting");
    expect(accountDot("not_installed")).toBe("idle");
    expect(accountDot("error")).toBe("exited");
  });
});

describe("accountSummary", () => {
  it("returns the email for ok", () => {
    expect(accountSummary(ok)).toBe("x@y.z");
  });
  it("returns human labels for the other states", () => {
    expect(accountSummary({ ...ok, status: "not_logged_in" })).toBe("Not logged in");
    expect(accountSummary({ ...ok, status: "not_installed" })).toBe("Claude Code not installed");
    expect(accountSummary({ ...ok, status: "error" })).toBe("Connection failed");
  });
});

describe("errorAccount", () => {
  it("builds an error account carrying the message", () => {
    const a = errorAccount("ssh: connect timeout");
    expect(a.status).toBe("error");
    expect(a.error).toBe("ssh: connect timeout");
    expect(a.email).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm vitest run src/lib/claudeAccount.test.ts`
Expected: FAIL — `claudeAccount.ts` does not exist.

- [ ] **Step 3: Write the implementation**

Create `apps/desktop/src/lib/claudeAccount.ts`:

```ts
import { invoke } from "@tauri-apps/api/core";

export type AccountStatus = "ok" | "not_logged_in" | "not_installed" | "error";

export type ClaudeAccount = {
  status: AccountStatus;
  email: string | null;
  organizationName: string | null;
  displayName: string | null;
  error?: string | null;
};

export type MachineRow = {
  id: string;
  label: string;
  state: "pending" | "resolved";
  account: ClaudeAccount | null;
};

export function readLocalAccount(): Promise<ClaudeAccount> {
  return invoke<ClaudeAccount>("read_local_claude_account");
}

export function readRemoteAccount(host: string): Promise<ClaudeAccount> {
  return invoke<ClaudeAccount>("read_remote_claude_account", { host });
}

export function errorAccount(message: string): ClaudeAccount {
  return {
    status: "error",
    email: null,
    organizationName: null,
    displayName: null,
    error: message,
  };
}

export function accountDot(
  status: AccountStatus,
): "running" | "waiting" | "idle" | "exited" {
  switch (status) {
    case "ok":
      return "running";
    case "not_logged_in":
      return "waiting";
    case "not_installed":
      return "idle";
    case "error":
      return "exited";
  }
}

export function accountSummary(account: ClaudeAccount): string {
  switch (account.status) {
    case "ok":
      return account.email ?? "";
    case "not_logged_in":
      return "Not logged in";
    case "not_installed":
      return "Claude Code not installed";
    case "error":
      return "Connection failed";
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm vitest run src/lib/claudeAccount.test.ts`
Expected: PASS (3 suites).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/claudeAccount.ts apps/desktop/src/lib/claudeAccount.test.ts
git commit -m "feat(desktop): claudeAccount types and status helpers"
```

---

## Task 4: Frontend — MachineAccountRow molecule (TDD)

**Files:**
- Create: `apps/desktop/src/components/molecules/MachineAccountRow.tsx`
- Create: `apps/desktop/src/components/molecules/MachineAccountRow.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/components/molecules/MachineAccountRow.test.tsx`:

```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MachineAccountRow } from "./MachineAccountRow";
import type { MachineRow } from "@/lib/claudeAccount";

const row = (over: Partial<MachineRow>): MachineRow => ({
  id: "local",
  label: "This machine",
  state: "resolved",
  account: { status: "ok", email: "x@y.z", organizationName: "Acme", displayName: "Jane" },
  ...over,
});

describe("MachineAccountRow", () => {
  it("shows email, org and display name when ok", () => {
    render(<MachineAccountRow row={row({})} />);
    expect(screen.getByText("x@y.z")).toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
    expect(screen.getByText("Jane")).toBeInTheDocument();
  });

  it("shows 'Checking…' while pending", () => {
    render(<MachineAccountRow row={row({ state: "pending", account: null })} />);
    expect(screen.getByText("Checking…")).toBeInTheDocument();
  });

  it("shows the not-installed summary", () => {
    render(
      <MachineAccountRow
        row={row({
          account: { status: "not_installed", email: null, organizationName: null, displayName: null },
        })}
      />,
    );
    expect(screen.getByText("Claude Code not installed")).toBeInTheDocument();
  });

  it("shows the connection-failed summary for errors", () => {
    render(
      <MachineAccountRow
        row={row({
          account: { status: "error", email: null, organizationName: null, displayName: null, error: "timeout" },
        })}
      />,
    );
    expect(screen.getByText("Connection failed")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm vitest run src/components/molecules/MachineAccountRow.test.tsx`
Expected: FAIL — component does not exist.

- [ ] **Step 3: Write the implementation**

Create `apps/desktop/src/components/molecules/MachineAccountRow.tsx`:

```tsx
import { StatusDot } from "@/components/atoms/StatusDot";
import { accountDot, accountSummary, type MachineRow } from "@/lib/claudeAccount";

export function MachineAccountRow({ row }: { row: MachineRow }) {
  const pending = row.state === "pending" || !row.account;
  const account = row.account;

  return (
    <div className="flex items-start gap-2 rounded px-2 py-1.5">
      <span className="mt-1">
        <StatusDot status={pending || !account ? "idle" : accountDot(account.status)} />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-mono text-[11px] text-foreground">{row.label}</span>
        {pending || !account ? (
          <span className="font-mono text-[9px] text-muted-foreground/40">Checking…</span>
        ) : account.status === "ok" ? (
          <>
            <span className="truncate font-mono text-[10px] text-foreground/80">{account.email}</span>
            {account.organizationName && (
              <span className="truncate font-mono text-[9px] text-muted-foreground/60">
                {account.organizationName}
              </span>
            )}
            {account.displayName && (
              <span className="truncate font-mono text-[9px] text-muted-foreground/40">
                {account.displayName}
              </span>
            )}
          </>
        ) : (
          <span
            title={account.error ?? undefined}
            className="truncate font-mono text-[9px] text-muted-foreground/50"
          >
            {accountSummary(account)}
          </span>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm vitest run src/components/molecules/MachineAccountRow.test.tsx`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/MachineAccountRow.tsx apps/desktop/src/components/molecules/MachineAccountRow.test.tsx
git commit -m "feat(desktop): MachineAccountRow molecule"
```

---

## Task 5: Frontend — MachineAccounts organism (TDD)

**Files:**
- Create: `apps/desktop/src/components/organisms/MachineAccounts.tsx`
- Create: `apps/desktop/src/components/organisms/MachineAccounts.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/components/organisms/MachineAccounts.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { MachineAccounts } from "./MachineAccounts";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("MachineAccounts", () => {
  it("lists the local machine plus ssh hosts and resolves each", async () => {
    invoke.mockImplementation((cmd: string, args?: { host?: string }) => {
      if (cmd === "read_ssh_hosts") return Promise.resolve([{ alias: "prod" }, { alias: "lab" }]);
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "me@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_remote_claude_account")
        return args?.host === "prod"
          ? Promise.resolve({ status: "not_installed", email: null, organizationName: null, displayName: null })
          : Promise.reject("ssh: connect timeout");
      return Promise.resolve(null);
    });

    render(<MachineAccounts />);

    expect(await screen.findByText("This machine")).toBeInTheDocument();
    expect(screen.getByText("prod")).toBeInTheDocument();
    expect(screen.getByText("lab")).toBeInTheDocument();

    await waitFor(() => expect(screen.getByText("me@home.dev")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("Claude Code not installed")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("Connection failed")).toBeInTheDocument());
  });

  it("renders only the local machine when there are no ssh hosts", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.resolve([]);
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "not_logged_in", email: null, organizationName: null, displayName: null });
      return Promise.resolve(null);
    });

    render(<MachineAccounts />);
    expect(await screen.findByText("This machine")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Not logged in")).toBeInTheDocument());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm vitest run src/components/organisms/MachineAccounts.test.tsx`
Expected: FAIL — component does not exist.

- [ ] **Step 3: Write the implementation**

Create `apps/desktop/src/components/organisms/MachineAccounts.tsx`:

```tsx
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MachineAccountRow } from "@/components/molecules/MachineAccountRow";
import {
  errorAccount,
  readLocalAccount,
  readRemoteAccount,
  type ClaudeAccount,
  type MachineRow,
} from "@/lib/claudeAccount";

export function MachineAccounts() {
  const [rows, setRows] = useState<MachineRow[]>([]);

  const resolve = useCallback(async () => {
    const hosts = await invoke<{ alias: string }[]>("read_ssh_hosts");
    setRows([
      { id: "local", label: "This machine", state: "pending", account: null },
      ...hosts.map((h) => ({ id: h.alias, label: h.alias, state: "pending" as const, account: null })),
    ]);

    const update = (id: string, account: ClaudeAccount) =>
      setRows((rs) => rs.map((r) => (r.id === id ? { ...r, state: "resolved", account } : r)));

    readLocalAccount()
      .then((a) => update("local", a))
      .catch((e) => update("local", errorAccount(String(e))));

    for (const h of hosts) {
      readRemoteAccount(h.alias)
        .then((a) => update(h.alias, a))
        .catch((e) => update(h.alias, errorAccount(String(e))));
    }
  }, []);

  useEffect(() => {
    void resolve();
  }, [resolve]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
          Machines
        </span>
        <Button variant="outline" size="icon-xs" onClick={() => void resolve()} aria-label="Refresh machines">
          <RefreshCw className="size-3" />
        </Button>
      </div>
      <div className="flex flex-col">
        {rows.map((row) => (
          <MachineAccountRow key={row.id} row={row} />
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm vitest run src/components/organisms/MachineAccounts.test.tsx`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/MachineAccounts.tsx apps/desktop/src/components/organisms/MachineAccounts.test.tsx
git commit -m "feat(desktop): MachineAccounts organism with concurrent detection"
```

---

## Task 6: Add the shadcn Tabs primitive

**Files:**
- Create: `apps/desktop/src/components/ui/tabs.tsx`
- Modify: `apps/desktop/package.json` (adds `@radix-ui/react-tabs`)

- [ ] **Step 1: Generate the primitive**

Run (from repo root): `cd apps/desktop && pnpm dlx shadcn@latest add tabs -y`
Expected: creates `src/components/ui/tabs.tsx` and installs `@radix-ui/react-tabs`.

If the CLI cannot run (offline), create `apps/desktop/src/components/ui/tabs.tsx` manually:

```tsx
import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn } from "@/lib/utils";

function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn("flex flex-col gap-2", className)} {...props} />;
}

function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        "bg-muted text-muted-foreground inline-flex h-9 w-fit items-center justify-center rounded-lg p-1",
        className,
      )}
      {...props}
    />
  );
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "data-[state=active]:bg-background data-[state=active]:text-foreground inline-flex items-center justify-center rounded-md px-3 py-1 text-sm font-medium whitespace-nowrap transition-all focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("flex-1 outline-none", className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
```

If created manually, also run `cd apps/desktop && pnpm add @radix-ui/react-tabs`.

- [ ] **Step 2: Verify the dep installed and typecheck passes**

Run: `cd apps/desktop && pnpm typecheck`
Expected: no errors (the new file compiles).

- [ ] **Step 3: Commit**

```bash
git add apps/desktop/src/components/ui/tabs.tsx apps/desktop/package.json pnpm-lock.yaml
git commit -m "chore(desktop): add shadcn tabs primitive"
```

---

## Task 7: Restructure SettingsModal into vertical-rail tabs

**Files:**
- Modify: `apps/desktop/src/components/organisms/SettingsModal.tsx`
- Modify: `apps/desktop/src/components/organisms/SettingsModal.test.tsx`

- [ ] **Step 1: Update the test for tab switching**

Add these tests to `apps/desktop/src/components/organisms/SettingsModal.test.tsx`. They need the existing mocks plus a mock for the Machines tab's IPC. Add near the top, after the existing `vi.mock` calls:

```tsx
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
```

Then add a test (inside the existing top-level `describe`), after the current tests:

```tsx
it("shows General controls by default and switches to Machines", async () => {
  invoke.mockImplementation((cmd: string) => {
    if (cmd === "read_ssh_hosts") return Promise.resolve([]);
    if (cmd === "read_local_claude_account")
      return Promise.resolve({ status: "not_logged_in", email: null, organizationName: null, displayName: null });
    return Promise.resolve(null);
  });
  setupSettings(14);
  render(<SettingsModal open onClose={() => {}} />);

  // General tab content is visible by default.
  expect(screen.getByLabelText("Backend URL")).toBeInTheDocument();

  // Switch to Machines.
  fireEvent.click(screen.getByRole("tab", { name: "Machines" }));
  expect(await screen.findByText("This machine")).toBeInTheDocument();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm vitest run src/components/organisms/SettingsModal.test.tsx`
Expected: FAIL — no `tab` role / "Machines" not found yet.

- [ ] **Step 3: Rewrite SettingsModal with tabs**

Replace the contents of `apps/desktop/src/components/organisms/SettingsModal.tsx` with:

```tsx
import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusDot } from "@/components/atoms/StatusDot";
import { MachineAccounts } from "@/components/organisms/MachineAccounts";
import { AGENTS, type AgentId } from "@/lib/agents";
import { useSettings } from "@/store/settings";
import { useBackend } from "@/store/backend";

type Props = {
  open: boolean;
  onClose: () => void;
};

export function SettingsModal({ open, onClose }: Props) {
  const settings = useSettings();
  const { url, online, setUrl } = useBackend();
  const [urlDraft, setUrlDraft] = useState(url);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex max-w-3xl flex-col gap-6">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Settings
          </DialogTitle>
        </DialogHeader>

        <Tabs defaultValue="general" orientation="vertical" className="flex flex-row gap-6">
          <TabsList className="flex h-auto w-32 shrink-0 flex-col items-stretch justify-start gap-1 bg-transparent p-0">
            <TabsTrigger value="general" className="justify-start">
              General
            </TabsTrigger>
            <TabsTrigger value="machines" className="justify-start">
              Machines
            </TabsTrigger>
          </TabsList>

          <div className="min-h-[18rem] flex-1">
            <TabsContent value="general" className="flex flex-col gap-5">
              {/* Terminal font size */}
              <div className="flex flex-col gap-2">
                <Label className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
                  Terminal font size
                </Label>
                <div className="flex items-center gap-3">
                  <Button
                    variant="outline"
                    size="icon-xs"
                    onClick={() =>
                      settings.update({ terminalFontSize: Math.max(10, settings.terminalFontSize - 1) })
                    }
                    disabled={settings.terminalFontSize <= 10}
                    aria-label="Decrease font size"
                  >
                    −
                  </Button>
                  <span className="w-8 text-center font-mono text-sm tabular-nums">
                    {settings.terminalFontSize}
                  </span>
                  <Button
                    variant="outline"
                    size="icon-xs"
                    onClick={() =>
                      settings.update({ terminalFontSize: Math.min(20, settings.terminalFontSize + 1) })
                    }
                    disabled={settings.terminalFontSize >= 20}
                    aria-label="Increase font size"
                  >
                    +
                  </Button>
                  <span className="font-mono text-[10px] text-muted-foreground/50">px</span>
                </div>
              </div>

              {/* Default agent */}
              <div className="flex flex-col gap-2">
                <Label
                  htmlFor="settings-default-agent"
                  className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase"
                >
                  Default agent
                </Label>
                <Select
                  value={settings.defaultAgentId}
                  onValueChange={(v) => settings.update({ defaultAgentId: v as AgentId })}
                >
                  <SelectTrigger id="settings-default-agent" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(AGENTS).map(([id, def]) => (
                      <SelectItem key={id} value={id}>
                        {def.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Backend URL */}
              <div className="flex flex-col gap-2">
                <Label
                  htmlFor="settings-backend-url"
                  className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase"
                >
                  Backend URL
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="settings-backend-url"
                    aria-label="Backend URL"
                    value={urlDraft}
                    onChange={(e) => setUrlDraft(e.target.value)}
                    placeholder="http://localhost:3000"
                    className="font-mono text-xs"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setUrl(urlDraft)}
                    disabled={urlDraft === url}
                  >
                    Save
                  </Button>
                </div>
                <div className="flex items-center gap-1.5">
                  <StatusDot status={online ? "running" : "idle"} />
                  <span className="font-mono text-[10px] text-muted-foreground/60">
                    {online ? "Connected" : "Disconnected"}
                  </span>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="machines">
              <MachineAccounts />
            </TabsContent>
          </div>
        </Tabs>

        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/desktop && pnpm vitest run src/components/organisms/SettingsModal.test.tsx`
Expected: PASS — existing tests plus the new tab-switch test.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/SettingsModal.tsx apps/desktop/src/components/organisms/SettingsModal.test.tsx
git commit -m "feat(desktop): vertical-rail tabs in Settings with Machines tab"
```

---

## Task 8: Docs + full verification

**Files:**
- Modify: `docs/architecture.md`
- Modify: `docs/development.md`

- [ ] **Step 1: Update architecture docs**

In `docs/architecture.md`, in the section listing Tauri commands (near the PTY/ssh command descriptions), add:

```markdown
- `read_local_claude_account` / `read_remote_claude_account(host)` — report the
  logged-in Claude account for a machine by reading `oauthAccount` from
  `~/.claude.json` (locally via serde, remotely via a single SSH `grep` that
  extracts only email / organization / display name so the oauth token never
  crosses the wire). Each resolves to `ok` / `not_logged_in` / `not_installed`,
  or the remote command errors on connection failure.
```

- [ ] **Step 2: Update development docs**

In `docs/development.md`, add a short note under the relevant UI/settings section:

```markdown
- **Settings → Machines tab.** Lists this machine plus every `~/.ssh/config`
  host (`read_ssh_hosts`) and shows each one's logged-in Claude account. The
  `MachineAccounts` organism fans detection out concurrently so a slow/dead
  host never blocks the list; the Refresh button re-runs it. Indicators:
  green = logged in, amber = not logged in, grey = Claude Code not installed,
  red = connection failed.
```

- [ ] **Step 3: Run the full verification suite**

Run: `pnpm -r typecheck && pnpm -r test`
Expected: all packages typecheck and all tests pass.

Run: `cd apps/desktop/src-tauri && cargo test`
Expected: Rust tests pass (including the 8 `claude_account` tests).

- [ ] **Step 4: Commit**

```bash
git add docs/architecture.md docs/development.md
git commit -m "docs: document machine ↔ claude account detection"
```

---

## Self-Review Notes

- **Spec coverage:** local + SSH host listing (Task 5), four-state detection (Tasks 1–2, helpers Task 3), email+org+display display (Task 4), not-installed/connection-failed indicators (Tasks 3–4), token-safe remote read (Task 2), wider modal + vertical-rail tabs (Tasks 6–7). All spec sections map to a task.
- **Type consistency:** Rust serializes `status` as snake_case (`ok`/`not_logged_in`/`not_installed`) and fields as camelCase (`organizationName`, `displayName`) — matched exactly by the `ClaudeAccount` TS type and `AccountStatus` union. The frontend-only `error` status is produced by `errorAccount` and never emitted by Rust.
- **Out of scope (unchanged):** no backend persistence, no auto-poll, no account switching.
