# Agent Launch Controls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user pick a model, toggle plan mode, and pass extra `claude` flags from the UI, with a global default → per-workspace default → per-launch override cascade, threaded into `buildCommand`.

**Architecture:** A single `LaunchOptions` shape flows through three stores (settings global, workspace default, session resolved) and into `buildCommand`, which appends ordered flags to the `claude` invocation (local `pwsh -Command` string and the remote base64 bash script). One reusable `LaunchControls` molecule renders the controls in three surfaces. Everything runs on the existing terminal/PTY path — no Agent SDK.

**Tech Stack:** React 19 + TypeScript, Zustand stores over `@tauri-apps/plugin-store` `LazyStore`, Vitest + `@testing-library/react`, shadcn/ui (radix-nova).

**Spec:** `docs/superpowers/specs/2026-06-07-agent-launch-controls-design.md`

**Conventions:** Run all commands from `apps/desktop/`. Test runner: `pnpm vitest run <path>`. Type check: `pnpm -r typecheck` (repo root). Commit after every task.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `src/lib/agents.ts` | `LaunchOptions` type, `buildLaunchArgs`, `resolveLaunchOptions`, `buildCommand` 5th param |
| `src/lib/workspaceTypes.ts` | `Session.launchOptions?` field |
| `src/lib/sessionRestore.ts` | thread `launchOptions` through the blueprint |
| `src/store/workspaces.ts` | `Workspace.launchDefaults?`, `updateLaunchDefaults`, resolve-on-add, keep out of backend patch |
| `src/store/settings.ts` | `Settings.defaultLaunchOptions?` |
| `src/components/molecules/LaunchControls.tsx` | reusable control group (model/plan/extra-args) |
| `src/components/ui/popover.tsx` | shadcn popover (added via CLI) |
| `src/components/organisms/SettingsScreen.tsx` | "Default launch options" in General tab |
| `src/components/NewWorkspacePage.tsx` | collapsible workspace launch-defaults, seeded from global |
| `src/App.tsx` | split-button + popover; pass `session.launchOptions` to `buildCommand` |

---

## Task 1: `LaunchOptions` type + `buildLaunchArgs` + `buildCommand` threading

**Files:**
- Modify: `src/lib/agents.ts`
- Test: `src/lib/agents.test.ts`

- [ ] **Step 1: Write failing tests** — append inside the existing `describe("buildCommand", …)` in `src/lib/agents.test.ts`. Add at the end of the file a new import-free block (uses the existing `decodeRemoteScript` helper):

```ts
describe("launch options", () => {
  it("local: no options leaves args byte-for-byte unchanged", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, {});
    expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", "claude"]);
  });

  it("local: model composes a single -Command string", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, { model: "sonnet" });
    expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", "claude --model sonnet"]);
  });

  it("local: plan mode adds --permission-mode plan", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, { planMode: true });
    expect(result.args[3]).toBe("claude --permission-mode plan");
  });

  it("local: extraArgs are appended raw, last, in fixed order", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, {
      model: "opus",
      planMode: true,
      extraArgs: "--append-system-prompt foo",
    });
    expect(result.args[3]).toBe("claude --model opus --permission-mode plan --append-system-prompt foo");
  });

  it("local: a custom model id passes through", () => {
    const result = buildCommand("claude", "/p", undefined, undefined, { model: "claude-opus-4-8" });
    expect(result.args[3]).toBe("claude --model claude-opus-4-8");
  });

  it("remote: flags are appended to claude inside the decoded script", () => {
    const result = buildCommand("claude", "/srv", "host", undefined, { model: "sonnet", planMode: true });
    expect(decodeRemoteScript(result.args[3])).toContain("claude --model sonnet --permission-mode plan");
  });

  it("remote: no options leaves the script ending in bare claude", () => {
    const decoded = decodeRemoteScript(buildCommand("claude", "/srv", "host", undefined, {}).args[3]);
    expect(decoded).toMatch(/&& claude$/);
  });
});
```

- [ ] **Step 2: Run tests, verify they fail**

