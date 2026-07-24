# SSH Hosts Registry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace live `~/.ssh/config` parsing with an explicit, persisted SSH host registry — no host registered by default, hosts added by importing from `~/.ssh/config` or entering manually, editable/removable — that becomes the single source of truth for every host list in the app.

**Architecture:** A new Zustand + `LazyStore("ssh-hosts.json")` store (`useSshHosts`, mirroring the existing `useClaudeAccounts` pattern) holds `RegisteredSshHost[]`. A new "SSH Hosts" settings tab manages it via an add/edit dialog and an import-from-config dialog. `MachineAccounts`, `UsageTab`, and `NewWorkspacePage` switch from `invoke("read_ssh_hosts")` to reading `useSshHosts().hosts`. `read_ssh_hosts` (existing Rust command) is unchanged and now used only inside the import dialog.

**Tech Stack:** React, TypeScript, Zustand, `@tauri-apps/plugin-store` (`LazyStore`), Vitest + Testing Library, existing shadcn primitives (`Dialog`, `Button`, `Input`, `Label`).

## Global Constraints

- No new fields beyond `alias, hostname, user, port` (matches the existing `SshHost` type in `apps/desktop/src/lib/agents.ts:90-95`) — no identity-file support.
- No new Rust/Tauri commands — the registry is frontend-only persisted state.
- `read_ssh_hosts` (`apps/desktop/src-tauri/src/commands/ssh.rs:364-376`) is unchanged.
- Every new module needs unit tests per project convention (`CLAUDE.md` → Testing section).
- Zustand selectors must return existing state slices, never new literals computed inside the selector function (see `feedback_zustand_selectors` — compute derived arrays in the component body or via `getState()`, not inside the `(s) => ...` selector itself).

---

### Task 1: `sshHosts` store

**Files:**
- Create: `apps/desktop/src/store/sshHosts.ts`
- Create: `apps/desktop/src/store/sshHosts.test.ts`

**Interfaces:**
- Consumes: `SshHost` type from `apps/desktop/src/lib/agents.ts` (`{ alias: string; hostname?: string; user?: string; port?: number }`); `getPersisted`/`setPersisted` from `apps/desktop/src/lib/lazyStorePersist.ts`.
- Produces: `useSshHosts` Zustand store and `RegisteredSshHost` type, consumed by Tasks 2–8.
  - `useSshHosts.getState().hosts: RegisteredSshHost[]`
  - `useSshHosts.getState().load(): Promise<void>`
  - `useSshHosts.getState().addHost(host: RegisteredSshHost): Promise<void>`
  - `useSshHosts.getState().updateHost(alias: string, patch: Partial<RegisteredSshHost>): Promise<void>`
  - `useSshHosts.getState().removeHost(alias: string): Promise<void>`
  - `useSshHosts.getState().importHosts(hosts: RegisteredSshHost[]): Promise<void>` — skips aliases already in the registry.

- [ ] **Step 1: Write the failing test**

```ts
// apps/desktop/src/store/sshHosts.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockGet, mockSet, mockSave } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockSet: vi.fn(),
  mockSave: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = mockGet;
    set = mockSet;
    save = mockSave;
  },
}));

const { useSshHosts } = await import("./sshHosts");

beforeEach(() => {
  useSshHosts.setState({ hosts: [] });
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
});

describe("useSshHosts.load", () => {
  it("defaults to an empty list when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useSshHosts.getState().load();
    expect(useSshHosts.getState().hosts).toEqual([]);
  });

  it("restores a persisted list", async () => {
    mockGet.mockResolvedValue([{ alias: "prod", hostname: "10.0.0.1" }]);
    await useSshHosts.getState().load();
    expect(useSshHosts.getState().hosts).toEqual([{ alias: "prod", hostname: "10.0.0.1" }]);
  });
});

describe("useSshHosts.addHost", () => {
  it("appends and persists the full list", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    await useSshHosts.getState().addHost({ alias: "lab", hostname: "10.0.0.2" });
    expect(useSshHosts.getState().hosts).toEqual([
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ]);
    expect(mockSet).toHaveBeenCalledWith("hosts", [
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ]);
    expect(mockSave).toHaveBeenCalledOnce();
  });
});

describe("useSshHosts.updateHost", () => {
  it("patches only the matching alias", async () => {
    useSshHosts.setState({
      hosts: [
        { alias: "prod", hostname: "10.0.0.1" },
        { alias: "lab", hostname: "10.0.0.2" },
      ],
    });
    await useSshHosts.getState().updateHost("lab", { hostname: "10.0.0.9" });
    expect(useSshHosts.getState().hosts).toEqual([
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.9" },
    ]);
  });
});

describe("useSshHosts.removeHost", () => {
  it("filters out the matching alias", async () => {
    useSshHosts.setState({
      hosts: [
        { alias: "prod", hostname: "10.0.0.1" },
        { alias: "lab", hostname: "10.0.0.2" },
      ],
    });
    await useSshHosts.getState().removeHost("prod");
    expect(useSshHosts.getState().hosts).toEqual([{ alias: "lab", hostname: "10.0.0.2" }]);
    expect(mockSet).toHaveBeenCalledWith("hosts", [{ alias: "lab", hostname: "10.0.0.2" }]);
  });
});

describe("useSshHosts.importHosts", () => {
  it("adds only hosts not already registered", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    await useSshHosts.getState().importHosts([
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ]);
    expect(useSshHosts.getState().hosts).toEqual([
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ]);
  });

  it("is a no-op (no persist call) when every host is already registered", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    await useSshHosts.getState().importHosts([{ alias: "prod", hostname: "10.0.0.1" }]);
    expect(mockSet).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm test sshHosts.test.ts`
