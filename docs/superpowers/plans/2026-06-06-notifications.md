# Background Notifications + In-Workspace Highlight Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fire an in-app toast and/or OS system notification when a background agent becomes `blocked` or `done` (user-configurable, focus/workspace-aware), and ring the waiting session's pane inside a workspace.

**Architecture:** A pure `lib/notifications.ts` (transition detection + a notify-decision function) drives a thin `useNotificationWatcher` hook mounted in `App` that subscribes to the workspace store and dispatches the configured channels (sonner toast / Tauri notification plugin / Web Audio beep). Settings live in the existing local `useSettings` store. The pane ring is a presentational change to `SessionPane`.

**Tech Stack:** React 19 + TS + Zustand, Vitest, Tauri 2 (`tauri-plugin-notification`), sonner. Desktop package only.

**Spec:** `docs/superpowers/specs/2026-06-06-notifications-design.md`

---

## File structure

| File | Responsibility | Action |
|---|---|---|
| `apps/desktop/src/lib/notifications.ts` | `NotifyTrigger`, `Transition`, `NotificationSettings`, `diffTransitions`, `shouldNotify` — pure | Create |
| `apps/desktop/src/lib/notifications.test.ts` | branch tests for the pure logic | Create |
| `apps/desktop/src/store/settings.ts` | add `notifications` to `Settings` + defaults + persist/load | Modify |
| `apps/desktop/src/store/settings.test.ts` | notification defaults + round-trip | Create/extend |
| `apps/desktop/src/lib/useNotificationWatcher.ts` | store subscription + focus tracking + dispatch | Create |
| `apps/desktop/src/App.tsx` | mount `useNotificationWatcher()` | Modify |
| `apps/desktop/src/components/organisms/SettingsScreen.tsx` | Notifications tab | Modify |
| `apps/desktop/src/components/SessionPane.tsx` | status ring on the pane root | Modify |
| `apps/desktop/src/components/SessionPane.test.tsx` | ring render test | Modify |
| `apps/desktop/src-tauri/Cargo.toml` | `tauri-plugin-notification` | Modify |
| `apps/desktop/src-tauri/src/lib.rs` | register plugin | Modify |
| `apps/desktop/src-tauri/capabilities/default.json` | `notification:default` | Modify |
| `apps/desktop/package.json` | `@tauri-apps/plugin-notification` | Modify |

**`NotificationSettings` is the single source of truth for the settings shape — defined in `lib/notifications.ts` (Task 1) and imported by `store/settings.ts` (Task 2).**

---

### Task 1: Pure logic — `lib/notifications.ts`

**Files:**
- Create: `apps/desktop/src/lib/notifications.ts`
- Test: `apps/desktop/src/lib/notifications.test.ts`

- [ ] **Step 1: Write the failing tests**