Run: `pnpm vitest run src/lib/agents.test.ts`
Expected: FAIL — `buildCommand` ignores the 5th argument (composed-string assertions fail).

- [ ] **Step 3: Implement** — in `src/lib/agents.ts`, add the type and helper above `buildCommand`, and thread it through. Replace the existing `buildCommand` body:

```ts
export type LaunchOptions = {
  model?: string;
  planMode?: boolean;
  extraArgs?: string;
};

// Ordered claude flags from launch options. extraArgs is appended raw (one
// trailing token) so the user's own quoting survives.
function buildLaunchArgs(launch?: LaunchOptions): string[] {
  if (!launch) return [];
  const out: string[] = [];
  if (launch.model?.trim()) out.push("--model", launch.model.trim());
  if (launch.planMode) out.push("--permission-mode", "plan");
  if (launch.extraArgs?.trim()) out.push(launch.extraArgs.trim());
  return out;
}

export function buildCommand(
  agentId: AgentId,
  folder: string,
  remoteHost?: string,
  statusPath?: string,
  launch?: LaunchOptions,
): CommandSpec {
  const agent = AGENTS[agentId];
  const launchArgs = buildLaunchArgs(launch);
  const agentCmd = agent.args[agent.args.length - 1];
  const claudeLine = launchArgs.length ? `${agentCmd} ${launchArgs.join(" ")}` : agentCmd;

  if (remoteHost) {
    const prefix = statusPath
      ? `export ATELIER_STATUS_FILE=${statusPath}; mkdir -p "$(dirname "$ATELIER_STATUS_FILE")"; `
      : "";
    return {
      command: "ssh",
      args: ["-t", "--", remoteHost, remoteBashScript(`${prefix}cd '${escapeSingleQuotes(folder)}' && ${claudeLine}`)],
      cwd: undefined,
    };
  }
  const args = launchArgs.length ? [...agent.args.slice(0, -1), claudeLine] : agent.args;
  return { command: agent.command, args, cwd: folder };
}
```

- [ ] **Step 4: Run tests, verify pass**

Run: `pnpm vitest run src/lib/agents.test.ts`
Expected: PASS (all new + all pre-existing `buildCommand`/`buildTerminalCommand` tests).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/agents.ts apps/desktop/src/lib/agents.test.ts
git commit -m "feat(#39): thread LaunchOptions into buildCommand"
```

---

## Task 2: `resolveLaunchOptions`

**Files:**
- Modify: `src/lib/agents.ts`
- Test: `src/lib/agents.test.ts`

- [ ] **Step 1: Write failing test** — append to `src/lib/agents.test.ts`. Add `resolveLaunchOptions` to the import on line 2: `import { buildCommand, buildTerminalCommand, resolveLaunchOptions } from "./agents";`

```ts
describe("resolveLaunchOptions", () => {
  it("returns defaults when no override", () => {
    expect(resolveLaunchOptions({ model: "opus", planMode: true }, undefined)).toEqual({
      model: "opus", planMode: true, extraArgs: undefined,
    });
  });

  it("override fields win per-field", () => {
    expect(resolveLaunchOptions({ model: "opus", extraArgs: "-a" }, { model: "sonnet" })).toEqual({
      model: "sonnet", planMode: undefined, extraArgs: "-a",
    });
  });

  it("an explicit planMode:false override beats a default of true", () => {
    expect(resolveLaunchOptions({ planMode: true }, { planMode: false }).planMode).toBe(false);
  });

  it("handles both undefined", () => {
    expect(resolveLaunchOptions(undefined, undefined)).toEqual({
      model: undefined, planMode: undefined, extraArgs: undefined,
    });
  });
});
```

- [ ] **Step 2: Run, verify fail**

Run: `pnpm vitest run src/lib/agents.test.ts`
Expected: FAIL — `resolveLaunchOptions is not a function`.

- [ ] **Step 3: Implement** — add to `src/lib/agents.ts` after `buildLaunchArgs`:

```ts
// Per-field reconciliation: an override field wins when present (including an
// explicit `false`); otherwise fall back to the default.
export function resolveLaunchOptions(
  defaults?: LaunchOptions,
  override?: LaunchOptions,
): LaunchOptions {
  return {
    model: override?.model ?? defaults?.model,
    planMode: override?.planMode ?? defaults?.planMode,
    extraArgs: override?.extraArgs ?? defaults?.extraArgs,
  };
}
```

- [ ] **Step 4: Run, verify pass**

Run: `pnpm vitest run src/lib/agents.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/agents.ts apps/desktop/src/lib/agents.test.ts
git commit -m "feat(#39): add resolveLaunchOptions"
```

---

## Task 3: `Session.launchOptions` + blueprint round-trip

**Files:**
- Modify: `src/lib/workspaceTypes.ts`, `src/lib/sessionRestore.ts`
- Test: `src/lib/sessionRestore.test.ts`

- [ ] **Step 1: Add the field to the `Session` type** — `src/lib/workspaceTypes.ts`, add an import and a field:

```ts
import type { SessionStatus } from "@/lib/sessionStatus";
import type { LaunchOptions } from "@/lib/agents";