Expected: FAIL with `Failed to resolve import "./sshHosts"` (module doesn't exist yet).

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/desktop/src/store/sshHosts.ts
import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import type { SshHost } from "@/lib/agents";

export type RegisteredSshHost = SshHost;

const KEY = "hosts";
const store = new LazyStore("ssh-hosts.json");

type State = {
  hosts: RegisteredSshHost[];
  load: () => Promise<void>;
  addHost: (host: RegisteredSshHost) => Promise<void>;
  updateHost: (alias: string, patch: Partial<RegisteredSshHost>) => Promise<void>;
  removeHost: (alias: string) => Promise<void>;
  importHosts: (hosts: RegisteredSshHost[]) => Promise<void>;
};

export const useSshHosts = create<State>((set, get) => ({
  hosts: [],

  load: async () => {
    const saved = await getPersisted<RegisteredSshHost[]>(store, KEY, []);
    set({ hosts: saved });
  },

  addHost: async (host) => {
    const next = [...get().hosts, host];
    set({ hosts: next });
    await setPersisted(store, KEY, next);
  },

  updateHost: async (alias, patch) => {
    const next = get().hosts.map((h) => (h.alias === alias ? { ...h, ...patch } : h));
    set({ hosts: next });
    await setPersisted(store, KEY, next);
  },

  removeHost: async (alias) => {
    const next = get().hosts.filter((h) => h.alias !== alias);
    set({ hosts: next });
    await setPersisted(store, KEY, next);
  },

  importHosts: async (hosts) => {
    const existing = new Set(get().hosts.map((h) => h.alias));
    const toAdd = hosts.filter((h) => !existing.has(h.alias));
    if (toAdd.length === 0) return;
    const next = [...get().hosts, ...toAdd];
    set({ hosts: next });
    await setPersisted(store, KEY, next);
  },
}));
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm test sshHosts.test.ts`
Expected: PASS (7 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/store/sshHosts.ts apps/desktop/src/store/sshHosts.test.ts
git commit -m "feat(desktop): add persisted SSH hosts registry store"
```

---

### Task 2: `validateSshHost` pure validation helper

**Files:**
- Create: `apps/desktop/src/lib/sshHostValidation.ts`
- Create: `apps/desktop/src/lib/sshHostValidation.test.ts`

**Interfaces:**
- Consumes: nothing (pure function).
- Produces: `SshHostFormValues`, `SshHostFormErrors` types and `validateSshHost` function, consumed by Task 3 (`SshHostDialog`).
  - `validateSshHost(values: SshHostFormValues, existingAliases: string[], editingAlias?: string): SshHostFormErrors`

- [ ] **Step 1: Write the failing test**

```ts
// apps/desktop/src/lib/sshHostValidation.test.ts
import { describe, it, expect } from "vitest";
import { validateSshHost } from "./sshHostValidation";

const BASE = { alias: "prod", hostname: "10.0.0.1", user: "", port: "" };

describe("validateSshHost", () => {
  it("passes with only alias and hostname filled in", () => {
    expect(validateSshHost(BASE, [])).toEqual({});
  });

  it("rejects an empty alias", () => {
    expect(validateSshHost({ ...BASE, alias: "" }, [])).toEqual({ alias: "Alias is required" });
  });

  it("rejects an alias that is already registered", () => {
    expect(validateSshHost(BASE, ["prod", "lab"])).toEqual({ alias: "Alias is already registered" });
  });

  it("allows keeping the same alias while editing that host", () => {
    expect(validateSshHost(BASE, ["prod", "lab"], "prod")).toEqual({});
  });

  it("rejects an empty hostname", () => {
    expect(validateSshHost({ ...BASE, hostname: "" }, [])).toEqual({ hostname: "Hostname is required" });
  });

  it("accepts an empty port (optional)", () => {
    expect(validateSshHost({ ...BASE, port: "" }, [])).toEqual({});
  });

  it("rejects a non-numeric port", () => {
    expect(validateSshHost({ ...BASE, port: "abc" }, [])).toEqual({
      port: "Port must be between 1 and 65535",
    });
  });

  it("rejects a port below 1", () => {
    expect(validateSshHost({ ...BASE, port: "0" }, [])).toEqual({
      port: "Port must be between 1 and 65535",
    });
  });

  it("rejects a port above 65535", () => {
    expect(validateSshHost({ ...BASE, port: "70000" }, [])).toEqual({
      port: "Port must be between 1 and 65535",
    });
  });

  it("rejects a non-integer port", () => {
    expect(validateSshHost({ ...BASE, port: "22.5" }, [])).toEqual({
      port: "Port must be between 1 and 65535",
    });
  });

  it("accepts a valid port", () => {
    expect(validateSshHost({ ...BASE, port: "2222" }, [])).toEqual({});
  });

  it("reports alias, hostname, and port errors together", () => {
    expect(validateSshHost({ alias: "", hostname: "", user: "", port: "-1" }, [])).toEqual({
      alias: "Alias is required",
      hostname: "Hostname is required",
      port: "Port must be between 1 and 65535",
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm test sshHostValidation.test.ts`
Expected: FAIL with `Failed to resolve import "./sshHostValidation"`

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/desktop/src/lib/sshHostValidation.ts
export type SshHostFormValues = {
  alias: string;
  hostname: string;
  user: string;
  port: string;
};

export type SshHostFormErrors = {
  alias?: string;
  hostname?: string;
  port?: string;
};

export function validateSshHost(
  values: SshHostFormValues,
  existingAliases: string[],
  editingAlias?: string,
): SshHostFormErrors {
  const errors: SshHostFormErrors = {};
  const alias = values.alias.trim();

  if (!alias) {
    errors.alias = "Alias is required";
  } else if (existingAliases.some((a) => a === alias && a !== editingAlias)) {
    errors.alias = "Alias is already registered";
  }

  if (!values.hostname.trim()) {
    errors.hostname = "Hostname is required";
  }

  if (values.port.trim()) {
    const port = Number(values.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      errors.port = "Port must be between 1 and 65535";
    }
  }

  return errors;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm test sshHostValidation.test.ts`
Expected: PASS (12 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/sshHostValidation.ts apps/desktop/src/lib/sshHostValidation.test.ts
git commit -m "feat(desktop): add SSH host form validation helper"
```

---

### Task 3: `SshHostDialog` (add/edit)

**Files:**
- Create: `apps/desktop/src/components/organisms/SshHostDialog.tsx`
- Create: `apps/desktop/src/components/organisms/SshHostDialog.test.tsx`

**Interfaces:**
- Consumes: `useSshHosts` (`hosts`, `addHost`, `updateHost`) from Task 1; `validateSshHost` from Task 2; `RegisteredSshHost` type from Task 1.
- Produces: `SshHostDialog` component, consumed by Task 5 (`SshHostsTab`).
  - `<SshHostDialog open: boolean, onOpenChange: (open: boolean) => void, host?: RegisteredSshHost />` — `host` undefined = add mode, defined = edit mode (alias field is disabled and unique-check excludes it).

- [ ] **Step 1: Write the failing test**

```tsx
// apps/desktop/src/components/organisms/SshHostDialog.test.tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { mockAddHost, mockUpdateHost } = vi.hoisted(() => ({
  mockAddHost: vi.fn(),
  mockUpdateHost: vi.fn(),
}));

const mockState = vi.hoisted(() => ({
  hosts: [{ alias: "prod", hostname: "10.0.0.1", user: "root", port: 22 }] as {
    alias: string;
    hostname?: string;
    user?: string;
    port?: number;
  }[],
  addHost: mockAddHost,
  updateHost: mockUpdateHost,
}));

vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: typeof mockState) => unknown) => sel(mockState),
}));

import { SshHostDialog } from "./SshHostDialog";

beforeEach(() => {
  mockAddHost.mockReset().mockResolvedValue(undefined);
  mockUpdateHost.mockReset().mockResolvedValue(undefined);
  mockState.hosts = [{ alias: "prod", hostname: "10.0.0.1", user: "root", port: 22 }];
});

describe("SshHostDialog", () => {
  it("has accessible labels for every field", () => {
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByLabelText("Alias")).toBeInTheDocument();
    expect(screen.getByLabelText("Hostname")).toBeInTheDocument();
    expect(screen.getByLabelText("User")).toBeInTheDocument();
    expect(screen.getByLabelText("Port")).toBeInTheDocument();
  });

  it("disables submit until alias and hostname are filled", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Add host" })).toBeDisabled();

    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");

    expect(screen.getByRole("button", { name: "Add host" })).toBeEnabled();
  });

  it("shows an error and keeps submit disabled for a duplicate alias", async () => {
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={vi.fn()} />);

    await user.type(screen.getByLabelText("Alias"), "prod");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");

    expect(screen.getByText("Alias is already registered")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add host" })).toBeDisabled();
  });

  it("calls addHost with the trimmed form values on submit in add mode", async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(<SshHostDialog open onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText("Alias"), "lab");
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.2");
    await user.type(screen.getByLabelText("Port"), "2222");
    await user.click(screen.getByRole("button", { name: "Add host" }));

    expect(mockAddHost).toHaveBeenCalledWith({
      alias: "lab",
      hostname: "10.0.0.2",
      user: undefined,
      port: 2222,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("pre-fills fields and disables the alias field in edit mode", () => {
    render(
      <SshHostDialog
        open
        onOpenChange={vi.fn()}
        host={{ alias: "prod", hostname: "10.0.0.1", user: "root", port: 22 }}
      />,
    );
    expect(screen.getByLabelText("Alias")).toHaveValue("prod");
    expect(screen.getByLabelText("Alias")).toBeDisabled();
    expect(screen.getByLabelText("Hostname")).toHaveValue("10.0.0.1");
    expect(screen.getByLabelText("Port")).toHaveValue("22");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeInTheDocument();
  });

  it("calls updateHost (not addHost) on submit in edit mode", async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(
      <SshHostDialog
        open
        onOpenChange={onOpenChange}
        host={{ alias: "prod", hostname: "10.0.0.1", user: "root", port: 22 }}
      />,
    );

    await user.clear(screen.getByLabelText("Hostname"));
    await user.type(screen.getByLabelText("Hostname"), "10.0.0.9");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(mockUpdateHost).toHaveBeenCalledWith("prod", {
      alias: "prod",
      hostname: "10.0.0.9",
      user: "root",
      port: 22,
    });
    expect(mockAddHost).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm test SshHostDialog.test.tsx`
Expected: FAIL with `Failed to resolve import "./SshHostDialog"`

- [ ] **Step 3: Write minimal implementation**

```tsx
// apps/desktop/src/components/organisms/SshHostDialog.tsx
import { useEffect, useId, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSshHosts, type RegisteredSshHost } from "@/store/sshHosts";
import { validateSshHost, type SshHostFormValues } from "@/lib/sshHostValidation";

const LABEL_CLASS = "font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase";
const EMPTY: SshHostFormValues = { alias: "", hostname: "", user: "", port: "" };

function toFormValues(host?: RegisteredSshHost): SshHostFormValues {
  if (!host) return EMPTY;
  return {
    alias: host.alias,
    hostname: host.hostname ?? "",
    user: host.user ?? "",
    port: host.port !== undefined ? String(host.port) : "",
  };
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  host?: RegisteredSshHost;
};

export function SshHostDialog({ open, onOpenChange, host }: Props) {
  const aliasId = useId();
  const hostnameId = useId();
  const userId = useId();
  const portId = useId();
  const hosts = useSshHosts((s) => s.hosts);
  const addHost = useSshHosts((s) => s.addHost);
  const updateHost = useSshHosts((s) => s.updateHost);
  const [values, setValues] = useState<SshHostFormValues>(() => toFormValues(host));

  useEffect(() => {
    if (open) setValues(toFormValues(host));
  }, [open, host]);

  const errors = validateSshHost(values, hosts.map((h) => h.alias), host?.alias);
  const isValid = Object.keys(errors).length === 0;

  async function submit() {
    if (!isValid) return;
    const next: RegisteredSshHost = {
      alias: values.alias.trim(),
      hostname: values.hostname.trim(),
      user: values.user.trim() || undefined,
      port: values.port.trim() ? Number(values.port) : undefined,
    };
    if (host) await updateHost(host.alias, next);
    else await addHost(next);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            {host ? "Edit host" : "Add host"}
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor={aliasId} className={LABEL_CLASS}>
              Alias
            </Label>
            <Input
              id={aliasId}
              value={values.alias}
              onChange={(e) => setValues((v) => ({ ...v, alias: e.target.value }))}
              placeholder="e.g. prod"
              className="font-mono text-xs"
              autoFocus
              disabled={!!host}
            />
            {errors.alias && <p className="font-mono text-[10px] text-destructive">{errors.alias}</p>}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor={hostnameId} className={LABEL_CLASS}>
              Hostname
            </Label>
            <Input
              id={hostnameId}
              value={values.hostname}
              onChange={(e) => setValues((v) => ({ ...v, hostname: e.target.value }))}
              placeholder="e.g. 10.0.0.1"
              className="font-mono text-xs"
            />
            {errors.hostname && <p className="font-mono text-[10px] text-destructive">{errors.hostname}</p>}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor={userId} className={LABEL_CLASS}>
              User
            </Label>
            <Input
              id={userId}
              value={values.user}
              onChange={(e) => setValues((v) => ({ ...v, user: e.target.value }))}
              placeholder="optional"
              className="font-mono text-xs"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor={portId} className={LABEL_CLASS}>
              Port
            </Label>
            <Input
              id={portId}
              value={values.port}
              onChange={(e) => setValues((v) => ({ ...v, port: e.target.value }))}
              placeholder="22"
              className="font-mono text-xs"
            />
            {errors.port && <p className="font-mono text-[10px] text-destructive">{errors.port}</p>}
          </div>

          <Button onClick={() => void submit()} disabled={!isValid}>
            {host ? "Save changes" : "Add host"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm test SshHostDialog.test.tsx`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/SshHostDialog.tsx apps/desktop/src/components/organisms/SshHostDialog.test.tsx
git commit -m "feat(desktop): add SSH host add/edit dialog"
```

---

### Task 4: `ImportSshHostsDialog`

**Files:**
- Create: `apps/desktop/src/components/organisms/ImportSshHostsDialog.tsx`
- Create: `apps/desktop/src/components/organisms/ImportSshHostsDialog.test.tsx`

**Interfaces:**
- Consumes: `invoke<SshHost[]>("read_ssh_hosts")` (existing Tauri command); `useSshHosts.getState().hosts` and `useSshHosts((s) => s.importHosts)` from Task 1; `SshHost` type from `apps/desktop/src/lib/agents.ts`.
- Produces: `ImportSshHostsDialog` component, consumed by Task 5 (`SshHostsTab`).
  - `<ImportSshHostsDialog open: boolean, onOpenChange: (open: boolean) => void />`

- [ ] **Step 1: Write the failing test**

```tsx
// apps/desktop/src/components/organisms/ImportSshHostsDialog.test.tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const { mockImportHosts } = vi.hoisted(() => ({ mockImportHosts: vi.fn() }));
const mockState = vi.hoisted(() => ({
  hosts: [{ alias: "prod", hostname: "10.0.0.1" }],
  importHosts: mockImportHosts,
}));

vi.mock("@/store/sshHosts", () => ({
  useSshHosts: Object.assign(
    (sel: (s: typeof mockState) => unknown) => sel(mockState),
    { getState: () => mockState },
  ),
}));

import { ImportSshHostsDialog } from "./ImportSshHostsDialog";

beforeEach(() => {
  vi.clearAllMocks();
  mockState.hosts = [{ alias: "prod", hostname: "10.0.0.1" }];
  mockImportHosts.mockResolvedValue(undefined);
});

describe("ImportSshHostsDialog", () => {
  it("lists only hosts not already registered", async () => {
    invoke.mockResolvedValue([
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ]);
    render(<ImportSshHostsDialog open onOpenChange={vi.fn()} />);

    expect(await screen.findByLabelText("Import lab")).toBeInTheDocument();
    expect(screen.queryByLabelText("Import prod")).not.toBeInTheDocument();
  });

  it("shows an empty state when there are no new hosts to import", async () => {
    invoke.mockResolvedValue([{ alias: "prod", hostname: "10.0.0.1" }]);
    render(<ImportSshHostsDialog open onOpenChange={vi.fn()} />);

    expect(await screen.findByText("No new hosts found in ~/.ssh/config.")).toBeInTheDocument();
  });

  it("shows an error banner when read_ssh_hosts rejects", async () => {
    invoke.mockRejectedValue(new Error("boom"));
    render(<ImportSshHostsDialog open onOpenChange={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(/failed to read/i);
  });

  it("keeps import disabled until at least one host is checked, then imports the selection", async () => {
    invoke.mockResolvedValue([
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ]);
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(<ImportSshHostsDialog open onOpenChange={onOpenChange} />);

    const importButton = await screen.findByRole("button", { name: "Import selected" });
    expect(importButton).toBeDisabled();

    await user.click(screen.getByLabelText("Import lab"));
    expect(importButton).toBeEnabled();

    await user.click(importButton);

    await waitFor(() =>
      expect(mockImportHosts).toHaveBeenCalledWith([{ alias: "lab", hostname: "10.0.0.2" }]),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm test ImportSshHostsDialog.test.tsx`
Expected: FAIL with `Failed to resolve import "./ImportSshHostsDialog"`

- [ ] **Step 3: Write minimal implementation**

```tsx
// apps/desktop/src/components/organisms/ImportSshHostsDialog.tsx
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { useSshHosts } from "@/store/sshHosts";
import type { SshHost } from "@/lib/agents";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function ImportSshHostsDialog({ open, onOpenChange }: Props) {
  const importHosts = useSshHosts((s) => s.importHosts);
  const [candidates, setCandidates] = useState<SshHost[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");

  function load() {
    setStatus("loading");
    const registeredAliases = useSshHosts.getState().hosts.map((h) => h.alias);
    invoke<SshHost[]>("read_ssh_hosts")
      .then((hosts) => {
        setCandidates(hosts.filter((h) => !registeredAliases.includes(h.alias)));
        setSelected(new Set());
        setStatus("ready");
      })
      .catch(() => setStatus("error"));
  }

  useEffect(() => {
    if (open) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function toggle(alias: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(alias)) next.delete(alias);
      else next.add(alias);
      return next;
    });
  }

  async function submit() {
    const toImport = candidates.filter((h) => selected.has(h.alias));
    if (toImport.length === 0) return;
    await importHosts(toImport);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Import from SSH config
          </DialogTitle>
        </DialogHeader>

        {status === "loading" && (
          <div className="flex justify-center py-4">
            <LoadingSpinner className="size-4" />
          </div>
        )}
        {status === "error" && <ErrorBanner message="Failed to read ~/.ssh/config" onDismiss={load} />}
        {status === "ready" && candidates.length === 0 && (
          <p className="font-mono text-[10px] text-muted-foreground/50">
            No new hosts found in ~/.ssh/config.
          </p>
        )}
        {status === "ready" && candidates.length > 0 && (
          <div className="flex flex-col gap-2">
            {candidates.map((h) => (
              <label key={h.alias} className="flex items-center gap-2 font-mono text-xs">
                <input
                  type="checkbox"
                  checked={selected.has(h.alias)}
                  onChange={() => toggle(h.alias)}
                  aria-label={`Import ${h.alias}`}
                />
                <span>{h.alias}</span>
                {h.hostname && <span className="text-muted-foreground">({h.hostname})</span>}
              </label>
            ))}
            <Button onClick={() => void submit()} disabled={selected.size === 0}>
              Import selected
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm test ImportSshHostsDialog.test.tsx`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/ImportSshHostsDialog.tsx apps/desktop/src/components/organisms/ImportSshHostsDialog.test.tsx
git commit -m "feat(desktop): add SSH config import dialog"
```

---

### Task 5: `SshHostRow` molecule and `SshHostsTab` organism

**Files:**
- Create: `apps/desktop/src/components/molecules/SshHostRow.tsx`
- Create: `apps/desktop/src/components/organisms/SshHostsTab.tsx`
- Create: `apps/desktop/src/components/organisms/SshHostsTab.test.tsx`

**Interfaces:**
- Consumes: `useSshHosts` (`hosts`, `removeHost`) from Task 1; `SshHostDialog` from Task 3; `ImportSshHostsDialog` from Task 4; `RegisteredSshHost` type from Task 1.
- Produces: `SshHostsTab` component, consumed by Task 6 (`SettingsScreen`).
  - `SshHostRow({ host: RegisteredSshHost, onEdit: () => void, onRemove: () => void })` — presentational, covered indirectly via `SshHostsTab.test.tsx` (no standalone test file, per the project's "skip pure presentational" testing rule).
  - `<SshHostsTab />` — no props.

- [ ] **Step 1: Write the failing test**

```tsx
// apps/desktop/src/components/organisms/SshHostsTab.test.tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { mockRemoveHost } = vi.hoisted(() => ({ mockRemoveHost: vi.fn() }));
const mockState = vi.hoisted(() => ({
  hosts: [] as { alias: string; hostname?: string; user?: string; port?: number }[],
  removeHost: mockRemoveHost,
}));

vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: typeof mockState) => unknown) => sel(mockState),
}));

vi.mock("./SshHostDialog", () => ({
  SshHostDialog: ({ open, host }: { open: boolean; host?: { alias: string } }) =>
    open ? <div data-testid="ssh-host-dialog">{host ? `edit:${host.alias}` : "add"}</div> : null,
}));

vi.mock("./ImportSshHostsDialog", () => ({
  ImportSshHostsDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="import-dialog" /> : null,
}));

import { SshHostsTab } from "./SshHostsTab";

beforeEach(() => {
  vi.clearAllMocks();
  mockState.hosts = [];
});

describe("SshHostsTab", () => {
  it("shows an empty state when no hosts are registered", () => {
    render(<SshHostsTab />);
    expect(screen.getByText("No remote hosts registered yet.")).toBeInTheDocument();
  });

  it("lists each registered host", () => {
    mockState.hosts = [
      { alias: "prod", hostname: "10.0.0.1" },
      { alias: "lab", hostname: "10.0.0.2" },
    ];
    render(<SshHostsTab />);
    expect(screen.getByText("prod")).toBeInTheDocument();
    expect(screen.getByText("lab")).toBeInTheDocument();
  });

  it("opens the add dialog in add mode", async () => {
    const user = userEvent.setup();
    render(<SshHostsTab />);
    await user.click(screen.getByRole("button", { name: "Add host" }));
    expect(screen.getByTestId("ssh-host-dialog")).toHaveTextContent("add");
  });

  it("opens the add dialog in edit mode for a specific host", async () => {
    mockState.hosts = [{ alias: "prod", hostname: "10.0.0.1" }];
    const user = userEvent.setup();
    render(<SshHostsTab />);
    await user.click(screen.getByRole("button", { name: "Edit prod" }));
    expect(screen.getByTestId("ssh-host-dialog")).toHaveTextContent("edit:prod");
  });

  it("opens the import dialog", async () => {
    const user = userEvent.setup();
    render(<SshHostsTab />);
    await user.click(screen.getByRole("button", { name: "Import from SSH config" }));
    expect(screen.getByTestId("import-dialog")).toBeInTheDocument();
  });

  it("calls removeHost when a host's remove button is clicked", async () => {
    mockState.hosts = [{ alias: "prod", hostname: "10.0.0.1" }];
    const user = userEvent.setup();
    render(<SshHostsTab />);
    await user.click(screen.getByRole("button", { name: "Remove prod" }));
    expect(mockRemoveHost).toHaveBeenCalledWith("prod");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm test SshHostsTab.test.tsx`
Expected: FAIL with `Failed to resolve import "./SshHostsTab"`

- [ ] **Step 3: Write minimal implementation**

```tsx
// apps/desktop/src/components/molecules/SshHostRow.tsx
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RegisteredSshHost } from "@/store/sshHosts";

type Props = {
  host: RegisteredSshHost;
  onEdit: () => void;
  onRemove: () => void;
};

export function SshHostRow({ host, onEdit, onRemove }: Props) {
  return (
    <div className="flex items-center justify-between gap-2 rounded border border-border/40 px-2 py-1.5">
      <div className="flex flex-col">
        <span className="font-mono text-xs">{host.alias}</span>
        <span className="font-mono text-[10px] text-muted-foreground/60">
          {host.user ? `${host.user}@` : ""}
          {host.hostname}
          {host.port ? `:${host.port}` : ""}
        </span>
      </div>
      <div className="flex gap-1">
        <Button variant="ghost" size="icon-xs" onClick={onEdit} aria-label={`Edit ${host.alias}`}>
          <Pencil className="size-3" />
        </Button>
        <Button variant="ghost" size="icon-xs" onClick={onRemove} aria-label={`Remove ${host.alias}`}>
          <Trash2 className="size-3" />
        </Button>
      </div>
    </div>
  );
}
```

```tsx
// apps/desktop/src/components/organisms/SshHostsTab.tsx
import { useState } from "react";
import { Download, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SshHostRow } from "@/components/molecules/SshHostRow";
import { SshHostDialog } from "@/components/organisms/SshHostDialog";
import { ImportSshHostsDialog } from "@/components/organisms/ImportSshHostsDialog";
import { useSshHosts, type RegisteredSshHost } from "@/store/sshHosts";

export function SshHostsTab() {
  const hosts = useSshHosts((s) => s.hosts);
  const removeHost = useSshHosts((s) => s.removeHost);
  const [editingHost, setEditingHost] = useState<RegisteredSshHost | undefined>(undefined);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  function openAdd() {
    setEditingHost(undefined);
    setDialogOpen(true);
  }

  function openEdit(host: RegisteredSshHost) {
    setEditingHost(host);
    setDialogOpen(true);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
          SSH Hosts
        </span>
        <div className="flex gap-1.5">
          <Button variant="outline" size="xs" onClick={() => setImportOpen(true)}>
            <Download className="size-3" />
            Import from SSH config
          </Button>
          <Button variant="outline" size="xs" onClick={openAdd}>
            <Plus className="size-3" />
            Add host
          </Button>
        </div>
      </div>

      {hosts.length === 0 ? (
        <p className="font-mono text-[10px] text-muted-foreground/50">No remote hosts registered yet.</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {hosts.map((h) => (
            <SshHostRow key={h.alias} host={h} onEdit={() => openEdit(h)} onRemove={() => void removeHost(h.alias)} />
          ))}
        </div>
      )}

      <SshHostDialog open={dialogOpen} onOpenChange={setDialogOpen} host={editingHost} />
      <ImportSshHostsDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm test SshHostsTab.test.tsx`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/SshHostRow.tsx apps/desktop/src/components/organisms/SshHostsTab.tsx apps/desktop/src/components/organisms/SshHostsTab.test.tsx
git commit -m "feat(desktop): add SSH hosts settings list organism"
```

---

### Task 6: Wire the "SSH Hosts" tab into `SettingsScreen` and bootstrap the store

**Files:**
- Modify: `apps/desktop/src/components/organisms/SettingsScreen.tsx:1-30,76-102,246-249`
- Modify: `apps/desktop/src/components/organisms/SettingsScreen.test.tsx` (add one smoke test)
- Modify: `apps/desktop/src/lib/useAppBootstrap.ts:1-64`

**Interfaces:**
- Consumes: `SshHostsTab` from Task 5; `useSshHosts` from Task 1.
- Produces: nothing new — wires existing pieces into the running app.

- [ ] **Step 1: Write the failing test**

Append to `apps/desktop/src/components/organisms/SettingsScreen.test.tsx` (after the existing `describe` blocks — check the file's current structure and add at the top level, using the existing `renderSettings` helper and `setupSettings` already defined in the file):

```tsx
describe("SettingsScreen — SSH Hosts tab", () => {
  it("renders the SshHostsTab organism when the sshHosts tab is active", () => {
    setupSettings(14);
    renderSettings(vi.fn(), "sshHosts");
    expect(screen.getByText("No remote hosts registered yet.")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm test SettingsScreen.test.tsx -t "SSH Hosts tab"`
Expected: FAIL — no element with text "No remote hosts registered yet." (tab doesn't exist yet).

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/components/organisms/SettingsScreen.tsx`, add the icon import and the new tab:

```tsx
import { ArrowLeft, Check, SlidersHorizontal, Server, KeyRound, Activity, Bell, Plug, Info } from "lucide-react";
```

```tsx
import { SshHostsTab } from "@/components/organisms/SshHostsTab";
```

Add a new `TabsTrigger` right after the "machines" one (`SettingsScreen.tsx:82-85`):

```tsx
            <TabsTrigger value="machines" className="gap-2">
              <Server className="size-3.5" />
              Machines
            </TabsTrigger>
            <TabsTrigger value="sshHosts" className="gap-2">
              <KeyRound className="size-3.5" />
              SSH Hosts
            </TabsTrigger>
```

Add a new `TabsContent` right after the "machines" one (`SettingsScreen.tsx:246-248`):

```tsx
            <TabsContent value="machines" className="max-w-2xl">
              <MachineAccounts />
            </TabsContent>

            <TabsContent value="sshHosts" className="max-w-2xl">
              <SshHostsTab />
            </TabsContent>
```

In `apps/desktop/src/lib/useAppBootstrap.ts`, add the store and its load call:

```ts
import { useSshHosts } from "@/store/sshHosts";
```

```ts
  const loadSshHosts = useSshHosts((s) => s.load);
```

Add `loadSshHosts();` next to the other `load*()` calls inside the effect, and add `loadSshHosts` to the effect's dependency array:

```ts
  useEffect(() => {
    // Load backend config first so workspaces.load() uses the correct URL
    loadBackend().then(() => load());
    loadSettings();
    loadClaudeAccounts();
    loadSshHosts();
    loadMachine();
    loadMachines();
    loadRecentFiles();
    loadSessionMru();
    checkAgentAvailability();
    // Warm up highlight.js in the background so first file open is instant
    const t = setTimeout(() => { getHljs().catch(() => {}); }, 1500);
    // Probe backend every 30 s to detect reconnect and sync pending mutations
    const probeInterval = setInterval(() => { probe().catch(() => {}); }, 30_000);
    return () => {
      clearTimeout(t);
      clearInterval(probeInterval);
    };
  }, [
    load,
    loadSettings,
    loadClaudeAccounts,
    loadSshHosts,
    loadBackend,
    loadMachine,
    loadMachines,
    loadRecentFiles,
    loadSessionMru,
    probe,
    checkAgentAvailability,
  ]);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm test SettingsScreen.test.tsx`
Expected: PASS (all existing SettingsScreen tests plus the new one). Note: `useSshHosts` pulls in `LazyStore` — if the existing `SettingsScreen.test.tsx` doesn't already mock `@tauri-apps/plugin-store`, add this mock near the top of the file alongside the other `vi.mock` calls:

```ts
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn().mockResolvedValue(null);
    set = vi.fn();
    save = vi.fn();
  },
}));
```

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/SettingsScreen.tsx apps/desktop/src/components/organisms/SettingsScreen.test.tsx apps/desktop/src/lib/useAppBootstrap.ts
git commit -m "feat(desktop): add SSH Hosts tab to Settings and load the registry on boot"
```

---

### Task 7: Migrate `MachineAccounts` off `read_ssh_hosts`

**Files:**
- Modify: `apps/desktop/src/components/organisms/MachineAccounts.tsx` (full rewrite, 75 lines)
- Modify: `apps/desktop/src/components/organisms/MachineAccounts.test.tsx` (full rewrite, 122 lines)

**Interfaces:**
- Consumes: `useSshHosts((s) => s.hosts)` from Task 1, replacing `invoke<SshHost[]>("read_ssh_hosts")`.
- Produces: same `MachineAccounts` component contract (no props), now reactive to the registry instead of doing its own fetch.

- [ ] **Step 1: Write the failing test**

Replace `apps/desktop/src/components/organisms/MachineAccounts.test.tsx` entirely:

```tsx
// apps/desktop/src/components/organisms/MachineAccounts.test.tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn().mockResolvedValue(null);
    set = vi.fn();
    save = vi.fn();
  },
}));

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { MachineAccounts } from "./MachineAccounts";
import { useSshHosts } from "@/store/sshHosts";

beforeEach(() => {
  vi.clearAllMocks();
  useSshHosts.setState({ hosts: [] });
});

describe("MachineAccounts", () => {
  it("lists the local machine plus registered ssh hosts and resolves each", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod" }, { alias: "lab" }] });
    invoke.mockImplementation((cmd: string, args?: { host?: string }) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "me@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_remote_claude_account")
        return args?.host === "prod"
          ? Promise.resolve({ status: "not_installed", email: null, organizationName: null, displayName: null })
          : Promise.reject("ssh: connect timeout");
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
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

  it("queries local accounts for the local row and remote accounts per registered host", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod" }, { alias: "lab" }] });
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "me@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_remote_claude_account")
        return Promise.resolve({ status: "ok", email: "team@home.dev", organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<MachineAccounts />);

    expect(await screen.findByText("prod")).toBeInTheDocument();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("list_local_accounts"));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("list_remote_accounts", { host: "prod" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("list_remote_accounts", { host: "lab" }));
  });

  it("renders only the local machine when no hosts are registered", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "not_logged_in", email: null, organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<MachineAccounts />);
    expect(await screen.findByText("This machine")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Not logged in")).toBeInTheDocument());
    expect(screen.queryByText("prod")).not.toBeInTheDocument();
  });

  it("re-resolves accounts when the refresh button is clicked", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod" }] });
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "ok", email: "solo@home.dev", organizationName: null, displayName: null });
      if (cmd === "read_remote_claude_account")
        return Promise.resolve({ status: "ok", email: "team@home.dev", organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });

    render(<MachineAccounts />);
    await waitFor(() => expect(screen.getByText("solo@home.dev")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Refresh machines" }));

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("read_local_claude_account"));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm test MachineAccounts.test.tsx`
Expected: FAIL — `useSshHosts.setState` calls do nothing to the fetch (component still calls `invoke("read_ssh_hosts")`), so "prod"/"lab" never render before timing out.

- [ ] **Step 3: Write minimal implementation**

Replace `apps/desktop/src/components/organisms/MachineAccounts.tsx` entirely:

```tsx
// apps/desktop/src/components/organisms/MachineAccounts.tsx
import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MachineAccountRow } from "@/components/molecules/MachineAccountRow";
import { ManagedAccountsSection } from "@/components/molecules/ManagedAccountsSection";
import {
  errorAccount,
  readLocalAccount,
  readRemoteAccount,
  type ClaudeAccount,
  type MachineRow,
} from "@/lib/claudeAccount";
import { useSshHosts } from "@/store/sshHosts";

export function MachineAccounts() {
  const hosts = useSshHosts((s) => s.hosts);
  const [rows, setRows] = useState<MachineRow[]>([]);

  const resolveAccounts = useCallback(() => {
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
  }, [hosts]);

  useEffect(resolveAccounts, [resolveAccounts]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
          Machines
        </span>
        <Button variant="outline" size="icon-xs" onClick={resolveAccounts} aria-label="Refresh machines">
          <RefreshCw className="size-3" />
        </Button>
      </div>
      <div className="flex flex-col gap-1">
        {rows.map((row) => (
          <div key={row.id} className="flex flex-col gap-1">
            <MachineAccountRow row={row} />
            <ManagedAccountsSection host={row.id === "local" ? undefined : row.id} />
          </div>
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm test MachineAccounts.test.tsx`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/MachineAccounts.tsx apps/desktop/src/components/organisms/MachineAccounts.test.tsx
git commit -m "refactor(desktop): read MachineAccounts host list from the SSH hosts registry"
```

---

### Task 8: Migrate `UsageTab` off `read_ssh_hosts`

**Files:**
- Modify: `apps/desktop/src/components/organisms/UsageTab.tsx:1-126` (the `hostsStatus`/`reloadHosts` wiring and the `resolveMachines`/`useAsyncList` block)
- Modify: `apps/desktop/src/components/organisms/UsageTab.test.tsx`

**Interfaces:**
- Consumes: `useSshHosts((s) => s.hosts)` from Task 1, replacing `invoke<SshHost[]>("read_ssh_hosts")` and its `useAsyncList` wrapper.
- Produces: same `UsageTab` component contract (no props).

- [ ] **Step 1: Write the failing test**

Read the current `apps/desktop/src/components/organisms/UsageTab.test.tsx` first to see its existing mock setup for `invoke`/`read_ssh_hosts`, then replace every `invoke.mockImplementation` branch that returns `cmd === "read_ssh_hosts" ? ... : ...` with a direct `useSshHosts.setState({ hosts: [...] })` call before `render(...)`, and add the store mock:

```ts
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn().mockResolvedValue(null);
    set = vi.fn();
    save = vi.fn();
  },
}));
```

```ts
import { useSshHosts } from "@/store/sshHosts";
```

Add to the file's `beforeEach`: `useSshHosts.setState({ hosts: [] });`

For the specific test `"shows an error banner when read_ssh_hosts rejects"` (`UsageTab.test.tsx:163`): remove it — the registry can no longer fail to load, this failure mode no longer exists. Every other test that seeds `cmd === "read_ssh_hosts"` (e.g. `UsageTab.test.tsx:45`, `.stories.tsx:35,60,74,78`) instead calls `useSshHosts.setState({ hosts: [{ alias: "prod" }] })` (or `[]`) before rendering.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm test UsageTab.test.tsx`
Expected: FAIL — machines list stays empty/pending because the component still calls `invoke("read_ssh_hosts")` instead of reading `useSshHosts`.

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/components/organisms/UsageTab.tsx`, remove the `invoke`/`useAsyncList`/`SshHost` import block for hosts and replace with the registry:

Remove:
```tsx
import { invoke } from "@tauri-apps/api/core";
```
```tsx
import { useAsyncList } from "@/lib/useAsyncList";
```
```tsx
import type { SshHost } from "@/lib/agents";
```
```tsx
  const { status: hostsStatus, reload: reloadHosts } = useAsyncList<SshHost>(
    () => invoke<SshHost[]>("read_ssh_hosts"),
    { onSettled: resolveMachines },
  );
```

Add:
```tsx
import { useSshHosts } from "@/store/sshHosts";
```
```tsx
  const hosts = useSshHosts((s) => s.hosts);
  useEffect(() => resolveMachines(hosts), [hosts, resolveMachines]);
```

(`useEffect` needs importing from `"react"` — add it to the existing `import { useCallback, useMemo, useState } from "react";` line, becoming `import { useCallback, useEffect, useMemo, useState } from "react";`.)

Update the refresh button (`UsageTab.tsx:195-197`) to re-run `resolveMachines(hosts)` instead of `reloadHosts`:

```tsx
          <Button variant="outline" size="icon-xs" onClick={() => resolveMachines(hosts)} aria-label="Refresh usage">
            <RefreshCw className={`size-3 ${pending > 0 ? "animate-spin" : ""}`} />
          </Button>
```

Remove the now-dead `hostsStatus === "error"` `ErrorBanner` block (`UsageTab.tsx:201-206`) and change the loading condition (`UsageTab.tsx:208`) from `hostsStatus === "loading" && machines.length === 0` to `machines.length === 0`:

```tsx
      {machines.length === 0 ? (
        <div className="flex justify-center py-2">
          <LoadingSpinner className="size-4" />
        </div>
      ) : (
```

`ErrorBanner` import becomes unused — remove it.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm test UsageTab.test.tsx`
Expected: PASS (all tests except the removed error-banner one)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/UsageTab.tsx apps/desktop/src/components/organisms/UsageTab.test.tsx apps/desktop/src/components/organisms/UsageTab.stories.tsx
git commit -m "refactor(desktop): read UsageTab host list from the SSH hosts registry"
```

---

### Task 9: Migrate `NewWorkspacePage` off `read_ssh_hosts`

**Files:**
- Modify: `apps/desktop/src/components/NewWorkspacePage.tsx:1-159` (the `sshHosts`/`useAsyncList` wiring and its error banner)
- Modify: `apps/desktop/src/components/NewWorkspacePage.test.tsx`

**Interfaces:**
- Consumes: `useSshHosts((s) => s.hosts)` from Task 1, replacing `invoke<SshHost[]>("read_ssh_hosts")` and its `useAsyncList` wrapper.
- Produces: same `NewWorkspacePage` component contract (`{ onOpenSettings: () => void }`).

- [ ] **Step 1: Write the failing test**

In `apps/desktop/src/components/NewWorkspacePage.test.tsx`, add near the top (alongside the existing `vi.mock("@tauri-apps/api/core", ...)`):

```ts
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn().mockResolvedValue(null);
    set = vi.fn();
    save = vi.fn();
  },
}));
```

```ts
import { useSshHosts } from "@/store/sshHosts";
```

Add `useSshHosts.setState({ hosts: [] });` to the file's `beforeEach`.

Replace every test that currently does
`mockInvoke.mockImplementation((cmd: string) => cmd === "read_ssh_hosts" ? Promise.resolve([{ alias: "prod", hostname: "10.0.0.1" }]) : Promise.resolve([]))`
with `useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });` called before `render(...)` — this applies to the tests at `NewWorkspacePage.test.tsx:211-227` ("hides the secondary folders control..."), `:352+` ("switching MACHINE clears the picked folder and name"), and any other test seeding `read_ssh_hosts`.

Remove the test `"shows an error banner and retries read_ssh_hosts when dismissed"` (`NewWorkspacePage.test.tsx:332-350`) — the registry can no longer fail to load, this failure mode no longer exists.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop && pnpm test NewWorkspacePage.test.tsx`
Expected: FAIL — the "prod" option never appears in the MACHINE select because the component still reads from `invoke("read_ssh_hosts")` instead of the registry.

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/components/NewWorkspacePage.tsx`, remove:

```tsx
  const { data: sshHosts, status: sshHostsStatus, reload: reloadSshHosts } = useAsyncList<SshHost>(() =>
    invoke<SshHost[]>("read_ssh_hosts"),
  );
```

Replace with:

```tsx
  const sshHosts = useSshHosts((s) => s.hosts);
```

Update imports: remove `import { useAsyncList } from "@/lib/useAsyncList";` and `type SshHost` from the `lib/agents` import (becoming `import { type AgentId, type LaunchOptions } from "@/lib/agents";`), and add:

```tsx
import { useSshHosts } from "@/store/sshHosts";
```

`invoke` from `@tauri-apps/api/core` stays imported — it's still used by `pickLocalFolder`'s sibling calls elsewhere in the file (verify before removing; if no other `invoke` call remains in this file, remove that import too).

Remove the now-dead error banner block (`NewWorkspacePage.tsx:153-158`):

```tsx
                  {sshHostsStatus === "error" && (
                    <ErrorBanner
                      message="Failed to load remote machines — only this machine is available."
                      onDismiss={reloadSshHosts}
                    />
                  )}
```

If `ErrorBanner` has no other use in this file, remove its import too.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/desktop && pnpm test NewWorkspacePage.test.tsx`
Expected: PASS (all tests except the removed error-banner one)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/NewWorkspacePage.tsx apps/desktop/src/components/NewWorkspacePage.test.tsx
git commit -m "refactor(desktop): read NewWorkspacePage host picker from the SSH hosts registry"
```

---

### Task 10: Update docs

**Files:**
- Modify: `docs/development.md:283-289`

**Interfaces:**
- Consumes: nothing.
- Produces: nothing — documentation only.

- [ ] **Step 1: Update the "Settings → Machines tab" section**

Replace `docs/development.md:283-289`:

```markdown
## Settings → Machines tab

Lists this machine plus every `~/.ssh/config` host (`read_ssh_hosts`) and shows
each one's logged-in Claude account. The `MachineAccounts` organism fans
detection out concurrently so a slow/dead host never blocks the list; the
Refresh button re-runs it. Indicators: green = logged in, amber = not logged
in, grey = Claude Code not installed, red = connection failed.
```

with:

```markdown
## Settings → SSH Hosts tab

Remote hosts are explicitly registered, not auto-discovered — no host is
registered by default. `store/sshHosts.ts` (`useSshHosts`, persisted via
`LazyStore("ssh-hosts.json")`) is the single source of truth for every host
list in the app (Machines tab, Usage tab, New Workspace host picker). The
`SshHostsTab` organism manages the registry: "Add host" opens `SshHostDialog`
for manual entry (alias/hostname/user/port, edit and remove supported);
"Import from SSH config" opens `ImportSshHostsDialog`, which calls
`read_ssh_hosts` to parse `~/.ssh/config` and lets the user check off which
of the not-yet-registered hosts to import.

## Settings → Machines tab

Lists this machine plus every registered SSH host (from the registry above)
and shows each one's logged-in Claude account. The `MachineAccounts` organism
fans detection out concurrently so a slow/dead host never blocks the list;
the Refresh button re-runs detection (it no longer re-fetches the host list —
that comes from the registry). Indicators: green = logged in, amber = not
logged in, grey = Claude Code not installed, red = connection failed.
```

- [ ] **Step 2: Commit**

```bash
git add docs/development.md
git commit -m "docs: document the SSH hosts registry and settings tab"
```

---

## Final verification

- [ ] Run the full desktop test suite: `cd apps/desktop && pnpm test`
- [ ] Run the typecheck: `pnpm -r typecheck`
- [ ] Manually launch the app (`pnpm --filter @atelier/desktop tauri dev` from repo root, or per `docs/development.md`'s dev-loop instructions), open Settings → SSH Hosts, add a host manually, edit it, remove it, then import a host from `~/.ssh/config` if one exists — confirm the same host now appears in Settings → Machines, Settings → Usage, and the New Workspace MACHINE picker.