```typescript
import { describe, it, expect } from "vitest";
import { diffTransitions, shouldNotify, type NotificationSettings } from "./notifications";
import type { WorkspaceLayout } from "@/store/workspaces";

const layout = (sessions: { sessionId: string; status: string }[]): WorkspaceLayout =>
  ({ sessions: sessions as any, direction: "horizontal", activeSessionId: "" });

const ALL_ON: NotificationSettings = {
  enabled: true, onBlocked: true, onDone: true,
  toast: true, system: true, systemOnlyWhenUnfocused: true, sound: true,
};

describe("diffTransitions", () => {
  it("detects a session changing into blocked", () => {
    const prev = { w1: layout([{ sessionId: "s1", status: "working" }]) };
    const next = { w1: layout([{ sessionId: "s1", status: "blocked" }]) };
    expect(diffTransitions(prev, next)).toEqual([{ workspaceId: "w1", sessionId: "s1", status: "blocked" }]);
  });
  it("detects a session changing into done", () => {
    const prev = { w1: layout([{ sessionId: "s1", status: "working" }]) };
    const next = { w1: layout([{ sessionId: "s1", status: "done" }]) };
    expect(diffTransitions(prev, next)).toEqual([{ workspaceId: "w1", sessionId: "s1", status: "done" }]);
  });
  it("ignores unchanged status (blocked re-fire)", () => {
    const prev = { w1: layout([{ sessionId: "s1", status: "blocked" }]) };
    const next = { w1: layout([{ sessionId: "s1", status: "blocked" }]) };
    expect(diffTransitions(prev, next)).toEqual([]);
  });
  it("ignores newly-created sessions", () => {
    const prev = { w1: layout([]) };
    const next = { w1: layout([{ sessionId: "s1", status: "blocked" }]) };
    expect(diffTransitions(prev, next)).toEqual([]);
  });
  it("ignores transitions into non-trigger states", () => {
    const prev = { w1: layout([{ sessionId: "s1", status: "blocked" }]) };
    const next = { w1: layout([{ sessionId: "s1", status: "working" }]) };
    expect(diffTransitions(prev, next)).toEqual([]);
  });
  it("handles multiple workspaces/sessions", () => {
    const prev = { w1: layout([{ sessionId: "s1", status: "working" }]), w2: layout([{ sessionId: "s2", status: "working" }]) };
    const next = { w1: layout([{ sessionId: "s1", status: "blocked" }]), w2: layout([{ sessionId: "s2", status: "done" }]) };
    expect(diffTransitions(prev, next)).toEqual([
      { workspaceId: "w1", sessionId: "s1", status: "blocked" },
      { workspaceId: "w2", sessionId: "s2", status: "done" },
    ]);
  });
});

describe("shouldNotify", () => {
  it("nothing when disabled", () => {
    expect(shouldNotify("blocked", false, false, { ...ALL_ON, enabled: false })).toEqual({ toast: false, system: false, sound: false });
  });
  it("nothing when the trigger toggle is off", () => {
    expect(shouldNotify("blocked", false, false, { ...ALL_ON, onBlocked: false })).toEqual({ toast: false, system: false, sound: false });
    expect(shouldNotify("done", false, false, { ...ALL_ON, onDone: false })).toEqual({ toast: false, system: false, sound: false });
  });
  it("suppresses entirely when actively viewing (active workspace + focused)", () => {
    expect(shouldNotify("blocked", true, true, ALL_ON)).toEqual({ toast: false, system: false, sound: false });
  });
  it("toast only when window focused", () => {
    expect(shouldNotify("blocked", false, true, { ...ALL_ON, system: false }).toast).toBe(true);
    expect(shouldNotify("blocked", false, false, { ...ALL_ON, system: false }).toast).toBe(false);
  });
  it("system honors systemOnlyWhenUnfocused", () => {
    expect(shouldNotify("blocked", false, true, { ...ALL_ON, toast: false, systemOnlyWhenUnfocused: true }).system).toBe(false);
    expect(shouldNotify("blocked", false, false, { ...ALL_ON, toast: false, systemOnlyWhenUnfocused: true }).system).toBe(true);
    expect(shouldNotify("blocked", false, true, { ...ALL_ON, toast: false, systemOnlyWhenUnfocused: false }).system).toBe(true);
  });
  it("sound only when a channel actually delivers", () => {
    expect(shouldNotify("blocked", false, false, { ...ALL_ON, toast: false, system: false }).sound).toBe(false);
    expect(shouldNotify("blocked", false, false, { ...ALL_ON, toast: false, system: true, systemOnlyWhenUnfocused: true }).sound).toBe(true);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @atelier/desktop test notifications --run`
Expected: FAIL — `Cannot find module './notifications'`.

- [ ] **Step 3: Write the implementation**

