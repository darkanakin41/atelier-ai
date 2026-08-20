# Workspace grouping and stable alphabetical sort — design

> Date: 2026-08-13 · Status: approved, pre-implementation

## Goal

With many workspaces open across personal/work machines and projects, two things hurt: the sidebar list keeps reshuffling as workspaces are visited (recency sort), and there's no way to group workspaces by project/machine — everything sits in one flat, mixed list. Add a stable alphabetical sort and a two-level auto-derived group (machine → project) with a per-workspace manual override for cases the auto grouping gets wrong (e.g. separating "personal" from "work" regardless of which machine/repo a workspace actually lives on).

## 1. Sort — `lib/workspaceSort.ts`

Keep the existing pinned-first and status-rank tiers (both are meaningful signals, not the recency complaint) but replace the final recency tiebreak with alphabetical:

```ts
return a.name.localeCompare(b.name);
```

(was `(b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt)`). `lastOpenedAt` remains on `Workspace` and continues to back other features (session-restore recency, etc.) — only its use as a sort tiebreak here is removed.

## 2. Data model — `store/workspaces.ts`

Add `groupOverride?: string` to `Workspace`, local-only like `pinned`/`muted`/`env` (not synced to the backend, not read/written by `toBackendPatch` or the backend hydration merge). When set, it fully replaces the auto-derived machine/project grouping for that workspace with a single flat group named by its value.

Add a setter action (not a boolean toggle like `pinned`/`muted`, since this holds a string):

```ts
setGroupOverride: async (id, group) => {
  const trimmed = group?.trim();
  const next = get().workspaces.map((w) =>
    w.id === id ? { ...w, groupOverride: trimmed || undefined } : w,
  );
  set({ workspaces: next });
  await persistCache(next);
},
```

Empty/whitespace-only input clears the override (reverts to auto grouping) rather than creating an empty-named group.

## 3. Grouping — new `lib/workspaceGroups.ts`

```ts
export type WorkspaceGroup =
  | { kind: "override"; key: string; label: string; workspaces: Workspace[] }
  | { kind: "machine"; key: string; label: string; projects: { key: string; label: string; workspaces: Workspace[] }[] };

export function groupWorkspaces(
  workspaces: Workspace[],
  machines: Machine[],
): { pinned: Workspace[]; groups: WorkspaceGroup[] }
```

- Splits off `pinned` workspaces into their own bucket first — same as today, they render as a flat "Pinned" section above everything else, exempt from grouping entirely.
- Remaining workspaces: those with `groupOverride` set are bucketed by that exact string into `{ kind: "override" }` groups (one workspace's label is another's — case-sensitive exact match, no fuzzy merge).
- The rest are auto-grouped: machine label = `machines.find(m => m.id === ws.homeMachineId)?.name ?? "This machine"`; project label = the last path segment of `ws.folder` (handle both `/` and `\` separators), or `"Boards"` when `ws.folder` is empty (board-type workspaces have no folder).
- `groups` is sorted alphabetically by `label` (override and machine groups interleaved as peers); each machine group's `projects` is sorted alphabetically by `label`; workspaces inside every leaf list keep the existing `sortWorkspaces` order (status rank → alphabetical).
- Boards without a `homeMachineId` land under `"This machine" → "Boards"`, same rule as any other homeless workspace.

## 4. Sidebar rendering — `components/Sidebar.tsx`

Replace the single flat `<ul>` with:

- A "Pinned" section (unlabeled today, kept as-is) when `pinned.length > 0`.
- One collapsible header per group from `groupWorkspaces`, then (for machine groups) one nested collapsible sub-header per project, then the existing `WorkspaceRow` list.
- Collapse state: `const [collapsed, setCollapsed] = useState<Set<string>>(new Set())` keyed by group/project `key`, toggled on header click. Not persisted — resets to fully expanded on every launch, per approved design.
- **Filtering bypasses grouping.** When the filter box (`filter` state) is non-empty, render the existing flat `sortedWorkspaces`-filtered list exactly as today, ignoring groups/collapse entirely — collapsed groups hiding search matches would be confusing, and grouping is a browsing aid, not a search aid.
- The collapsed icon-rail sidebar (the `collapsed` prop branch, `Sidebar.tsx` lines 76–143) is unaffected — it has no room for labels and keeps rendering the flat `sortedWorkspaces` list.

New molecule `components/molecules/WorkspaceGroupHeader.tsx`: chevron (rotates open/closed) + label + workspace count, `onClick` toggles its own key in the collapsed set. Two indent levels via a `nested?: boolean` prop (machine header vs. project sub-header), matching the existing `px-2`/`px-4` spacing conventions already used elsewhere in the sidebar.

## 5. Manual override UI

- `components/molecules/WorkspaceContextMenu.tsx`: add a "Move to group…" item (lucide `FolderInput` icon) opening a new dialog, placed next to Pin/Mute.
- New `components/organisms/WorkspaceGroupDialog.tsx`, following the existing `WorkspaceEnvDialog`/`WorkspaceLaunchDefaultsDialog` pattern: a text input (pre-filled with the workspace's current `groupOverride`, if any) plus a `<datalist>` of every distinct `groupOverride` value already in use across workspaces (so reusing "Personal" is a suggestion, not retyping). A "Clear override" button appears only when the workspace currently has one set. Submit calls `setGroupOverride(workspace.id, value)`.

## 6. Testing

- `lib/workspaceSort.test.ts`: replace the existing recency-tiebreak test with an alphabetical-tiebreak test (same-status, unpinned workspaces sort by `name`).
- `lib/workspaceGroups.test.ts` (new): auto grouping by machine/project; `groupOverride` pulls a workspace out of its auto group into a flat override group; pinned workspaces excluded from `groups`; folder-basename handles trailing slash, backslash paths, and board's empty folder (→ `"Boards"`); unknown/missing `homeMachineId` → `"This machine"`.
- `store/workspaces.test.ts`: `setGroupOverride` sets/clears the field and persists, mirroring the existing `togglePin` test; empty/whitespace input clears rather than sets `""`.
- `components/molecules/WorkspaceContextMenu.test.tsx`: "Move to group…" item present, opens the dialog.
- `components/organisms/WorkspaceGroupDialog.test.tsx` (new): submit calls `setGroupOverride` with trimmed value; Clear button only rendered when an override exists and calls `setGroupOverride(id, undefined)`.
- `components/Sidebar.test.tsx`: grouped rendering (headers appear, workspaces nested correctly), header click collapses/expands its group, active filter renders the flat list with no group headers.

## Scope boundary / non-goals

- No renaming/merging of auto-derived machine or project labels — only the existing per-workspace `groupOverride` (per approved design: manual override is per-workspace, not group-level).
- Collapse state is not persisted across restarts (per approved design).
- `groupOverride` is not synced to the backend, same as `pinned`/`muted`.
- No change to `lastOpenedAt` itself or any feature that already reads it (session restore, etc.) — only its role in the sort comparator changes.