export type Session = {
  sessionId: string;
  kind: "agent" | "terminal";
  status: SessionStatus;
  name?: string;
  epoch?: number;
  launchOptions?: LaunchOptions;
};
```

- [ ] **Step 2: Write failing test** — append to `src/lib/sessionRestore.test.ts`:

```ts
it("round-trips launchOptions on a leaf through blueprint + rehydrate", () => {
  const layout = {
    root: makeLeaf({
      sessionId: "s1", kind: "agent", status: "working",
      launchOptions: { model: "sonnet", planMode: true },
    }),
    activeSessionId: "s1",
  };
  const bp = toBlueprint(layout);
  const back = rehydrate(bp);
  const leaf = collectLeaves(back.root)[0];
  expect(leaf.session.launchOptions).toEqual({ model: "sonnet", planMode: true });
});
```

If `makeLeaf`/`collectLeaves`/`toBlueprint`/`rehydrate` are not already imported in that test file, add: `import { makeLeaf, collectLeaves } from "@/lib/paneTree";` and ensure `toBlueprint, rehydrate` are imported from `./sessionRestore`.

- [ ] **Step 3: Run, verify fail**

Run: `pnpm vitest run src/lib/sessionRestore.test.ts`
Expected: FAIL — `launchOptions` is dropped (undefined after rehydrate).

- [ ] **Step 4: Implement** — `src/lib/sessionRestore.ts`. Add `launchOptions` to the leaf blueprint shape and thread it both ways:

```ts
export type RestorableNode =
  | { type: "leaf"; kind: Session["kind"]; name?: string; launchOptions?: import("@/lib/agents").LaunchOptions }
  | { type: "split"; direction: SplitDirection; sizes: number[]; children: RestorableNode[] };
```

In `nodeToBlueprint`, the leaf branch:

```ts
if (node.type === "leaf") {
  return { type: "leaf", kind: node.session.kind, name: node.session.name, launchOptions: node.session.launchOptions };
}
```

In `blueprintToNode`, the leaf branch:

```ts
if (bp.type === "leaf") {
  return makeLeaf({ sessionId: crypto.randomUUID(), kind: bp.kind, status: "working", name: bp.name, epoch: 0, launchOptions: bp.launchOptions });
}
```

- [ ] **Step 5: Run, verify pass**

Run: `pnpm vitest run src/lib/sessionRestore.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts apps/desktop/src/lib/sessionRestore.ts apps/desktop/src/lib/sessionRestore.test.ts
git commit -m "feat(#39): persist Session.launchOptions through the blueprint"
```

---

## Task 4: workspaces store — `launchDefaults`, resolve-on-add, `updateLaunchDefaults`

**Files:**
- Modify: `src/store/workspaces.ts`
- Test: `src/store/workspaces.test.ts`

- [ ] **Step 1: Write failing tests** — append inside the existing top-level `describe` in `src/store/workspaces.test.ts` (reuse the file's existing `vi.hoisted` `LazyStore` class mock and `useWorkspaces` import — do not add a new mock harness):

```ts
it("create stores launchDefaults and keeps them local (not in backend patch)", async () => {
  const id = await useWorkspaces.getState().create({
    name: "w", folder: "/p", agentId: "claude",
    launchDefaults: { model: "opus" },
  });
  const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id)!;
  expect(ws.launchDefaults).toEqual({ model: "opus" });
});