```typescript
import type { WorkspaceLayout } from "@/store/workspaces";

export type NotifyTrigger = "blocked" | "done";

export type Transition = { workspaceId: string; sessionId: string; status: NotifyTrigger };

export type NotificationSettings = {
  enabled: boolean;
  onBlocked: boolean;
  onDone: boolean;
  toast: boolean;
  system: boolean;
  systemOnlyWhenUnfocused: boolean;
  sound: boolean;
};

const TRIGGERS: NotifyTrigger[] = ["blocked", "done"];

export function diffTransitions(
  prev: Record<string, WorkspaceLayout>,
  next: Record<string, WorkspaceLayout>,
): Transition[] {
  const out: Transition[] = [];
  for (const [workspaceId, layout] of Object.entries(next)) {
    const before = prev[workspaceId];
    for (const session of layout.sessions) {
      const prevStatus = before?.sessions.find((s) => s.sessionId === session.sessionId)?.status;
      if (prevStatus === undefined) continue; // newly created
      if (prevStatus === session.status) continue; // no change
      if ((TRIGGERS as string[]).includes(session.status)) {
        out.push({ workspaceId, sessionId: session.sessionId, status: session.status as NotifyTrigger });
      }
    }
  }
  return out;
}

export function shouldNotify(
  trigger: NotifyTrigger,
  isActiveWorkspace: boolean,
  windowFocused: boolean,
  s: NotificationSettings,
): { toast: boolean; system: boolean; sound: boolean } {
  const none = { toast: false, system: false, sound: false };
  if (!s.enabled) return none;
  if (trigger === "blocked" && !s.onBlocked) return none;
  if (trigger === "done" && !s.onDone) return none;
  if (isActiveWorkspace && windowFocused) return none; // you're looking at it

  const toast = s.toast && windowFocused;
  const system = s.system && (s.systemOnlyWhenUnfocused ? !windowFocused : true);
  const sound = s.sound && (toast || system);
  return { toast, system, sound };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter @atelier/desktop test notifications --run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/notifications.ts apps/desktop/src/lib/notifications.test.ts
git commit -m "feat: notification transition detection + decision logic (#2)"
```

---

### Task 2: Settings store — notification preferences

**Files:**
- Modify: `apps/desktop/src/store/settings.ts`
- Test: `apps/desktop/src/store/settings.test.ts` (create if absent)

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/store/settings.test.ts` (mirror the repo's existing `LazyStore` mock pattern — class mock via `vi.hoisted`; check `store/workspaces.test.ts` for the exact idiom and reuse it):

```typescript
import { describe, it, expect, beforeEach, vi } from "vitest";

const mocks = vi.hoisted(() => ({ data: new Map<string, unknown>() }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    async get(key: string) { return mocks.data.get(key); }
    async set(key: string, val: unknown) { mocks.data.set(key, val); }
    async save() {}
  },
}));
vi.mock("./backend", () => ({
  useBackend: { getState: () => ({ client: { getPreferences: async () => ({}), setPreference: async () => {} } }) },
}));

import { useSettings } from "./settings";

