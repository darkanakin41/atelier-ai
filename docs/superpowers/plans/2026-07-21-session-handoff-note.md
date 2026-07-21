# Session Handoff Note Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a user leave a short per-pane note ("what's left, what to watch for") that persists across restarts and reappears as a dismissible banner every time the pane is reopened, without ever blocking or prompting at close time.

**Architecture:** `Session.handoffNote` is a new optional string field, persisted through the existing restore-blueprint round-trip (mirroring `flagged`/`muted`) and mutated by a new dedicated store action (`setHandoffNote`, since the existing `toggleSessionField` helper is boolean-only). The UI adds a `StickyNote` icon + `Popover` (labeled textarea + Save) to `SessionPane`'s existing icon-button row, and a new presentational `HandoffNoteBanner` molecule rendered above the pane content whenever a note is set; dismissing the banner is local `useState` only (it never clears the note).

**Tech Stack:** React 19 + TypeScript, Zustand store (`useWorkspaces`), `radix-ui` Popover primitive (`@/components/ui/popover`), `lucide-react` icons, Vitest + `@testing-library/react`.

## Global Constraints

- Every new module needs unit tests; no exceptions (repo `CLAUDE.md`, Testing section).
- Every native form field (`<textarea>` here) needs an `id`/`name` plus an associated `<label htmlFor>` or `aria-label`/`aria-labelledby` (repo `CLAUDE.md`, Accessibility section).
- One React component per `.tsx` file — the banner is its own file, not inlined in `SessionPane.tsx` (repo `CLAUDE.md`, UI: one component per file).
- Reuse the existing `Popover` primitive under `apps/desktop/src/components/ui/popover.tsx` rather than building a new one (spec section 3).
- No prompt-on-close flow; no per-workspace note; no backend/cross-machine sync; no auto-expiry of the note or the banner's dismissed state (spec, Scope boundary / non-goals).
- Test command for this package: `pnpm --filter @atelier/desktop test <path>` (runs `vitest run`, per `apps/desktop/package.json`'s `"test"` script).

---

### Task 1: Data model — `Session.handoffNote` + restore-blueprint round-trip

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts:11-12` (add field to `Session`)
- Modify: `apps/desktop/src/lib/sessionRestore.ts:8-29` (`RestorableNode` leaf variant)
- Modify: `apps/desktop/src/lib/sessionRestore.ts:46-72` (`nodeToBlueprint`)
- Modify: `apps/desktop/src/lib/sessionRestore.ts:82-120` (`blueprintToNode`/`makeLeaf`)
- Test: `apps/desktop/src/lib/sessionRestore.test.ts`

**Interfaces:**
- Produces: `Session.handoffNote?: string`; `RestorableNode` (leaf variant) gains `handoffNote?: string`; both `toBlueprint`/`rehydrate` carry it through unchanged (verbatim string, never regenerated, omitted when unset).

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/lib/sessionRestore.test.ts`, right after the existing `"does not set muted on a session that was not muted"` test (currently ending at line 229):

```ts
  it("round-trips a handoff note", () => {
    const notedLeaf: LeafNode = {
      id: "n-a", type: "leaf",
      session: { sessionId: "a", kind: "agent", status: "working", handoffNote: "check the flaky test before merging" },
    };
    const layout: WorkspaceLayout = { root: notedLeaf, activeSessionId: "a" };
    const { root } = rehydrate(toBlueprint(layout));
    expect((root as LeafNode).session.handoffNote).toBe("check the flaky test before merging");
  });

  it("omits handoffNote when not set", () => {
    const unnotedLeaf: LeafNode = {
      id: "n-a", type: "leaf",
      session: { sessionId: "a", kind: "agent", status: "working" },
    };
    const layout: WorkspaceLayout = { root: unnotedLeaf, activeSessionId: "a" };
    const { root } = rehydrate(toBlueprint(layout));
    expect((root as LeafNode).session.handoffNote).toBeUndefined();
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/lib/sessionRestore.test.ts`
Expected: FAIL — `Property 'handoffNote' does not exist on type 'Session'` (or the round-trip assertion fails with `undefined !== "check the flaky test before merging"` once the type compiles).

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/lib/workspaceTypes.ts`, add the field to `Session` right after `muted?: boolean;` (line 12):

```ts
  muted?: boolean; // persisted to the restore blueprint; cleared as undefined (not false) to keep blueprints clean
  handoffNote?: string; // persisted to the restore blueprint; cleared as undefined (not "") to keep blueprints clean
```

In `apps/desktop/src/lib/sessionRestore.ts`, add to the `RestorableNode` leaf variant, right after `muted?: boolean;` (line 14):

```ts
export type RestorableNode =
  | {
      type: "leaf";
      kind: Session["kind"];
      name?: string;
      flagged?: boolean;
      muted?: boolean;
      handoffNote?: string;
      launchOptions?: LaunchOptions;
      // ...unchanged...
```

In `nodeToBlueprint`, right after `muted: node.session.muted,` (line 53):

```ts
      flagged: node.session.flagged,
      muted: node.session.muted,
      handoffNote: node.session.handoffNote,
      launchOptions: node.session.launchOptions,
```

In `blueprintToNode` (the `makeLeaf(...)` call), right after `muted: bp.muted,` (line 90):

```ts
      flagged: bp.flagged,
      muted: bp.muted,
      handoffNote: bp.handoffNote,
      epoch: 0,
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/lib/sessionRestore.test.ts`
Expected: PASS (all tests in the file, including the two new ones)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts apps/desktop/src/lib/sessionRestore.ts apps/desktop/src/lib/sessionRestore.test.ts
git commit -m "feat(desktop): add handoffNote to Session and its restore blueprint"
```

---

### Task 2: Store action — `setHandoffNote`

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts:189-190` (action-type block, next to `flagSession`/`muteSession`)
- Modify: `apps/desktop/src/store/workspaces.ts:1172-1177` (implementation, next to `flagSession`/`muteSession`)
- Test: `apps/desktop/src/store/workspaces.test.ts`

**Interfaces:**
- Consumes: `Session.handoffNote` (Task 1), `findLeaf`/`replaceSession` from `@/lib/paneTree` (already imported in this file), `persistSessions` (module-local, already used by `flagSession`).
- Produces: `setHandoffNote: (workspaceId: string, sessionId: string, note: string) => void` on the `useWorkspaces` store.

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/store/workspaces.test.ts`, right after the existing `"flagSession is a no-op for an unknown sessionId"` test block (ends at line 1624, just before the `muteSession` tests):

```ts
  it("setHandoffNote sets the handoffNote field on the session", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setHandoffNote(id, sid, "check the flaky test before merging");
    expect(findLeaf(layoutOf(id).root, sid)?.session.handoffNote).toBe("check the flaky test before merging");
  });

  it("setHandoffNote clears the handoffNote field when passed an empty string", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setHandoffNote(id, sid, "check the flaky test before merging");
    useWorkspaces.getState().setHandoffNote(id, sid, "");
    expect(findLeaf(layoutOf(id).root, sid)?.session.handoffNote).toBeUndefined();
  });

  it("setHandoffNote trims whitespace-only input to undefined", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setHandoffNote(id, sid, "   ");
    expect(findLeaf(layoutOf(id).root, sid)?.session.handoffNote).toBeUndefined();
  });

  it("setHandoffNote is a no-op for an unknown workspaceId", () => {
    const id = seedActiveWorkspace();
    const before = layoutOf(id);
    useWorkspaces.getState().setHandoffNote("nonexistent-ws", "any-session", "a note");
    expect(layoutOf(id)).toBe(before);
  });

  it("setHandoffNote is a no-op for an unknown sessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const rootBefore = layoutOf(id).root;
    useWorkspaces.getState().setHandoffNote(id, "nonexistent-session", "a note");
    expect(layoutOf(id).root).toBe(rootBefore);
  });
```

Add to the `"persist side effects"` describe block (right after the existing `"flagSession does not persist when the flag value is unchanged"` test, which ends at line 2157):

```ts
  it("setHandoffNote persists the blueprint with the handoffNote field", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    mockSet.mockClear();

    useWorkspaces.getState().setHandoffNote("ws-1", sid, "check the flaky test before merging");

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root.handoffNote).toBe("check the flaky test before merging");
  });

  it("setHandoffNote does not persist when the note is unchanged", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    useWorkspaces.getState().setHandoffNote("ws-1", sid, "check the flaky test before merging");
    const stateBefore = useWorkspaces.getState();
    mockSet.mockClear();

    useWorkspaces.getState().setHandoffNote("ws-1", sid, "check the flaky test before merging");

    expect(mockSet).not.toHaveBeenCalled();
    expect(useWorkspaces.getState()).toBe(stateBefore);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/store/workspaces.test.ts`
Expected: FAIL with `useWorkspaces.getState(...).setHandoffNote is not a function`

- [ ] **Step 3: Write minimal implementation**

In the `State` type block of `apps/desktop/src/store/workspaces.ts`, add right after `muteSession: (workspaceId: string, sessionId: string, muted: boolean) => void;` (line 190):

```ts
  flagSession: (workspaceId: string, sessionId: string, flagged: boolean) => void;
  muteSession: (workspaceId: string, sessionId: string, muted: boolean) => void;
  setHandoffNote: (workspaceId: string, sessionId: string, note: string) => void;
```

In the store body, add right after the `muteSession` implementation (lines 1175-1176):

```ts
  flagSession: (workspaceId, sessionId, flagged) =>
    toggleSessionField(get, set, workspaceId, sessionId, "flagged", flagged),

  muteSession: (workspaceId, sessionId, muted) =>
    toggleSessionField(get, set, workspaceId, sessionId, "muted", muted),

  setHandoffNote: (workspaceId, sessionId, note) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const next = note.trim() || undefined;
      const existing = findLeaf(layout.root, sessionId)?.session;
      if (!existing || existing.handoffNote === next) return s;
      const root = replaceSession(layout.root, sessionId, (sess) => ({ ...sess, handoffNote: next }));
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },
```

`toggleSessionField` isn't reused because it's typed `field: "flagged" | "muted"` and coerces its value with `value || undefined` (boolean semantics) — `handoffNote` needs string-trim semantics instead, so it gets its own action, same as the spec calls out.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/store/workspaces.test.ts`
Expected: PASS (all tests in the file, including the seven new ones)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat(desktop): add setHandoffNote store action"
```

---

### Task 3: `HandoffNoteBanner` molecule

**Files:**
- Create: `apps/desktop/src/components/molecules/HandoffNoteBanner.tsx`
- Test: `apps/desktop/src/components/molecules/HandoffNoteBanner.test.tsx`

**Interfaces:**
- Produces: `HandoffNoteBanner({ note: string | undefined; onDismiss: () => void }): JSX.Element | null` — renders nothing when `note` is falsy, otherwise a `role="status"` line with the note text plus a labeled dismiss button (`aria-label="Dismiss handoff note"`).

- [ ] **Step 1: Write the failing test**

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { HandoffNoteBanner } from "./HandoffNoteBanner";

describe("HandoffNoteBanner", () => {
  it("renders the note text inside a role=status element", () => {
    render(<HandoffNoteBanner note="check the flaky test before merging" onDismiss={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("check the flaky test before merging");
  });

  it("calls onDismiss when the dismiss button is clicked", () => {
    const onDismiss = vi.fn();
    render(<HandoffNoteBanner note="check the flaky test before merging" onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss handoff note" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when there is no note", () => {
    const { container } = render(<HandoffNoteBanner note={undefined} onDismiss={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
```

Write this to `apps/desktop/src/components/molecules/HandoffNoteBanner.test.tsx`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/components/molecules/HandoffNoteBanner.test.tsx`
Expected: FAIL — `Failed to resolve import "./HandoffNoteBanner"`

- [ ] **Step 3: Write minimal implementation**

```tsx
import { StickyNote, X } from "lucide-react";

type Props = {
  note: string | undefined;
  onDismiss: () => void;
};

export function HandoffNoteBanner({ note, onDismiss }: Props) {
  if (!note) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-sky-400/30 bg-sky-400/10 px-2 py-1">
      <StickyNote className="size-3 shrink-0 text-sky-400" />
      <span className="flex-1 truncate font-mono text-[9px] text-sky-100/80" role="status">
        {note}
      </span>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 font-mono text-[9px] text-muted-foreground/40 transition-colors hover:text-foreground"
        aria-label="Dismiss handoff note"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}
```

Write this to `apps/desktop/src/components/molecules/HandoffNoteBanner.tsx`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/components/molecules/HandoffNoteBanner.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/HandoffNoteBanner.tsx apps/desktop/src/components/molecules/HandoffNoteBanner.test.tsx
git commit -m "feat(desktop): add HandoffNoteBanner molecule"
```

---

### Task 4: `SessionPane` — StickyNote icon button + popover editor

**Files:**
- Modify: `apps/desktop/src/components/SessionPane.tsx:1-9` (imports)
- Modify: `apps/desktop/src/components/SessionPane.tsx:57-58` (Props type)
- Modify: `apps/desktop/src/components/SessionPane.tsx:92-93` (destructured props)
- Modify: `apps/desktop/src/components/SessionPane.tsx:113-117` (local state)
- Modify: `apps/desktop/src/components/SessionPane.tsx:144-147` (handlers, next to `handleMute`)
- Modify: `apps/desktop/src/components/SessionPane.tsx:376-389` (header icon row, after the Mute button)
- Test: `apps/desktop/src/components/SessionPane.test.tsx`

**Interfaces:**
- Consumes: `Session.handoffNote` (Task 1), `FLAGGED_COLOR` (already imported in this file, same active-color convention as the Flag button), `Popover`/`PopoverTrigger`/`PopoverContent` from `@/components/ui/popover`.
- Produces: `SessionPane`'s `onSetHandoffNote?: (note: string) => void` prop, called with the popover's Save action.

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/components/SessionPane.test.tsx`, right after the existing `describe("SessionPane flag button", ...)` block (ends at line 713):

```tsx
describe("SessionPane handoff note editor", () => {
  it("renders the sticky-note icon in its inactive state when no note is set", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const btn = screen.getByTitle("Add handoff note");
    expect(btn.className).toMatch(/foreground\/50/);
  });

  it("shows the active color on the sticky-note icon when a note is set", () => {
    render(<SessionPane {...baseProps} session={makeSession({ handoffNote: "check the flaky test" })} />);
    const btn = screen.getByTitle("Edit handoff note");
    expect(btn.className).toMatch(/sky-400/);
  });

  it("pre-fills the popover textarea with the existing note when opened", () => {
    render(<SessionPane {...baseProps} session={makeSession({ handoffNote: "check the flaky test" })} />);
    fireEvent.click(screen.getByTitle("Edit handoff note"));
    expect(screen.getByLabelText(/handoff note/i)).toHaveValue("check the flaky test");
  });

  it("calls onSetHandoffNote with the edited text when Save is clicked", () => {
    const onSetHandoffNote = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession()} onSetHandoffNote={onSetHandoffNote} />);
    fireEvent.click(screen.getByTitle("Add handoff note"));
    fireEvent.change(screen.getByLabelText(/handoff note/i), { target: { value: "watch the deploy" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSetHandoffNote).toHaveBeenCalledWith("watch the deploy");
  });

  it("calls onSetHandoffNote with an empty string when the note is cleared and saved", () => {
    const onSetHandoffNote = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ handoffNote: "old note" })} onSetHandoffNote={onSetHandoffNote} />);
    fireEvent.click(screen.getByTitle("Edit handoff note"));
    fireEvent.change(screen.getByLabelText(/handoff note/i), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSetHandoffNote).toHaveBeenCalledWith("");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/components/SessionPane.test.tsx`
Expected: FAIL — `Unable to find an element with the title: Add handoff note`

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/components/SessionPane.tsx`, update the icon import (line 3) to add `StickyNote`:

```ts
import { GripVertical, Download, X, RotateCcw, Maximize2, Minimize2, SplitSquareHorizontal, SplitSquareVertical, Bookmark, BookmarkCheck, Bell, BellOff, Pencil, StickyNote } from "lucide-react";
```

Add the Popover import, right after the `FLAGGED_COLOR` import (line 9):

```ts
import { FLAGGED_COLOR } from "@/lib/flagColors";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
```

Add to the `Props` type, right after `onMute?: (muted: boolean) => void;` (line 58):

```ts
  onMute?: (muted: boolean) => void;
  onSetHandoffNote?: (note: string) => void;
```

Add to the destructured props, right after `onMute,` (line 93):

```ts
  onMute,
  onSetHandoffNote,
```

Add local state, right after `const [draft, setDraft] = useState("");` (line 114):

```ts
  const [draft, setDraft] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
```

Add a save handler, right after `handleMute` (lines 144-147):

```ts
  const handleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    onMute?.(!session.muted);
  };

  const handleSaveNote = () => {
    onSetHandoffNote?.(noteDraft);
    setNoteOpen(false);
  };
```

Add the icon button + popover to the header, right after the closing `</button>` of the Mute button (line 389), inside the same header `<div>`:

```tsx
        <button
          type="button"
          onClick={handleMute}
          className={cn(
            "rounded p-0.5 transition-colors hover:bg-muted/60",
            session.muted
              ? `${FLAGGED_COLOR} hover:text-sky-300`
              : "text-muted-foreground/50 hover:text-foreground",
          )}
          tabIndex={-1}
          title={session.muted ? "Unmute notifications" : "Mute notifications"}
        >
          {session.muted ? <BellOff className="size-3" /> : <Bell className="size-3" />}
        </button>

        <Popover
          open={noteOpen}
          onOpenChange={(open) => {
            setNoteOpen(open);
            if (open) setNoteDraft(session.handoffNote ?? "");
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "rounded p-0.5 transition-colors hover:bg-muted/60",
                session.handoffNote
                  ? `${FLAGGED_COLOR} hover:text-sky-300`
                  : "text-muted-foreground/50 hover:text-foreground",
              )}
              tabIndex={-1}
              title={session.handoffNote ? "Edit handoff note" : "Add handoff note"}
            >
              <StickyNote className="size-3" />
            </button>
          </PopoverTrigger>
          <PopoverContent onClick={(e) => e.stopPropagation()} className="w-64" align="end">
            <label
              htmlFor={`handoff-note-${session.sessionId}`}
              className="font-mono text-[10px] tracking-wider text-muted-foreground/70 uppercase"
            >
              Handoff note
            </label>
            <textarea
              id={`handoff-note-${session.sessionId}`}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              rows={3}
              placeholder="What's left, what to watch for…"
              className="w-full resize-none rounded border border-border/40 bg-background p-1.5 text-xs outline-none focus:border-border"
            />
            <button
              type="button"
              onClick={handleSaveNote}
              className="self-end rounded border border-border/40 px-2 py-0.5 text-[10px] font-medium transition-colors hover:bg-muted/60"
            >
              Save
            </button>
          </PopoverContent>
        </Popover>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/components/SessionPane.test.tsx`
Expected: PASS (all tests in the file, including the five new ones)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/SessionPane.test.tsx
git commit -m "feat(desktop): add handoff-note icon button and popover editor to SessionPane"
```

---

### Task 5: `SessionPane` — reopen banner wiring

**Files:**
- Modify: `apps/desktop/src/components/SessionPane.tsx` (imports, local state, render — see steps below; builds on Task 4's edits)
- Test: `apps/desktop/src/components/SessionPane.test.tsx`

**Interfaces:**
- Consumes: `HandoffNoteBanner` (Task 3), `session.handoffNote` (Task 1).
- Produces: the banner rendered above the pane's content area whenever `session.handoffNote` is set and not locally dismissed; dismissing never calls `onSetHandoffNote`.

- [ ] **Step 1: Write the failing tests**

Add to `apps/desktop/src/components/SessionPane.test.tsx`, right after the `describe("SessionPane handoff note editor", ...)` block added in Task 4:

```tsx
describe("SessionPane handoff note banner", () => {
  it("renders the banner when session.handoffNote is set", () => {
    render(<SessionPane {...baseProps} session={makeSession({ handoffNote: "check the flaky test" })} />);
    expect(screen.getByRole("status")).toHaveTextContent("check the flaky test");
  });

  it("does not render the banner when session.handoffNote is unset", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("hides the banner for the current render when dismissed, without clearing the note", () => {
    const onSetHandoffNote = vi.fn();
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({ handoffNote: "check the flaky test" })}
        onSetHandoffNote={onSetHandoffNote}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss handoff note" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(onSetHandoffNote).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/components/SessionPane.test.tsx`
Expected: FAIL — `Unable to find role="status"`

- [ ] **Step 3: Write minimal implementation**

Add the import, next to the other organism/molecule imports (near `ControlHandoffBar`):

```ts
import { HandoffNoteBanner } from "@/components/molecules/HandoffNoteBanner";
```

Add local state, next to `noteDraft` (added in Task 4):

```ts
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteDismissed, setNoteDismissed] = useState(false);
```

Render the banner right after the `ControlHandoffBar` block and before the `session.kind === "preview" ? (` content block:

```tsx
      {session.kind === "watch" && controlState && (
        <ControlHandoffBar
          isController={controlState.isController}
          canTakeControl={!!myMachineId}
          busy={controlBusy}
          onTakeControl={() => void handleTakeControl()}
          onReleaseControl={() => void handleReleaseControl()}
        />
      )}

      <HandoffNoteBanner
        note={noteDismissed ? undefined : session.handoffNote}
        onDismiss={() => setNoteDismissed(true)}
      />

      {session.kind === "preview" ? (
```

No effect is needed to reset `noteDismissed` on reopen: `SessionPane` is keyed on `${session.sessionId}:${session.epoch ?? 0}` in `WorkspacePaneLayer` (see Task 6), so switching away and back to a pane unmounts/remounts it, and local `useState` naturally resets to `false`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/components/SessionPane.test.tsx`
Expected: PASS (all tests in the file, including the three new ones)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/SessionPane.test.tsx
git commit -m "feat(desktop): render dismissible handoff-note banner in SessionPane"
```

---

### Task 6: Wiring — `WorkspacePaneLayer.tsx`

**Files:**
- Modify: `apps/desktop/src/components/organisms/WorkspacePaneLayer.tsx:65-66` (selector)
- Modify: `apps/desktop/src/components/organisms/WorkspacePaneLayer.tsx:204-205` (prop wiring)
- Test: `apps/desktop/src/components/organisms/WorkspacePaneLayer.test.tsx`

**Interfaces:**
- Consumes: `setHandoffNote` action from `useWorkspaces` (Task 2), `onSetHandoffNote` prop on `SessionPane` (Task 4).
- Produces: nothing further downstream — this is the final wiring task.

- [ ] **Step 1: Write the failing test**

Add `setHandoffNote: vi.fn()` to the `mockWorkspacesStore` object in `apps/desktop/src/components/organisms/WorkspacePaneLayer.test.tsx`, right after `muteSession: vi.fn(),` (line 57):

```ts
const mockWorkspacesStore = vi.hoisted(() => ({
  addTerminalSession: vi.fn(),
  splitPane: vi.fn(),
  closeSession: vi.fn(),
  focusSession: vi.fn(),
  applySessionEvent: vi.fn(),
  renameSession: vi.fn(),
  applyDerivedTitle: vi.fn(),
  updateLiveCwd: vi.fn(),
  markShellReady: vi.fn(),
  resetSession: vi.fn(),
  flagSession: vi.fn(),
  muteSession: vi.fn(),
  setHandoffNote: vi.fn(),
  markClaudeSessionStarted: vi.fn(),
  markAgentSessionStarted: vi.fn(),
  markSessionAccount: vi.fn(),
}));
```

Extend the existing `"renames and flags the session"` test (lines 253-261) to also assert the new prop:

```ts
    it("renames, flags, and sets the handoff note on the session", () => {
      const el = renderLeafClosure()(leaf);
      el.props.onRename("New name");
      expect(mockWorkspacesStore.renameSession).toHaveBeenCalledWith("ws1", "s1", "New name");
      el.props.onFlag(true);
      expect(mockWorkspacesStore.flagSession).toHaveBeenCalledWith("ws1", "s1", true);
      el.props.onMute(true);
      expect(mockWorkspacesStore.muteSession).toHaveBeenCalledWith("ws1", "s1", true);
      el.props.onSetHandoffNote("check the flaky test");
      expect(mockWorkspacesStore.setHandoffNote).toHaveBeenCalledWith("ws1", "s1", "check the flaky test");
    });
```

(This replaces the old `"renames and flags the session"` test in place — same test, extended.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/desktop test src/components/organisms/WorkspacePaneLayer.test.tsx`
Expected: FAIL — `el.props.onSetHandoffNote is not a function`

- [ ] **Step 3: Write minimal implementation**

In `apps/desktop/src/components/organisms/WorkspacePaneLayer.tsx`, add the selector right after `const muteSession = useWorkspaces((s) => s.muteSession);` (line 66):

```ts
  const flagSession = useWorkspaces((s) => s.flagSession);
  const muteSession = useWorkspaces((s) => s.muteSession);
  const setHandoffNote = useWorkspaces((s) => s.setHandoffNote);
```

Add the prop wiring right after `onMute={(muted) => muteSession(wsId, session.sessionId, muted)}` (line 205):

```tsx
                  onFlag={(flagged) => flagSession(wsId, session.sessionId, flagged)}
                  onMute={(muted) => muteSession(wsId, session.sessionId, muted)}
                  onSetHandoffNote={(note) => setHandoffNote(wsId, session.sessionId, note)}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/desktop test src/components/organisms/WorkspacePaneLayer.test.tsx`
Expected: PASS (all tests in the file)

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/WorkspacePaneLayer.tsx apps/desktop/src/components/organisms/WorkspacePaneLayer.test.tsx
git commit -m "feat(desktop): wire setHandoffNote through WorkspacePaneLayer"
```