it("updateLaunchDefaults patches the workspace", async () => {
  const id = await useWorkspaces.getState().create({ name: "w", folder: "/p", agentId: "claude" });
  await useWorkspaces.getState().updateLaunchDefaults(id, { planMode: true });
  const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id)!;
  expect(ws.launchDefaults).toEqual({ planMode: true });
});

it("addSession resolves launchOptions from workspace defaults", () => {
  const store = useWorkspaces.getState();
  // create + open a workspace with defaults, then add an agent session
  // (use the store's own create/open; assert the new leaf carries resolved options)
});
```

> Note for the implementer: the third test needs an opened workspace with a layout. Follow the existing pattern in `workspaces.test.ts` for opening a workspace and reading `layouts[id].root` via `collectLeaves`. Assert the newly-added agent leaf's `session.launchOptions` equals the workspace `launchDefaults` (`{ model: "opus" }`). If the existing test file already has a helper to open a workspace, reuse it; otherwise call `create` → `open` → `addSession` and read `collectLeaves(useWorkspaces.getState().layouts[id].root)`.

- [ ] **Step 2: Run, verify fail**

Run: `pnpm vitest run src/store/workspaces.test.ts`
Expected: FAIL — `launchDefaults`/`updateLaunchDefaults` don't exist; added sessions have no `launchOptions`.

- [ ] **Step 3: Implement** — `src/store/workspaces.ts`:

  a. Import the resolver and type at the top:
  ```ts
  import { resolveLaunchOptions, type LaunchOptions } from "@/lib/agents";
  ```

  b. Add to the `Workspace` type:
  ```ts
  launchDefaults?: LaunchOptions;
  ```

  c. `makeSession` — accept and store launch options:
  ```ts
  function makeSession(kind: "agent" | "terminal" = "agent", launchOptions?: LaunchOptions): Session {
    return { sessionId: crypto.randomUUID(), kind, status: "working", launchOptions };
  }
  ```

  d. `addSessionOfKind` — accept an override and resolve for agent panes. Change the signature and the `makeSession` call:
  ```ts
  function addSessionOfKind(
    set: StoreApi<State>["setState"],
    workspaceId: string,
    kind: Session["kind"],
    override?: LaunchOptions,
  ) {
    const direction: SplitDirection = kind === "terminal" ? "horizontal" : "vertical";
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    let nextWorkspaces: Workspace[] | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const ws = s.workspaces.find((w) => w.id === workspaceId);
      const launchOptions = kind === "agent" ? resolveLaunchOptions(ws?.launchDefaults, override) : undefined;
      const session = makeSession(kind, launchOptions);
      const root: PaneNode = splitOrSeed(layout, layout.activeSessionId, direction, session);
      nextWorkspaces = s.workspaces.map((w) =>
        w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
      );
      nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
      return { workspaces: nextWorkspaces, layouts: nextLayouts };
    });
    if (nextWorkspaces) void persistCache(nextWorkspaces);
    if (nextLayouts) void persistSessions(nextLayouts, useWorkspaces.getState().restorable);
  }
  ```

  e. Update the `State` type and actions for `addSession` + `updateLaunchDefaults`:
  ```ts
  // in State:
  create: (input: { name: string; folder: string; agentId: AgentId; remoteHost?: string; env?: Record<string, string>; launchDefaults?: LaunchOptions }) => Promise<string>;
  updateLaunchDefaults: (workspaceId: string, launchDefaults: LaunchOptions) => Promise<void>;
  addSession: (workspaceId: string, override?: LaunchOptions) => void;
  ```
  ```ts
  // in the store body:
  addSession: (workspaceId, override) => addSessionOfKind(set, workspaceId, "agent", override),
  ```

  f. `create` — accept and store `launchDefaults` (destructure it and add to the `ws` object). It is intentionally NOT added to `toBackendPatch`, so it stays local:
  ```ts
  create: async ({ name, folder, agentId, remoteHost, env, launchDefaults }) => {
    const id = crypto.randomUUID();
    const ws: Workspace = { id, name, folder, agentId, remoteHost, env, launchDefaults, createdAt: Date.now(), sessionCount: 0 };
    // …rest unchanged…
  },
  ```

  g. Add `updateLaunchDefaults` next to `updateEnv` (local-only, mirrors `updateEnv`):
  ```ts
  updateLaunchDefaults: async (workspaceId, launchDefaults) => {
    const hasAny = !!(launchDefaults.model || launchDefaults.planMode || launchDefaults.extraArgs);
    const next = get().workspaces.map((w) =>
      w.id === workspaceId ? { ...w, launchDefaults: hasAny ? launchDefaults : undefined } : w,
    );
    set({ workspaces: next });
    await persistCache(next);
  },
  ```

- [ ] **Step 4: Run, verify pass**

Run: `pnpm vitest run src/store/workspaces.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(#39): workspace launchDefaults + resolve on session add"
```

---

## Task 5: settings store — global `defaultLaunchOptions`

**Files:**
- Modify: `src/store/settings.ts`
- Test: `src/store/settings.test.ts`

- [ ] **Step 1: Write failing test** — append inside the existing `describe` in `src/store/settings.test.ts` (reuse its existing mock harness):

```ts
it("persists and exposes defaultLaunchOptions", async () => {
  await useSettings.getState().update({ defaultLaunchOptions: { model: "sonnet", planMode: true } });
  expect(useSettings.getState().defaultLaunchOptions).toEqual({ model: "sonnet", planMode: true });
});
```

- [ ] **Step 2: Run, verify fail**

Run: `pnpm vitest run src/store/settings.test.ts`
Expected: FAIL — `defaultLaunchOptions` not on state / not persisted.

- [ ] **Step 3: Implement** — `src/store/settings.ts`:

  a. Import the type: `import type { AgentId, LaunchOptions } from "@/lib/agents";` (extend the existing `AgentId` import).

  b. Add to the `Settings` type: `defaultLaunchOptions?: LaunchOptions;`

  c. Add to `DEFAULTS`: `defaultLaunchOptions: undefined,`

  d. In `update`, add the field to the persisted object passed to `store.set(KEY, { … })`:
  ```ts
  defaultLaunchOptions: current.defaultLaunchOptions,
  ```

  (`load` already spreads `...saved`, so the loaded value is picked up automatically.)

- [ ] **Step 4: Run, verify pass**

Run: `pnpm vitest run src/store/settings.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/store/settings.ts apps/desktop/src/store/settings.test.ts
git commit -m "feat(#39): global defaultLaunchOptions setting"
```

---

## Task 6: `LaunchControls` molecule

**Files:**
- Create: `src/components/molecules/LaunchControls.tsx`
- Test: `src/components/molecules/LaunchControls.test.tsx`

- [ ] **Step 1: Write failing test** — `src/components/molecules/LaunchControls.test.tsx`:

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { LaunchControls } from "./LaunchControls";

describe("LaunchControls", () => {
  it("toggling plan mode emits planMode:true", () => {
    const onChange = vi.fn();
    render(<LaunchControls value={{}} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText(/plan mode/i));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ planMode: true }));
  });

  it("typing extra args emits extraArgs", () => {
    const onChange = vi.fn();
    render(<LaunchControls value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/extra arguments/i), { target: { value: "--verbose" } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ extraArgs: "--verbose" }));
  });

  it("renders a custom model in the custom text field", () => {
    render(<LaunchControls value={{ model: "claude-opus-4-8" }} onChange={() => {}} />);
    expect(screen.getByLabelText(/custom model/i)).toHaveValue("claude-opus-4-8");
  });
});
```

- [ ] **Step 2: Run, verify fail**

Run: `pnpm vitest run src/components/molecules/LaunchControls.test.tsx`
Expected: FAIL — module does not exist.

- [ ] **Step 3: Implement** — `src/components/molecules/LaunchControls.tsx`:

```tsx
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleRow } from "@/components/molecules/ToggleRow";
import type { LaunchOptions } from "@/lib/agents";

const ALIASES = ["opus", "sonnet", "haiku"] as const;
const DEFAULT = "__default__";
const CUSTOM = "__custom__";

function selectValue(model?: string): string {
  if (!model) return DEFAULT;
  return (ALIASES as readonly string[]).includes(model) ? model : CUSTOM;
}

export function LaunchControls({
  value,
  onChange,
}: {
  value: LaunchOptions;
  onChange: (next: LaunchOptions) => void;
}) {
  const sel = selectValue(value.model);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="launch-model" className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
          Model
        </Label>
        <Select
          value={sel}
          onValueChange={(v) =>
            onChange({ ...value, model: v === DEFAULT ? undefined : v === CUSTOM ? (value.model ?? "") : v })
          }
        >
          <SelectTrigger id="launch-model" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={DEFAULT}>Default</SelectItem>
            <SelectItem value="opus">Opus</SelectItem>
            <SelectItem value="sonnet">Sonnet</SelectItem>
            <SelectItem value="haiku">Haiku</SelectItem>
            <SelectItem value={CUSTOM}>Custom…</SelectItem>
          </SelectContent>
        </Select>
        {sel === CUSTOM && (
          <Input
            aria-label="Custom model ID"
            value={value.model ?? ""}
            onChange={(e) => onChange({ ...value, model: e.target.value })}
            placeholder="claude-opus-4-8"
            className="font-mono text-xs"
          />
        )}
      </div>

      <ToggleRow
        id="launch-plan-mode"
        label="Plan mode"
        checked={!!value.planMode}
        onChange={(v) => onChange({ ...value, planMode: v })}
      />

      <div className="flex flex-col gap-2">
        <Label htmlFor="launch-extra-args" className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
          Extra arguments
        </Label>
        <Input
          id="launch-extra-args"
          value={value.extraArgs ?? ""}
          onChange={(e) => onChange({ ...value, extraArgs: e.target.value })}
          placeholder="--append-system-prompt …"
          className="font-mono text-xs"
        />
      </div>
    </div>
  );
}
```

> `ToggleRow`'s prop contract is `{ id, label, checked, onChange }` (see `src/components/molecules/ToggleRow.tsx` usage in `SettingsScreen.tsx`). The `aria-label`/`htmlFor` on every field satisfies the project's accessibility rule.

- [ ] **Step 4: Run, verify pass**

Run: `pnpm vitest run src/components/molecules/LaunchControls.test.tsx`
Expected: PASS. If the `ToggleRow` label isn't found by `getByLabelText(/plan mode/i)`, confirm `ToggleRow` renders an input associated with its `label` text; adjust the query to `screen.getByText(/plan mode/i)`'s associated control as needed.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/LaunchControls.tsx apps/desktop/src/components/molecules/LaunchControls.test.tsx
git commit -m "feat(#39): LaunchControls molecule"
```

---

## Task 7: Settings screen — "Default launch options"

**Files:**
- Modify: `src/components/organisms/SettingsScreen.tsx`

- [ ] **Step 1: Add the control group** — in the General `TabsContent` (after the "Default agent" block, before "Backend URL"), insert:

```tsx
{/* Default launch options */}
<div className="flex flex-col gap-2">
  <Label className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
    Default launch options
  </Label>
  <LaunchControls
    value={settings.defaultLaunchOptions ?? {}}
    onChange={(next) => settings.update({ defaultLaunchOptions: next })}
  />
</div>
```

Add the import at the top: `import { LaunchControls } from "@/components/molecules/LaunchControls";`

- [ ] **Step 2: Type-check**

Run (repo root): `pnpm -r typecheck`
Expected: PASS.

- [ ] **Step 3: Verify existing SettingsScreen test still passes**

Run: `pnpm vitest run src/components/organisms/SettingsScreen.test.tsx`
Expected: PASS (no behavior removed). If the test asserts an exact set of General-tab fields, extend it to include the new group.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src/components/organisms/SettingsScreen.tsx apps/desktop/src/components/organisms/SettingsScreen.test.tsx
git commit -m "feat(#39): default launch options in Settings"
```

---

## Task 8: New Workspace form — workspace launch defaults

**Files:**
- Modify: `src/components/NewWorkspacePage.tsx`

- [ ] **Step 1: Add state + UI** — in `NewWorkspacePage`:

  a. Read the global default and add state:
  ```ts
  const defaultLaunchOptions = useSettings((s) => s.defaultLaunchOptions);
  const [launchDefaults, setLaunchDefaults] = useState<LaunchOptions>(defaultLaunchOptions ?? {});
  const [showLaunch, setShowLaunch] = useState(false);
  ```
  Imports: `import { LaunchControls } from "@/components/molecules/LaunchControls";` and add `type LaunchOptions` to the existing `@/lib/agents` import.

  b. Pass into `create` in `submit`:
  ```ts
  const id = await create({ name: name.trim(), folder, agentId, remoteHost, launchDefaults });
  ```

  c. Add a collapsible section after the AGENT `FormRow`, before the LAUNCH button:
  ```tsx
  <button
    type="button"
    onClick={() => setShowLaunch((v) => !v)}
    className="text-left font-mono text-[10px] tracking-[0.2em] text-muted-foreground/60 uppercase hover:text-muted-foreground"
  >
    {showLaunch ? "▾" : "▸"} Launch defaults (optional)
  </button>
  {showLaunch && <LaunchControls value={launchDefaults} onChange={setLaunchDefaults} />}
  ```

- [ ] **Step 2: Type-check**

Run (repo root): `pnpm -r typecheck`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add apps/desktop/src/components/NewWorkspacePage.tsx
git commit -m "feat(#39): workspace launch defaults in New Workspace form"
```

---

## Task 9: Launch popover (split-button) + wire `buildCommand`

**Files:**
- Create: `src/components/ui/popover.tsx` (via CLI)
- Create: `src/components/molecules/LaunchPopover.tsx`
- Modify: `src/App.tsx`

- [ ] **Step 1: Add the shadcn popover primitive**

Run (from `apps/desktop/`): `pnpm dlx shadcn@latest add popover -y`
Expected: creates `src/components/ui/popover.tsx`. If `pnpm install` reports `ERR_PNPM_IGNORED_BUILDS`, no new build-scripted dep was added by popover; re-run is unnecessary — `@radix-ui/react-popover` has no postinstall.

- [ ] **Step 2: Create the popover wrapper** — `src/components/molecules/LaunchPopover.tsx`:

```tsx
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { ToggleRow } from "@/components/molecules/ToggleRow";
import { LaunchControls } from "@/components/molecules/LaunchControls";
import type { LaunchOptions } from "@/lib/agents";

export function LaunchPopover({
  defaults,
  onLaunch,
  onSaveDefault,
}: {
  defaults: LaunchOptions;
  onLaunch: (options: LaunchOptions) => void;
  onSaveDefault: (options: LaunchOptions) => void;
}) {
  const [open, setOpen] = useState(false);
  const [opts, setOpts] = useState<LaunchOptions>(defaults);
  const [saveDefault, setSaveDefault] = useState(false);

  // Re-seed from workspace defaults each time the popover opens.
  function onOpenChange(next: boolean) {
    if (next) { setOpts(defaults); setSaveDefault(false); }
    setOpen(next);
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" title="New session with options" aria-label="New session with options">
          <ChevronDown className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 flex flex-col gap-4" align="end">
        <LaunchControls value={opts} onChange={setOpts} />
        <ToggleRow id="launch-save-default" label="Save as workspace default" checked={saveDefault} onChange={setSaveDefault} />
        <Button
          size="sm"
          onClick={() => {
            if (saveDefault) onSaveDefault(opts);
            onLaunch(opts);
            setOpen(false);
          }}
        >
          Launch
        </Button>
      </PopoverContent>
    </Popover>
  );
}
```

- [ ] **Step 3: Wire into `App.tsx`** — three edits:

  a. Imports:
  ```ts
  import { LaunchPopover } from "@/components/molecules/LaunchPopover";
  ```
  Pull `updateLaunchDefaults` and the active workspace from the store near the other selectors:
  ```ts
  const updateLaunchDefaults = useWorkspaces((s) => s.updateLaunchDefaults);
  const workspaces = useWorkspaces((s) => s.workspaces);
  ```

  b. Next to the existing "New session" toolbar button (around `App.tsx:291`), add the caret popover (keep the plain "+" button instant). After the `<Button …><Plus/></Button>` for new session, add:
  ```tsx
  {activeId && (
    <LaunchPopover
      defaults={workspaces.find((w) => w.id === activeId)?.launchDefaults ?? {}}
      onLaunch={(opts) => addSession(activeId, opts)}
      onSaveDefault={(opts) => updateLaunchDefaults(activeId, opts)}
    />
  )}
  ```

  c. Pass the session's resolved options into `buildCommand` (around `App.tsx:381`):
  ```ts
  : buildCommand(ws.agentId, ws.folder, ws.remoteHost, remoteStatus, session.launchOptions);
  ```

  The keyboard shortcut (`Ctrl+Shift+T` → `addSession(activeId)`) and plain "+" stay instant and unchanged — they pass no override, so the store resolves to the workspace defaults.

- [ ] **Step 4: Type-check + full test run**

Run (repo root): `pnpm -r typecheck`
Run (from `apps/desktop/`): `pnpm vitest run`
Expected: PASS. Fix any SessionPane/App render test that now needs the extra `buildCommand` arg.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/ui/popover.tsx apps/desktop/src/components/molecules/LaunchPopover.tsx apps/desktop/src/App.tsx apps/desktop/package.json
git commit -m "feat(#39): launch popover + thread launchOptions into buildCommand"
```

---

## Task 10: Docs + final verification

**Files:**
- Modify: `docs/architecture.md`

- [ ] **Step 1: Document the launch-controls flow** — add a short paragraph to `docs/architecture.md` near the agent-invocation section:

```markdown
### Launch controls

Agent sessions can carry `LaunchOptions` (model / plan mode / extra flags). The cascade is
global default (`settings.defaultLaunchOptions`) → per-workspace default (`workspace.launchDefaults`,
local-only) → per-launch override (the "+" split-button popover). The resolved options are stored
on the `Session` and appended to the `claude` invocation by `buildCommand` (local `pwsh -Command`
string and the remote base64 bash script). Default launch (no options) is byte-for-byte unchanged.
```

- [ ] **Step 2: Full verification gate**

Run (repo root): `pnpm -r typecheck && pnpm -r test`
Expected: PASS (all packages).

- [ ] **Step 3: Commit**

```bash
git add docs/architecture.md
git commit -m "docs(#39): document agent launch controls"
```

---

## Self-Review

- **Spec coverage:** LaunchOptions type (T1) · buildCommand local+remote threading (T1) · resolver (T2) · Session.launchOptions + blueprint persistence (T3) · workspace launchDefaults + resolve-on-add + updateLaunchDefaults + create seeding + out-of-backend-patch (T4) · global defaultLaunchOptions (T5) · LaunchControls molecule reused in 3 surfaces (T6, used in T7/T8/T9) · Settings general tab (T7) · New Workspace defaults seeded from global (T8) · per-launch popover split-button + buildCommand call-site (T9) · default-unchanged guarantee (asserted T1) · docs (T10).
- **Type consistency:** `LaunchOptions` fields `model?/planMode?/extraArgs?` used identically across agents/workspaceTypes/sessionRestore/stores/components; `addSession(workspaceId, override?)`, `updateLaunchDefaults(workspaceId, launchDefaults)`, `resolveLaunchOptions(defaults?, override?)` signatures consistent across definition and call sites.
- **Out of scope:** multi-provider (5.0.0); backend sync of defaults (kept local).
```