describe("useSettings notifications", () => {
  beforeEach(() => { mocks.data.clear(); });

  it("defaults: notifications enabled, sound off", async () => {
    await useSettings.getState().load();
    const n = useSettings.getState().notifications;
    expect(n.enabled).toBe(true);
    expect(n.onBlocked).toBe(true);
    expect(n.onDone).toBe(true);
    expect(n.toast).toBe(true);
    expect(n.system).toBe(true);
    expect(n.systemOnlyWhenUnfocused).toBe(true);
    expect(n.sound).toBe(false);
  });

  it("update persists notifications and round-trips on reload", async () => {
    await useSettings.getState().load();
    const next = { ...useSettings.getState().notifications, sound: true, system: false };
    await useSettings.getState().update({ notifications: next });
    expect(useSettings.getState().notifications.sound).toBe(true);
    await useSettings.getState().load();
    expect(useSettings.getState().notifications.sound).toBe(true);
    expect(useSettings.getState().notifications.system).toBe(false);
  });

  it("load backfills missing notification keys from defaults", async () => {
    mocks.data.set("settings", { notifications: { enabled: false } });
    await useSettings.getState().load();
    const n = useSettings.getState().notifications;
    expect(n.enabled).toBe(false);      // saved value wins
    expect(n.sound).toBe(false);        // missing key backfilled from defaults
    expect(n.onBlocked).toBe(true);     // missing key backfilled
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @atelier/desktop test settings --run`
Expected: FAIL — `notifications` is undefined.

- [ ] **Step 3: Edit `settings.ts`**

1. Import the type:
```typescript
import type { NotificationSettings } from "@/lib/notifications";
```

2. Add to the `Settings` type:
```typescript
export type Settings = {
  defaultAgentId: AgentId;
  terminalFontSize: number;
  notifications: NotificationSettings;
};
```

3. Add to `DEFAULTS`:
```typescript
const DEFAULTS: Settings = {
  defaultAgentId: "claude",
  terminalFontSize: 14,
  notifications: {
    enabled: true,
    onBlocked: true,
    onDone: true,
    toast: true,
    system: true,
    systemOnlyWhenUnfocused: true,
    sound: false,
  },
};
```

4. In `load()`, replace the first `set(...)` with a deep-merge of `notifications`:
```typescript
    const saved = (await store.get<Partial<Settings>>(KEY)) ?? {};
    set({
      ...DEFAULTS,
      ...saved,
      notifications: { ...DEFAULTS.notifications, ...(saved.notifications ?? {}) },
      loaded: true,
    });
```

5. In `update()`, include `notifications` in the persisted object:
```typescript
    await store.set(KEY, {
      defaultAgentId: current.defaultAgentId,
      terminalFontSize: current.terminalFontSize,
      notifications: current.notifications,
    });
```

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter @atelier/desktop test settings --run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/store/settings.ts apps/desktop/src/store/settings.test.ts
git commit -m "feat: notification preferences in settings store (#2)"
```

---

### Task 3: Tauri notification plugin wiring

**Files:**
- Modify: `apps/desktop/src-tauri/Cargo.toml`
- Modify: `apps/desktop/src-tauri/src/lib.rs:13` (after the other `.plugin(...)` lines)
- Modify: `apps/desktop/src-tauri/capabilities/default.json`
- Modify: `apps/desktop/package.json`

No unit test — this is build/IPC wiring (verified by typecheck + cargo build).

- [ ] **Step 1: Add the Rust dependency**

In `apps/desktop/src-tauri/Cargo.toml`, under `[dependencies]`, add:
```toml
tauri-plugin-notification = "2"
```

- [ ] **Step 2: Register the plugin**

In `apps/desktop/src-tauri/src/lib.rs`, add after line 13 (`.plugin(tauri_plugin_clipboard_manager::init())` / `.plugin(tauri_plugin_http::init())` block):
```rust
        .plugin(tauri_plugin_notification::init())
```

- [ ] **Step 3: Grant the capability**

In `apps/desktop/src-tauri/capabilities/default.json`, add `"notification:default"` to the `permissions` array (e.g. after `"clipboard-manager:allow-read-image"`).

- [ ] **Step 4: Add the JS dependency**

Run from repo root:
```bash
pnpm --filter @atelier/desktop add @tauri-apps/plugin-notification
```
If `pnpm install` exits 1 with `[ERR_PNPM_IGNORED_BUILDS]`, follow the project quirk: set the listed package to `true`/`false` under `allowBuilds:` in `pnpm-workspace.yaml` and re-run.

- [ ] **Step 5: Verify it builds**

Run: `pnpm --filter @atelier/desktop exec tsc --noEmit`
Expected: clean.
Run: `cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml` (this compiles Rust; may take minutes on first build).
Expected: builds successfully.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src-tauri/Cargo.toml apps/desktop/src-tauri/src/lib.rs apps/desktop/src-tauri/capabilities/default.json apps/desktop/package.json pnpm-lock.yaml pnpm-workspace.yaml
git commit -m "feat: wire tauri-plugin-notification (#2)"
```

---

### Task 4: Watcher hook + dispatch — `useNotificationWatcher.ts`

**Files:**
- Create: `apps/desktop/src/lib/useNotificationWatcher.ts`
- Modify: `apps/desktop/src/App.tsx` (import + call the hook inside `App`)

Thin glue around the Task 1 pure logic and the Tauri/Audio side effects. No unit test (Tauri IPC + Audio are out of unit-test scope per project policy); verified by typecheck and manual smoke.

- [ ] **Step 1: Create the hook**

```typescript
// apps/desktop/src/lib/useNotificationWatcher.ts
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { useWorkspaces } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { diffTransitions, shouldNotify, type Transition } from "./notifications";

function beep() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 660;
    gain.gain.value = 0.05;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
    osc.onended = () => ctx.close();
  } catch {
    // no audio device / not allowed — ignore
  }
}

async function systemNotify(title: string, body: string) {
  let granted = await isPermissionGranted();
  if (!granted) granted = (await requestPermission()) === "granted";
  if (granted) sendNotification({ title, body });
}

export function useNotificationWatcher() {
  const focusedRef = useRef(true);

  useEffect(() => {
    let unfocus: (() => void) | undefined;
    getCurrentWindow()
      .onFocusChanged(({ payload }) => { focusedRef.current = payload; })
      .then((fn) => { unfocus = fn; });

    const unsub = useWorkspaces.subscribe((state, prev) => {
      const transitions = diffTransitions(prev.layouts, state.layouts);
      if (transitions.length === 0) return;
      const { notifications } = useSettings.getState();
      const focused = focusedRef.current;
      for (const t of transitions) {
        const decision = shouldNotify(t.status, t.workspaceId === state.activeId, focused, notifications);
        if (!decision.toast && !decision.system && !decision.sound) continue;
        const { title, body } = describe(t, state);
        if (decision.toast) toast(title, { description: body });
        if (decision.system) void systemNotify(title, body);
        if (decision.sound) beep();
      }
    });

    return () => { unsub(); unfocus?.(); };
  }, []);
}

function describe(t: Transition, state: ReturnType<typeof useWorkspaces.getState>) {
  const ws = state.workspaces.find((w) => w.id === t.workspaceId);
  const sessions = state.layouts[t.workspaceId]?.sessions ?? [];
  const idx = sessions.findIndex((s) => s.sessionId === t.sessionId);
  const session = sessions[idx];
  const label = session?.name ?? (sessions.length > 1 ? `#${String(idx + 1).padStart(2, "0")}` : "");
  const title = ws?.name ?? "Workspace";
  const what = t.status === "blocked" ? "Needs your input" : "Finished";
  const body = label ? `${label} — ${what}` : what;
  return { title, body };
}
```

> `describe` is a tiny presentational helper (< 15 lines, no props interface, file-local) — allowed inline per the project's one-component-per-file exception for small render helpers; here it's a plain function, not a component.

- [ ] **Step 2: Mount it in `App`**

In `apps/desktop/src/App.tsx`, add the import near the other `@/lib` imports:
```typescript
import { useNotificationWatcher } from "@/lib/useNotificationWatcher";
```
Inside `function App() {`, after the existing store selectors / before the effects (any top-level position in the component body works), call:
```typescript
  useNotificationWatcher();
```

- [ ] **Step 3: Verify typecheck**

Run: `pnpm --filter @atelier/desktop exec tsc --noEmit`
Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src/lib/useNotificationWatcher.ts apps/desktop/src/App.tsx
git commit -m "feat: notification watcher wired into App (#2)"
```

---

### Task 5: Settings UI — Notifications tab

**Files:**
- Modify: `apps/desktop/src/components/organisms/SettingsScreen.tsx`

Add a third settings concern. The file uses a vertical `Tabs` (General / Machines / Usage). Add a **Notifications** tab. Use native checkboxes (each with `id` + `<label htmlFor>` per the a11y rule) — no new ShadCN dependency.

- [ ] **Step 1: Add a helper row component inline at the top of the file**

Below the imports, add a small file-local toggle row (plain presentational helper, < 15 lines):
```tsx
function ToggleRow({ id, label, checked, disabled, onChange }: {
  id: string; label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={id} className={`font-mono text-xs ${disabled ? "text-muted-foreground/30" : "text-foreground/80"}`}>
        {label}
      </label>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="size-3.5 accent-amber"
      />
    </div>
  );
}
```

- [ ] **Step 2: Add the tab trigger**

In the `<TabsList>`, after `<TabsTrigger value="usage">Usage</TabsTrigger>`:
```tsx
            <TabsTrigger value="notifications">Notifications</TabsTrigger>
```

- [ ] **Step 3: Add the tab content**

After the `usage` `<TabsContent>` block, add:
```tsx
            <TabsContent value="notifications" className="flex max-w-md flex-col gap-4">
              {(() => {
                const n = settings.notifications;
                const set = (patch: Partial<typeof n>) => settings.update({ notifications: { ...n, ...patch } });
                return (
                  <>
                    <ToggleRow id="notif-enabled" label="Enable notifications" checked={n.enabled} onChange={(v) => set({ enabled: v })} />
                    <div className="flex flex-col gap-3 border-l border-border/40 pl-3">
                      <span className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">Notify when</span>
                      <ToggleRow id="notif-blocked" label="Agent is blocked" checked={n.onBlocked} disabled={!n.enabled} onChange={(v) => set({ onBlocked: v })} />
                      <ToggleRow id="notif-done" label="Agent finishes (done)" checked={n.onDone} disabled={!n.enabled} onChange={(v) => set({ onDone: v })} />
                      <span className="mt-1 font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">Delivery</span>
                      <ToggleRow id="notif-toast" label="In-app toast" checked={n.toast} disabled={!n.enabled} onChange={(v) => set({ toast: v })} />
                      <ToggleRow id="notif-system" label="System notification" checked={n.system} disabled={!n.enabled} onChange={(v) => set({ system: v })} />
                      <div className="pl-4">
                        <ToggleRow id="notif-system-unfocused" label="Only when window unfocused" checked={n.systemOnlyWhenUnfocused} disabled={!n.enabled || !n.system} onChange={(v) => set({ systemOnlyWhenUnfocused: v })} />
                      </div>
                      <ToggleRow id="notif-sound" label="Play sound" checked={n.sound} disabled={!n.enabled} onChange={(v) => set({ sound: v })} />
                    </div>
                  </>
                );
              })()}
            </TabsContent>
```

- [ ] **Step 4: Verify typecheck + existing settings test**

Run: `pnpm --filter @atelier/desktop exec tsc --noEmit`
Expected: clean.
Run: `pnpm --filter @atelier/desktop test SettingsScreen --run`
Expected: PASS (existing tests unaffected).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/SettingsScreen.tsx
git commit -m "feat: Notifications settings tab (#2)"
```

---

### Task 6: In-workspace pane ring — `SessionPane.tsx`

**Files:**
- Modify: `apps/desktop/src/components/SessionPane.tsx` (root `<div>`, around `:91-101`)
- Test: `apps/desktop/src/components/SessionPane.test.tsx`

The blocked pane already shows a banner; this adds a full-pane ring so it pops in a split. `blocked` → amber, `done` → blue.

- [ ] **Step 1: Write the failing test**

Add to `apps/desktop/src/components/SessionPane.test.tsx` (reuse the file's existing `makeSession` helper + render setup):

```typescript
it("rings the pane amber when blocked", () => {
  const { container } = renderPane(makeSession({ status: "blocked" }));
  expect(container.querySelector('[data-status-ring="blocked"]')).not.toBeNull();
});
it("rings the pane blue when done", () => {
  const { container } = renderPane(makeSession({ status: "done" }));
  expect(container.querySelector('[data-status-ring="done"]')).not.toBeNull();
});
it("no ring when working", () => {
  const { container } = renderPane(makeSession({ status: "working" }));
  expect(container.querySelector("[data-status-ring]")).toBeNull();
});
```

> If the existing test file renders via a local helper other than `renderPane`, use that helper instead — match the file's existing pattern; the assertions (querying `[data-status-ring]`) are what matters.

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @atelier/desktop test SessionPane --run`
Expected: FAIL — no element with `data-status-ring`.

- [ ] **Step 3: Add the ring to the root div**

In `SessionPane.tsx`, compute the ring and apply it to the root `<div>` (the one with `onClick={onFocus}`). Add this just before the `return (`:
```tsx
  const ring =
    session.status === "blocked"
      ? { color: "var(--amber)", glow: "var(--amber-glow)" }
      : session.status === "done"
      ? { color: "rgb(56 189 248)", glow: "rgb(56 189 248 / 0.5)" }
      : null;
```
Then on the root `<div>`, add a `data-status-ring` attribute and a `boxShadow` when `ring` is set. Merge with the existing `style` (which currently holds the dnd transform):
```tsx
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        ...(ring ? { boxShadow: `inset 0 0 0 1px ${ring.color}, 0 0 8px ${ring.glow}` } : {}),
      }}
      data-status-ring={ring ? session.status : undefined}
```
(The existing active top-glow line stays untouched — it's a separate element and remains the focus indicator.)

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter @atelier/desktop test SessionPane --run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/SessionPane.test.tsx
git commit -m "feat: ring the waiting/done session pane (#2)"
```

---

### Task 7: Full verification + docs

**Files:**
- Modify: `docs/architecture.md` (Agent status section — add the notification consumer)

- [ ] **Step 1: Full gate**

Run: `pnpm -r typecheck && pnpm -r test`
Expected: all packages clean/green.

- [ ] **Step 2: Manual smoke (dev loop)**

Run `pnpm tauri:dev` from `apps/desktop/`. With two workspaces: launch an agent in one, switch to the other. Confirm: a `[y/n]` prompt in the background workspace fires a toast (when window focused) or an OS notification (when you click away to another app); the waiting pane shows an amber ring; toggling settings (disable system, enable sound, etc.) changes behavior; viewing the workspace suppresses its own notifications. (Manual — not CI. This is also where the OS-permission prompt first appears.)

- [ ] **Step 3: Update architecture doc**

In `docs/architecture.md`, under the **Agent status** section, add a short paragraph: status *transitions* are consumed by `useNotificationWatcher` (mounted in `App`), which uses `diffTransitions` + `shouldNotify` (`lib/notifications.ts`) to fire sonner toasts / `tauri-plugin-notification` OS notifications / a Web Audio beep per the local `useSettings.notifications` prefs, with workspace/focus-aware suppression; `SessionPane` rings the blocked/done pane.

- [ ] **Step 4: Commit**

```bash
git add docs/architecture.md
git commit -m "docs: notifications in architecture.md (#2)"
```

---

## Self-review notes

- **Spec coverage:** settings shape (Task 2 + the `NotificationSettings` type in Task 1), `diffTransitions`/`shouldNotify` (Task 1), watcher + dispatch + focus tracking + content (Task 4), Tauri plugin wiring (Task 3), settings UI with all toggles + indented/disabled sub-toggle (Task 5), pane ring blocked/done (Task 6), tests (Tasks 1/2/6), docs (Task 7). No gaps.
- **Type consistency:** `NotificationSettings` defined once (Task 1), imported in Task 2 and used in Tasks 4/5. `Transition`/`NotifyTrigger` consistent across Tasks 1 and 4. `diffTransitions(prev, next)` and `shouldNotify(trigger, isActiveWorkspace, windowFocused, settings)` signatures identical wherever referenced.
- **Known soft spot:** `useNotificationWatcher` dispatch (Tauri/Audio) is untested by policy; the testable logic is fully extracted into Task 1. The OS-permission grant + the focus/system behavior are validated in the Task 7 manual smoke.
