# Architecture

How Atelier is wired together. Update this file whenever the structure changes.

## Stack

- Tauri 2 (Rust) on the desktop side
- React 19 + TypeScript + Vite on the frontend
- Tailwind v4 + shadcn/ui (radix-nova preset, neutral base)
- xterm.js (WebGL renderer) for the terminal
- `portable-pty` for spawning/streaming the agent process
- Zustand for state
- pnpm 11 for packages (monorepo: `apps/*` + `packages/*`)

## Monorepo layout

| Package | Path | Role |
| --- | --- | --- |
| `@atelier/desktop` | `apps/desktop/` | Tauri 2 + React desktop app — the only shipped app in this monorepo |
| `@atelier/shared` | `packages/shared/` | TypeScript types + Zod schemas (skill file trees, preview-grab payloads) |

## Where things live

| Concern | Path |
| --- | --- |
| Atoms (primitives, ShadCN wrappers) | `apps/desktop/src/components/atoms/` |
| Molecules (small atom compositions) | `apps/desktop/src/components/molecules/` |
| Organisms (self-contained UI blocks) | `apps/desktop/src/components/organisms/` |
| Zustand stores | `apps/desktop/src/store/` |
| Utility helpers (cn, etc.) | `apps/desktop/src/lib/` |
| Tauri commands + plugin registration | `apps/desktop/src-tauri/src/lib.rs` |
| Rust deps | `apps/desktop/src-tauri/Cargo.toml` |
| Permission grants | `apps/desktop/src-tauri/capabilities/default.json` |
| Agent definitions | `apps/desktop/src/lib/agents.ts` (the `AGENTS` map) |
| Keyboard shortcuts (registry, matching, display) | `apps/desktop/src/lib/shortcuts.ts`; handled in `apps/desktop/src/lib/useGlobalShortcuts.ts` and `components/Terminal.tsx` |
| Workspace persistence | `apps/desktop/src/store/workspaces.ts` |
| Shared types + schemas | `packages/shared/src/types/` |
| SSH connection + remote fs | `apps/desktop/src-tauri/src/commands/ssh.rs` (incl. per-host hostname/user/port/identity file), `commands::ssh_connection_test`, `commands::remote_file` |
| Agent status hooks (install/uninstall) | `apps/desktop/src-tauri/src/commands/status_hooks.rs` |
| Agent status watch (local file + remote SSH poll) | `apps/desktop/src-tauri/src/commands/status_watch.rs`, `commands::remote_watch` (one poll per host), `apps/desktop/src/lib/statusTransport.ts` |
| Local file and git state watch (`git-changed`) | `apps/desktop/src-tauri/src/commands/watcher.rs`: one recursive watch on Windows and macOS; on Linux one inotify watch per directory git doesn't ignore, extended as directories appear and when a `.gitignore` stops ignoring some. HEAD, the index and refs are watched too, also for a linked worktree |
| App updates and What's new | `apps/desktop/src-tauri/src/commands/updates.rs`, `apps/desktop/src/store/updates.ts`, `apps/desktop/src/lib/useWhatsNew.ts`; release flow in `docs/releasing.md` |

## Keyboard shortcuts

`lib/shortcuts.ts` is the single registry: each entry has an `id`, a `label`, a `scope` (the group it is listed under in `ShortcutsModal` and Settings' Keyboard tab) and `keys`, a list of alternative chords written as `"Ctrl+Shift+P"`. Everything else reads from it: `useGlobalShortcuts` matches events with `matchesShortcut(id, e)`, the `Terminal` key handler (via `lib/terminalInput.ts`) matches its terminal-scoped chords the same way, `ShortcutsModal` and Settings' Keyboard tab render the grouped list through the `ShortcutList` organism, and it and `OnboardingTips` render chords through the `ShortcutKeys` molecule (`Kbd` chips), and tooltips, the terminal context menu and command-palette hints use `shortcutHint(id)` / `withShortcut(label, id)`. A palette action without a shortcut shows no key chip. Display is platform-aware (macOS modifier symbols); matching always uses `ctrlKey`.

Matching rules worth knowing:

- **AltGr is never a shortcut.** Windows reports AltGr as Ctrl+Alt, so `matchesChord` rejects any Ctrl+Alt keystroke on a key that produces a character (letters, digits, symbols, space — `isAltGr`), and no entry may bind Ctrl+Alt + such a key (a registry test enforces it). Named keys never produce a character, so pane focus stays on `Ctrl+Alt+Arrow` and split is `Ctrl+Alt+Shift+→/↓`; plain `Alt+Arrow` is left to shells for word jumps.
- **Ctrl+K, Ctrl+P and Ctrl+F belong to the shell when a terminal has focus** (the `shell-keys` entry). `consumeAppShortcut` never offers them to the app handler, so readline/vim/Claude get them. Outside a terminal Ctrl+K and Ctrl+P still open the palette. The terminal-safe chords are Ctrl+Shift+P (palette), Ctrl+Shift+O (palette in file mode) and Ctrl+Shift+F (terminal search). The Files panel tab moved to Ctrl+Shift+X to make room.
- **`Space` chords also match the physical space bar** (`e.code === "Space"`), for layouts and IMEs where the space bar doesn't report `key` as `" "`.
- **Shift is checked exactly for letters and named keys, and ignored for digits and symbols** (`?`, `,`, `0`) unless the chord asks for it, because some layouts need Shift to type them and others don't.
- **Ctrl+1…9 match the physical digit key** (`e.code`), so AZERTY works, and the digit row always wins, even inside a terminal: `fontZoomAction` yields any `Digit1`…`Digit9` keystroke (`isWorkspaceDigitKey`), so AZERTY's Ctrl+Digit6 (`-`) switches workspace instead of zooming out. Zoom stays reachable on the numpad (`NumpadAdd`/`NumpadSubtract`/`Numpad0`) on every layout, and the physical `Digit0` always resets it (AZERTY types `à` there). The order follows `sidebarWorkspaceOrder` in `lib/workspaceOrder.ts`: pinned first, then project groups, skipping collapsed groups unless the sidebar is the collapsed rail, which shows every workspace.
- **Ctrl+Tab / Ctrl+Shift+Tab** take a snapshot of the most-recently-used order (`mruWorkspaceOrder`, by `lastOpenedAt`) on the first press and walk it while Ctrl is held. With no active workspace the first Ctrl+Tab opens the most recent one. Workspaces deleted mid-cycle drop out of the snapshot. Releasing Ctrl or the window losing focus ends the cycle.
- Entries marked `displayOnly` (mouse gestures, mode keys like `hjkl`, `Ctrl+1…9`) only appear in the modal; `matchesShortcut` never matches them.
- A shortcut whose action can't run (no workspace open, an overlay view, no focused pane, no Nth workspace) still claims the key and shows a toast explaining why, rather than doing nothing. Ctrl+Enter / Ctrl+Shift+Enter are the exception: with nothing waiting they fall through to the terminal.

## High-level

```mermaid
flowchart LR
    subgraph Desktop [Desktop — Tauri 2]
        subgraph Frontend [React + Vite]
            UI[Sidebar / Dialogs / Settings]
            WS[useWorkspaces store]
            SET[useSettings store]
            Term[Terminal]
        end

        subgraph Rust [Tauri / Rust]
            PTY[PTY commands\npty_start/attach/write/resize/kill]
            Map[HashMap&lt;id, PtySession&gt;]
            Reader[reader thread per id]
        end
    end

    UI --> WS
    UI --> SET
    WS -->|tauri-plugin-store| Cache[(local config.json /\nsaved-sessions cache)]
    SET -->|tauri-plugin-store| Cache
    Term -- invoke --> PTY
    PTY --> Map
    Map <--> Child[Agent process]
    Map --> Reader
    Reader -- raw bytes (per-session channel) --> Term
```

There is no backend service — every store persists locally via `tauri-plugin-store`, and every remote-machine interaction goes over a direct SSH connection (`src-tauri/src/commands/ssh.rs`), not through a shared server.

## Components

### Desktop frontend (`apps/desktop/src/`)

| File | Role |
| --- | --- |
| `App.tsx` | Top-level shell. Loads the workspace list and settings on mount. Renders the launcher page or active workspace panes. |
| `lib/responsiveLayout.ts` | Pure narrow-window rules `App.tsx` applies to the sidebar and workspace panel, from the measured width of the main layout row (`useElementWidth`). Below `SIDEBAR_AUTO_COLLAPSE_BELOW` (900px) the sidebar drops to its 48px rail whatever the persisted `layout.sidebarCollapsed`, and the panel docks only if `MIN_PANE_AREA_WIDTH` (500px, about the width a single agent pane needs to reach the 60 columns below which `Terminal` shows its small-pane size label; the "pane too small" cover only appears below 30x8) is still left for panes; otherwise it is hidden and its toggle opens it as an overlay over the panes. Toggling while narrow sets a session-only "peek" override instead of writing the persisted preference; a panel-tab reveal request (`revealWorkspacePanelTab`) un-collapses the saved preference and also peeks while the panel doesn't fit (`App.tsx` listens for its `PANEL_REVEAL_EVENT`). A second press of a panel-tab shortcut, or of the changes chip, hides the panel, docked or overlay, when it already shows that tab. A peek ends once the window is wide enough again or the workspace changes; the panel overlay also closes on Escape from inside it or a pointer-down on the panes beside it (no global Escape, so agents still get Esc), and takes focus when it opens. **Review over the whole window:** below `REVIEW_FULL_WINDOW_BELOW` (1500px) a review covers the panes instead of narrowing them (`resolveFullWindowReview`), and the saved panel width is not touched. The sidebar drops to its rail (its toggle peeks it). The pane area stays mounted but `inert`, frozen at the width it gets back afterwards, so no terminal is resized and all keep their output. That width counts each `ResizeHandle` as `RESIZE_HANDLE_WIDTH`, which is in pixels so that the UI scale does not change it. The pane area is its own stacking context, so a fullscreen pane stays below the review. Shortcuts that act on panes answer "Go back to the panes first". "Back to panes", Escape, the panel shortcuts, another tab or opening a session, the active one included, leave the review. The shortcut that hides the panel and a jump to a session also give the terminal the focus, once the panes are uncovered (`focusPaneOnceUncovered` in `lib/paneFocusRegistry.ts`); "Back to panes" and Escape do not. `lib/useReviewMode.ts`, the state of the review that `WorkspacePanel` uses, handles that Escape in the capture phase, so neither a terminal nor another handler sees it; from a field, the first press only leaves the field. Leaving hides the panel if the review had opened it or if it is an overlay. When the window grows enough to dock that overlay during the review, the review goes on and the panel becomes a docked, open one. A workspace that is merely opened on its Diff tab does not start such a review: it takes a click on the tab or a reveal (`takeReviewRequest`). From 1500px up, a review widens the panel to about half the window, never below its current width (`getReviewEntryWidth`). |
| `components/Sidebar.tsx` | Projects list (the object tree is Project ▸ Workspace ▸ Session), active-state indicator, rename/delete, a per-project working count (green) and an "N need you" count (amber): all of the project's while the group is collapsed, only those that a filter hides while it is open. Groups sort by attention, then recency, then name. Only projects with at least one workspace get a group; empty projects stay reachable from Home, the command palette and the New workspace dialog's project picker. A permanent "+" in the header (and atop the collapsed rail) and the empty state open the shared New workspace dialog. |
| `components/organisms/NewWorkspaceDialog.tsx` | One-screen "New workspace" dialog, opened from the sidebar "+", the title bar's workspace-toolbar folder-plus button (folded into "Workspace actions" below 900px with the other toolbar actions) and the command palette's "New workspace…" action (`new-workspace-dialog`; it replaced the palette's old project-screen "New workspace" action). All entry points share `NEW_WORKSPACE_ACTION`/`NEW_WORKSPACE_LABEL`. Top to bottom: project (native select; a context project pre-selects its machine and first folder), machine (`molecules/MachineSelect`, this machine or a registered SSH host; shown read-only when a project fixes it), folder (`molecules/WorkspaceFolderField`: the native folder dialog locally, `RemoteFolderPicker` inline for a host), an optional new worktree (`molecules/WorktreeFields` + `lib/useWorktreeDraft.ts`, the same branch/derived-path pair `GitWorktreeList`'s create form uses), agent (`AgentPicker`) and collapsed launch options (`LaunchControls`). Enter in a text field or Launch runs `lib/openFolderWorkspace.ts`'s `createWorkspaceFromDraft` (passing the chosen `projectId` when present) and hands the id plus the one-shot launch options to `App`'s `launchNewWorkspace`. See "Creating a workspace" below. |
| `components/organisms/SettingsScreen.tsx` | Settings main view: UI scale, terminal font size, terminal scrollback + copy-on-select, screen reader mode, default agent, usage, notifications, keyboard shortcuts (readable and remappable, from `lib/shortcuts.ts`), prompt snippets (`organisms/SnippetsSettings.tsx`), about/changelog. Tabs come from `lib/settingsTabs.ts`; each tab is a list of sections indexed in `lib/settingsSearch.ts` (`SETTINGS_SECTIONS`, with the field labels as keywords). The search box swaps the tabs for every matching section across tabs (the Keyboard section also matches on shortcut labels/chords and then lists only those). The content column has one fixed width across tabs. |
| `components/organisms/CommandPalette.tsx` | The palette's dialog, and what must outlive it: the fetched npm scripts, the confirmation of an action, and the snippet dialogs. `CommandPaletteBody.tsx` does the search. A first character from `lib/commandPalettePrefixModes.ts` (`>` actions, `#` projects, `/` files, `!` scripts, `;` snippets) limits it to one category. See "Prompt snippets" below. |
| `components/organisms/DashboardFirstRun.tsx` | What `Dashboard` renders while there are zero projects (with or without SSH hosts). Gates "Open a folder…" on `store/agentAvailability.ts`: a missing default agent shows `AgentInstallHint` (install command from `lib/agentInstall.ts`, copy, docs link, "Check again" via `recheck()`), and offers `AgentPicker` when another agent is installed. Import and "Add an SSH host" live under a secondary "More" menu, leaving "Open a folder…" as the single primary action. With SSH hosts it adds "Open a folder on <host>…", which uses `molecules/RemoteFolderForm` (picker whose "Use this folder" opens it, plus Cancel; shared with `ProjectScreen`'s remote add-folder) and `lib/openFolderWorkspace.ts`'s `launchRemoteFolderAsWorkspace` (toasts on failure); remote opens always use the default agent, since local availability says nothing about the host. Shows the dismissible `OnboardingTips` card until `settings.onboardingTipsDismissed`. |
| `components/RemoteFolderPicker.tsx` | Editable path bar + directory listing via `remote_ls`. "Use this folder" commits the browsed path straight to `onSelect` (no second confirm). Listing errors are classified by `lib/remoteLsError.ts` (not found / permission denied / unreachable) from the backend's error string. |
| `components/organisms/GitPanel.tsx` | Git Panel shell in its own dedicated workspace tab (`git`, alongside `files`/`diff`/`preview`). Shows an `EmptyState` ("Not a git repository." plus a `git init` hint — there is no init command in the backend) when the folder isn't one, else an always-visible header with current branch, dirty count and ahead/behind chips (`AheadBehindChips`, fed by `useGitSyncStatus`, which also reads the branch they are for and which `WorkspacePanel` owns and hands down to `GitPanel`, `GitSyncSection` and the Diff tab's Push), backed by `readGitRepoInfo` (`read_git_repo_info`/`read_remote_git_repo_info`). Sections use the shared `CollapsibleSection` molecule; Sync and Branches start expanded, the rest collapsed (per-workspace persisted). `GitWorktreeList` gets `info.worktrees` as a prop. For a linked worktree (`info.isLinked`) the header has "Finish this worktree", as the review has. The only other reader in the panel is `WorkspacePanel`, which keeps `info.repoPrefix` (the folder's `git rev-parse --show-prefix`) to map the Diff tab's repo-root-relative paths onto the workspace folder (`diffPathToFilePath`, waiting for the prefix and dropping the mapping if the root changes first) for ctrl-click/Open file, and the Files tab's folder-relative paths onto diff rows for Show diff. The status map (`read_git_status`/`read_remote_git_status`) is keyed repo-root relative too; `WorkspacePanel` rekeys it with `folderRelativeStatus` (dropping entries outside the folder) before it feeds the Files tree's badges and Show diff entry and the Diff tab's count badge. A checkout or worktree create/remove re-reads the repo info and ahead/behind; after a commit or push from the Diff tab `WorkspacePanel` re-reads the ahead/behind itself and bumps the `refreshToken` prop, which re-reads the repo info. |
| `components/organisms/GitBranchList.tsx` | Branches section of `GitPanel`: lists local + remote-tracking branches (`listGitBranches`, backed by `list_git_branches`/`list_remote_git_branches`), highlights the current branch, and selects a clicked branch, whose row then shows a "Check out" button (`checkoutGitBranch`, backed by `checkout_git_branch`/`checkout_remote_git_branch`), surfacing a failed checkout (e.g. a dirty-tree conflict) via a `sonner` toast. While agents work in that checkout, `lib/useWorkingAgentsConfirm.ts` asks first. It uses `runningAgentsInCheckout` (`lib/runningAgents.ts`): agent panes that are working or blocked, in any workspace on the same host whose folder, secondary folders or live directory is inside the repo root, nested linked worktrees excluded. For a local branch without a linked worktree the dialog also offers "Open in a worktree" (`createWorkspaceFromDraft`). |
| `components/organisms/GitCommitList.tsx` | Commits section of `GitPanel`: paginated commit log for the current branch (`readGitCommitLog`, backed by `read_git_commit_log`/`read_remote_git_commit_log`, 50 commits/page), loading the next page when scrolled near the bottom (`lib/scroll.ts`'s `isScrolledNearBottom`); if that fails, a Retry row ends the list. Clicking a commit fetches its diff (`readGitCommitDiff`, backed by `read_git_commit_diff`/`read_remote_git_commit_diff`) and swaps in `CommitDiffView`. Each row's "Cherry-pick" button asks first while agents work in that checkout, like `GitBranchList`. |
| `components/organisms/GitWorktreeList.tsx` | Worktrees section of `GitPanel`: renders the `GitWorktreeInfo[]` passed down from `GitPanel` (no fetch of its own). Create form (`molecules/WorktreeFields` + `lib/useWorktreeDraft.ts`) takes a branch and derives an editable path from it (`lib/worktreePath.ts`'s `deriveWorktreePath`, `../<repo>-<branch-slug>`, relative to the repo root from `repoPrefix`, then resolved to an absolute path), via `createGitWorktree` (`create_git_worktree`/`create_remote_git_worktree`). Each row has "Open" (open as workspace) and "Launch" (launch an agent there): both switch to an existing workspace on that folder/host, else `lib/openFolderWorkspace.ts`'s `createWorktreeWorkspace` adds the folder to the current workspace's project and creates + opens a workspace — the same helper `ProjectScreen`'s bulk worktree import uses; "Launch" also starts an agent session in it. Every row except the main worktree (`isMain`, only ever set by the remote listing — the local listing leaves the main worktree out) has a remove action gated by `useConfirm` (`remove_git_worktree`/`remove_remote_git_worktree`; a dirty worktree is refused server-side and surfaced as a toast). The confirmation names the files that Git ignores and that go too (`readIgnoredFiles`, `molecules/IgnoredFilesWarning.tsx`), or says that they could not be read. |
| `components/WorkspacePanel.tsx` (tabs) | Side panel tab rail (`PaneTabRail`: lucide icon + label per tab, Left/Right/Home/End keys, wraps instead of scrolling, collapses to icon-only with tooltips below 480px). Tabs: Files (the default), Git, Diff, Browser. Any persisted tab id that is not one of these, such as a removed `tools`, `run`, `config` or `skills`, falls back to `files`. The panel has no per-workspace env, setup/run or account editor: values already stored on a workspace (`env`, `setup`, `run`, `launchDefaults.accountId`) are kept, and `env` and the account still apply at launch. |
| `components/organisms/DiffPanel.tsx` (actions) | Per-file reviewed toggle (see "Durable review notes" below), per-file stage toggle, whose icon (`molecules/DiffFileListItem.tsx`) shows the stage state: staged, partly staged or not staged, and Discard (confirmed via `useConfirm`; hidden for renames), plus Stage all / Unstage all (both scoped to the workspace folder, like the diff) in the file list header, and the commit bar (`molecules/CommitBox.tsx`, `commit_git_changes`, which in a subfolder workspace commits only the folder's staged changes — see "Git paths when the workspace folder is a subdirectory"; it names or counts the partly staged files, whose unstaged changes the commit leaves out). The description opens from a button, and an unfinished message is kept in memory (`lib/commitDrafts.ts`) while the panel is hidden. Once the diff is read, nothing is staged and the branch has commits to push, the bar offers Push instead, through the same `runGitSyncAction` as the Sync section, whose messages name the workspace; after a commit on a branch without an upstream it offers Push without a count. That offer and the "Committed" message end when another branch is checked out. Only a click on it pushes: it does not take focus after a commit and is disabled for `PUSH_ARM_DELAY_MS` every time it appears or its branch changes (`molecules/PushButton.tsx`), so a double click or a second Enter cannot push. The click reads the branch again and pushes nothing if it is not the one the offer was for. On a remote workspace the counts are read again when a poll finds another diff, not with every poll. A file is partly staged (`FileDiff.partlyStaged`) when it also has unstaged changes, in every scope: its toggle stages the rest, or unstages it in the Staged scope (`stageActionOf`), and Stage all is offered as long as one is listed. The All scope adds a row without hunks for a staged change that the worktree undoes (e.g. a new file staged, then deleted). File rows show the name first and cut the directory (`atoms/FilePath.tsx`). The file list is keyboard-navigable (`j`/`k`, arrows, Home/End), the panel uses a geometry-preserving skeleton while loading, and line-anchored review comments flow into the same review surface and the header can add review notes, then copy a plain-text review brief or send it to the agent session named on the button (`useAgentTarget`: the last-focused pane if it is a running agent, else the first one; disabled when there is none). `lib/sendToSession.ts`'s `pasteIntoSession` writes it without a trailing Enter, and the panel shows "Sent to …" once the write succeeds, until the notes or comments change. **Durable review notes:** `store/diffReviews.ts` keeps the notes, line comments and reviewed marks in `diff-reviews.json`, per workspace and then per root (`folder:host`); deleting the workspace removes them, and `parseDiffReviews` drops anything invalid on load. `lib/diffReview.ts` ties a comment to its line's text plus up to three neighbouring lines each side. It is placed again on every diff, never rewritten: it follows the code when it moves (same text, and at least half of the neighbours match), and the list then says "moved from line N". When look-alike lines exist, now or when the comment was written, it only holds at its original line, because another copy could be mistaken for a deleted original. Otherwise it stays listed with its last known line and a reason ("code changed or committed", "code changed" in Branch, "code changed or past the part shown" in a file shown only in part, "code changed or not in this scope" in the staged/unstaged views), which the brief repeats. A reviewed mark stores the file's content id and a fingerprint of its diff and only counts while one of them still matches (see "The Branch scope of the review"), so an edit clears it and staging does not. A file without text hunks (binary, mode change, pure rename) or shown only in part (`truncatedFrom`) cannot be marked, because a change to it would not show, and is left out of the reviewed count. The notes field stays disabled until the saved reviews are read. Writes are debounced; `lib/flushPendingWrites.ts` writes what is pending (reviews and layout) before a tray Quit and before an update restart, but a crash or a kill can lose the last 300 ms. Backed by `stage_all_git_changes`, `unstage_all_git_changes`, `commit_git_changes`, `discard_git_file` and their `_remote_` twins in `commands/git_commit_ops.rs`. Discard restores the file to HEAD (staged and unstaged) when HEAD holds a blob at that path, and deletes it only when git itself reports it untracked or newly added (git never reports a path beyond a symlink or inside `.git`); anything else is refused. Paths are validated (relative, no `..`, no `.git` segment), taken literally rather than as glob pathspecs, and — remotely — resolved from the repo top level, since diff paths are root-relative even when the workspace folder is a subdirectory (the remote per-file stage/unstage and untracked listing use the same root base). Before any destructive step, discard also refuses a path whose parent chain holds a symlink or junction: locally via `symlink_metadata`, remotely via `[ -L ]` on each parent plus a `realpath`-vs-`pwd -P` containment check. Per-file unstage resets the index entry from HEAD's tree directly, so bracketed paths are never glob-matched. These remote git scripts run under `bash -c` and assume a POSIX remote host (`dirname`, `realpath`, `tr`, `rm`); Windows remotes are not supported. The commit bar is hidden when there are no changes, nothing staged and nothing to push. |
| `components/atoms/EmptyState.tsx`, `components/atoms/LoadingState.tsx` | Shared empty and loading (spinner + label, `role="status"`) states. The side panel tabs, `AsyncStatusIndicator`'s loading branch and App's initial load use them; prefer them over ad-hoc "Loading…"/"Empty." paragraphs. |
| `components/organisms/GitSyncSection.tsx` | Sync section of `GitPanel`: push/pull/fetch (`pushGitBranch`/`pullGitBranch`/`fetchGitRemote`) plus ahead/behind status (`readGitSyncStatus`), run through `lib/gitSyncAction.ts`'s `runGitSyncAction` (error toast, then a status re-read). Pull stays `--ff-only` (#435) and reports a diverged branch as the distinct `git_diverged` error code (`explain_pull_failure` in `workspace_tools.rs`, set on the `AppError` itself rather than matched by message text) rather than the generic `git_error`/`ssh_error`. A `git_diverged` failure surfaces a "Merge & resolve conflicts" action: `mergeGitBranch` runs a real (non-ff-only) merge that's allowed to land real conflicts (`merge_git_branch`/`merge_remote_git_branch`, which treat "landed real conflicts" as `Ok` by checking the index/`ls-files -u` rather than matching git's exit text), then renders `ConflictResolutionPanel` inline; `abortGitMerge` (`abort_git_merge`/`abort_remote_git_merge`, i.e. `git merge --abort`) backs the panel's `onAbort`. |
| `components/organisms/ConflictResolutionPanel.tsx` | Shared, caller-agnostic pick-a-side conflict resolution UI (`commands/conflict_resolution.rs`'s `list_git_conflicts`/`list_remote_git_conflicts` + `resolve_git_conflict_hunk`/`resolve_remote_git_conflict_hunk`, via `lib/gitConflicts.ts`). Props are `folder`/`remoteHost` plus `onResolved`/`onAbort` callbacks — it knows nothing about which operation (merge, pull, rebase, cherry-pick) produced the conflict, so future rebase/cherry-pick callers can reuse it unchanged. Renders each conflicting file's hunks side-by-side (ours/theirs, via the `ConflictHunkRow` molecule); picking a side re-fetches the full conflict list (hunk ids are line offsets that shift once a file is edited, so ids aren't reused across an apply). A file the pick-a-side model can't represent (binary, or a delete/modify conflict with no ours/theirs content to choose between) is reported with its `reason` instead of hunks, offering `onAbort` rather than forcing a resolution. `onResolved` fires once no conflicts remain at all (including no unresolvable ones). |
| `components/molecules/GitRepoBadge.tsx` | Branch + dirty-count badge for a project folder that's a git repo (`ProjectScreen`'s Folders section). Renders as a real `<button>`, not a plain span, once the folder backs a workspace: clicking it calls `lib/workspacePanelTab.ts`'s `revealWorkspacePanelTab(workspaceId, "git", folder)` — the same "reveal the panel on tab X" helper the preview pane's Globe button and command palette already use — and then `onOpenWorkspace`, so opening via the badge lands on the dedicated `git` tab, scoped to the clicked folder, instead of the default `files` tab. |
| `components/organisms/CommitDiffView.tsx` | Renders one commit's diff by reusing `DiffPanel`'s own building blocks — the `DiffFileListItem`/`DiffHunkList` molecules and `FileDiff` parsing (`lib/gitDiff.ts`) — rather than a second diff renderer, plus a back button to `GitCommitList`'s log view. |
| `components/SessionPane.tsx` | Single pane: slim header (split right/down, fullscreen toggle, reset-with-confirm, export, close) + `Terminal`. The title stays on one line, cut with an ellipsis, and its tooltip shows it whole. Every header button is 24px; below a 240px header, split and fullscreen move into the "More actions" menu, and so does the focus if one of them had it. It is also a draggable + droppable leaf via `@dnd-kit/core`: dropping on another pane's edge (top/bottom/left/right) splits in that direction regardless of the target's current axis, dropping on its center swaps the two panes, and a live `PaneDropZone` overlay previews the landing zone (`lib/dropZone.ts` computes the zone, `lib/paneTree.ts`'s `dropLeaf` performs the tree mutation). When the session is blocked and `usePtySession` captured a live prompt, the pane also renders an inline permission card (tool, summary, command/path, options, Focus terminal, Copy prompt text, dismiss); see "Reading and answering a prompt". |
| `components/Terminal.tsx` | xterm.js host scoped to a `sessionId`. Receives raw output bytes over a per-session channel; `pty-exit` is filtered by id. |
| `store/workspaces.ts` | Zustand store: workspace CRUD, all local — `tauri-plugin-store` is the only source of truth (no remote sync). |
| `store/settings.ts` | Terminal font size, terminal theme (plus `systemDarkTheme`, the dark half of the "System" choice), terminal scrollback, copy-on-select, screen reader mode, default agent, notification prefs — all local-only, loaded from `tauri-plugin-store`. |
| `lib/terminalThemes.ts` | Curated xterm `ITheme` palettes (`TERMINAL_THEMES`, one of them — Atelier Light — flagged `appearance: "light"`) + `getThemeEntry(id)` with default fallback + `resolveThemeId` for the `"system"` pseudo-theme. `lib/useResolvedTheme` turns `settings.terminalTheme`/`systemDarkTheme` and the OS `prefers-color-scheme` into the active entry, which `Terminal` (xterm palette), `useThemeVars` (app chrome: `.themed` + `.light` on `<html>`, replacing the `.dark` set in `main.tsx`), the sonner `Toaster` and mermaid in `MarkdownHtml` all read. `.light` in `index.css` sets `color-scheme: light` and swaps the tokens `:root` pins for a dark ground (`--signal-amber`, `--violet`, `--flame`, the foreground ramp, borders and chart series, plus elevations). |
| `lib/usePtySession.ts` | React hook: tries `pty_attach` first (reattach to an already-running session, e.g. after a background-unmount), falling back to `pty_start` with a per-session byte `Channel` for output; wires the `pty-exit` event. |
| `lib/rendererPool.ts` | `RendererPool`: bounds live WebGL contexts. Visible panes acquire a pooled `WebglAddon` (≤ cap, LRU by focus recency); hidden panes release theirs. Pure bookkeeping; attach/dispose injected as callbacks. |
| `lib/copyMode.ts` | Pure keyboard copy-mode state machine: `enterCopyMode`, `reduceCopyMode` (hjkl/arrows, `g`/`G`, `0`/`$`, visual `v`, `y`, exit), `mapCopyKey`, `selectionRange`, `linesToReveal`. Its rows are xterm buffer rows, history included; `Terminal` renders the selection via `term.select()`. |
| `lib/agents.ts` | `AGENTS` map + `buildCommand(agentId, folder, remoteHost?)`. |
| `components/ui/*` | shadcn primitives. |
| `lib/utils.ts` | `cn` helper. |
| `lib/invokeList.ts` | `invokeList<T>(cmd, args)`: `invoke` for list-returning commands, coercing a `null` reply to `[]` at the IPC boundary. The side-panel loaders (files, diff, git lists) go through it so a null reply can't crash a panel on `.length`. |

Preview-grab markup (Milestone E): after grabbing an element in the preview pane,
`GrabConfirmationSheet` can annotate the captured crop before it is delivered. Attach goes
to the agent session named on its button, through `useAgentTarget` and `pasteIntoSession`.
`lib/markupShapes.ts` defines the five shapes (rect, arrow, freehand, pin, text), the
colour/stroke-width palette (`MARKUP_COLORS`, `MARKUP_STROKE_WIDTHS`) both renderers share,
and the SVG path builder;
`lib/useMarkupEditor.ts` owns the editing state (the *sheet* calls it, so it can read
`shapes` for export); `MarkupToolbar` + `ScreenshotMarkupCanvas` are the tool row and the
SVG drawing surface; `lib/compositeMarkup.ts` replays the shapes onto a canvas to burn them
into the PNG. Two things are load-bearing:

- **One compositing path.** Save Screenshot, Copy Image, Copy and Attach all resolve their
  bytes through the sheet's `annotatedForDelivery`, so they can never disagree. With no
  shapes it returns the crop untouched (no re-encode). With shapes it re-runs
  `BrowserGrabScreenshotSchema` against a **recomputed** `byteSize` — `toDataURL`
  re-encodes from RGBA and can push a crop that fitted `GRAB_BUDGET.maxScreenshotBytes`
  past it. Over budget errors; there is deliberately no downscale, lower-quality
  re-encode, or dropping of marks to make it fit. Save Screenshot and Copy Image fall
  back to delivering the raw crop, but Copy and Attach send nothing at all — handing the
  agent an unannotated image would be worse than sending none. Because that banner
  describes the payload just delivered (or withheld), the sheet — not `PreviewPaneBody`
  — decides when a stale banner is cleared.
- **No height cap while annotating.** The overlay maps pointer coordinates through the
  `<img>`'s bounding rect, which only matches the `<svg>`'s while the image is free to take
  its natural aspect ratio. That is why the collapsed preview's `max-h-48` is dropped (and
  the sheet widened to `sm:max-w-2xl`) rather than kept, when Annotate is on. The collapsed
  preview shows the raw crop while the marks it hides are still exported, so the toggle reads
  `Annotate (N)` once marks exist — that count is what keeps the collapsed state honest.
- **Markup is pointer-only (WCAG 2.1.1, #344).** `ScreenshotMarkupCanvas`'s drawing surface
  has no keyboard equivalent for placing or removing marks — mitigated by annotation being
  strictly optional (Copy and Attach both work with zero marks), which the sheet says
  explicitly under the canvas while annotating. The toolbar's Undo/Redo/Clear and the
  sheet's Copy/Attach/Save Screenshot are ordinary buttons with visible or `aria-label`
  names, so they stay keyboard-reachable even though freehand drawing itself is not.

### Desktop backend (`apps/desktop/src-tauri/`)

| File | Role |
| --- | --- |
| `src/lib.rs` | Tauri builder, plugin registration, PTY commands keyed by session id, reader threads. |
| `Cargo.toml` | Rust deps. |
| `capabilities/default.json` | Permissions granted to the main window. Grant only what the frontend calls. |

Conflict resolution commands (`src/commands/conflict_resolution.rs`), backing `ConflictResolutionPanel`:

- `list_git_conflicts(folder)` / `list_remote_git_conflicts(host, folder)` — list conflicting
  files. Local reads conflicts off `git2`'s `Index::conflicts()`; remote structurally parses
  `git ls-files -u` (mode/object/stage triples per path — stage 1/2/3 = ancestor/ours/theirs),
  not a hand-rolled diff regex. A file with both an "ours" and a "theirs" index stage has its
  working-tree content parsed for standard (optionally diff3) conflict markers into
  `ConflictHunk { id, ours, theirs }`; a missing side (delete/modify), non-UTF8 content
  (binary), or a resolvable-looking file with no markers left are all reported as
  `resolvable: false` with a `reason` instead — the pick-a-side model can't represent them, so
  nothing is force-resolved.
- `resolve_git_conflict_hunk(folder, path, hunkId, side)` / `resolve_remote_git_conflict_hunk(host, folder, path, hunkId, side)`
  — replace one hunk's marker block with the chosen side's content and rewrite the file (local:
  `std::fs::write`; remote: `cat >` over SSH, mirroring `commands::remote_file`'s pattern).
  Once a file has no conflict markers left, it's staged (local: `Index::add_path`; remote:
  `git add`) and the call resolves `true`. A hunk `id` is the 0-based line index of its
  `<<<<<<<` marker at read time — not stable across an edit — so `ConflictResolutionPanel`
  re-fetches the full conflict list after every applied hunk rather than reusing stale ids.

Empty versus failed git reads. Only what is legitimately absent reads as empty: no repository (or no
folder), no commits yet, no upstream (also a detached HEAD, an
upstream whose tracking ref is gone, or a branch that tracks a URL).
Anything else, such as a broken repository or an unreachable host, is an error, and every panel shows
it with a Retry (`AsyncStatusIndicator`) in place of its content, never as a toast:

- Locally, `if_exists`/`discover_repo` (`commands/git_backend.rs`) tell the two apart by libgit2's
  error code. Remotely, `read_remote_git` first runs `git rev-parse --git-dir` and matches git's
  messages under `LC_ALL=C`; it also ends a connection that stops answering (`SERVER_ALIVE_OPTS`).
  A new remote read should go through it, without `2>/dev/null` on the command that matters.
- `read_git_diff` returns `{ files, untrackedError }`. When only the untracked files can't be read, the
  rest of the diff is kept and `untrackedError` shows above it, instead of "No changes".
- Paths from a remote diff can be quoted (`unquote_git_path`), and the list of untracked files separates
  its fields with NUL. An untracked symlink reads as its target path and is never followed, as locally.
- An untracked file over 256 KiB is cut at its last whole line within that size, locally and remotely.
  `FileDiff.truncatedFrom` then holds the line count of the whole file, which the counts use, and
  `DiffHunkList` shows a note above the lines. Staging takes the whole file. Past 16 MiB, neither side
  reads the whole file on each refresh: `truncatedFromAtLeast` is set, the counts read "+N or more"
  (`formatAdded`), and the file has no `contentId`. A binary file shows and counts no lines.
- `FileDiff.version` is a hash of a file's row in the diff. On a refresh, `reuseUnchangedFiles` keeps the
  previous object of each file whose version is the same, and a background refresh that finds nothing new
  sets no state (but for the "Updated" time, at most every 30 s). `DiffHunkList` compares and highlights a
  line when it is first on screen, and keeps the result while the hunks are the same object.
- A count that can't be read shows a "?" (`atoms/UnknownCountChip`): the Diff tab's badge, the Git
  panel header's ahead/behind, and a project folder's badge.
- `AppError::git` and `AppError::ssh` mask the credentials of any URL in their message
  (`mask_urls_in_message`), since git can quote a remote URL with its password.

Where a branch started (`commands/branch_base.rs`, `lib/branchBase.ts`):

- `read_branch_base` and its remote twin name the base branch, the commit shared with it, and how many
  commits the branch adds. The base is the one the user chose, else the default branch that the remote names,
  else `main` or `master`, on the remote first. It is `null` when none exists or when the chosen one is gone:
  the UI then asks, and never guesses.
- `set_branch_base` keeps the choice in the repository's git config (`branch.<name>.atelier-base`), so every
  worktree sees it and git removes it along with the branch.
- Neither command fetches: the answer is about what was last fetched.
- `lib/useBranchBase.ts` reads the base of one folder and drops a stale answer.
  `organisms/BranchBasePicker.tsx` shows it and saves another choice.

The Branch scope of the review (`WorkspacePanel`, `DiffPanel`, `lib/useReviewScope.ts`, `lib/branchReview.ts`):

- It is the "all" diff read from the commit shared with the base: committed, uncommitted and untracked
  work together. On the base branch itself that is what is not pushed, plus the uncommitted work. Without a
  base it asks for one, and without a shared commit it says so: it never shows an empty diff instead.
- Opening the review, or asking for it with a Review button, reads the "all" diff and the base once each. If
  the diff is empty and the branch has commits of its own, the review starts on Branch, otherwise on All. It
  never changes scope after that, nor once the user has picked one. Coming back to the tab keeps Branch.
- While Branch is on screen, the base is read again when the tab is opened, on a refresh, after a push, and
  when git changed: the local watcher says so, or a poll of a remote finds another diff. A remote commit that
  leaves the diff as it was is therefore only counted after a refresh.
- Its rows have no stage state, so staging, discarding and committing are left out; Push stays. Files are
  marked "not committed" from the git status.
- `store/workspaceGitSummary.ts` and the commit bar are about uncommitted work, so a Branch diff never feeds
  them. They get their own "all" read when git changed, and when Branch is shown before one has landed.
- A reviewed mark holds the file's content id and a fingerprint of the diff (`reviewedMark`). Either one
  matches in All and Branch, so a mark holds in both until the content changes. Staged and Unstaged can show a
  part of the changes and go by the fingerprint alone.

Finishing a worktree (`commands/finish_worktree.rs`, `commands/git_machine.rs`, `lib/finishWorktree.ts`,
`lib/useCleanUp.ts`, `components/organisms/FinishWorktreeView.tsx`):

- The view opens for a linked worktree from the review, the Git tab and the command palette. It shows four
  steps with their state in git: commit, push, merge, clean up. Atelier never merges: it opens the page of the
  host that creates a pull request (`lib/pullRequestUrl.ts`), and offers none for a host it does not know.
- `read_finish_state` reads that state, and fetches only when asked to: "Check if merged", and "Clean up…" before
  it asks to delete branches. "Remove folder, keep branch" does not fetch. All decisions are in
  one place: `GitMachine` only answers questions, on this computer or as one script over SSH, so the remote
  twins cannot decide otherwise.
- The branch counts as merged when its commit is in the base, or when merging it would change nothing
  (`git merge-tree`, Git 2.38 or later; 2.40 once the base was merged into the branch). The second check is
  repeated from every commit where the branch left the base, so that a revert is seen. It runs without merge
  drivers. A failure, a conflict or an unknown base is "cannot confirm", which is treated as not merged.
  A local base is judged by the branch it tracks, or by the one of the same name on `origin`.
- `clean_up_worktree` gets the plan that the user confirmed and checks all of it again: uncommitted files, the
  commit, the list of ignored files, the merge. It then removes the folder, deletes the local branch at that
  commit only, and the branch on `origin` with a lease. It stops at the first failure and says what is done, so
  trying again repeats only the rest. Nothing is forced.
- With `checkOnly` it deletes nothing. The app calls it that way first, then closes the panes of the folder,
  as an open terminal keeps Windows from removing it, then calls it for real. Once the folder is gone, its
  workspaces are removed (`lib/worktreeWorkspaces.ts`). One that has other folders keeps those.
- It refuses the main worktree, a locked one, one with submodules or with another worktree inside, a paused
  rebase or merge, commits that no branch has, and a folder where an agent works or needs the user.
- On Windows it also refuses a folder that holds any link when Git is older than 2.54, as that Git can follow a
  junction and delete what it points to. pnpm makes such links in `node_modules`. A newer Git leaves each junction and
  the folders around it, yet reports success, so Atelier then removes those links and empty folders itself. It never
  deletes a file there: when anything is left, the clean-up reports it and stops before the branches.

The project check, backend (`commands/project_check.rs`, `commands/check_output.rs`, `commands/work_state.rs`):

- `run_project_check` runs the user's command in a folder and answers once it is over, with `passed`, `failed`,
  `timedOut`, `stopped`, `notStarted` or `lost`. It rejects only bad input. `passed` needs a received exit code 0.
  The exit codes 126 and 127, which shells use for a command they cannot find or start, count as `notStarted`.
- The command runs in `sh`, started from the user's interactive login shell, so it has the PATH of a pane. What the
  shell files print is left out. On Windows it runs in `pwsh`, and a failed program fails the check even when a later
  statement succeeds. The command reaches either shell through an environment variable, not an argument.
- Both streams go through one pipe, which keeps their order. The outcome holds the last 5,000 lines or 1 MB.
- `stop_project_check` ends the process group and every descendant that left it. A stop that arrives before its run
  wins, so an `id` must be new for each run. Closing Atelier or reloading its page stops all checks. A program that the
  command left in the background when it ended is not stopped.
- Over SSH, `sh -s` reads the script from stdin, so neither the command nor the env is in the remote process list.
  That stdin stays open: once it ends, because of a stop or a lost connection, the script ends its processes. The
  script also has its own limit, 15 s after the local one. A line that is unique to the run carries the exit code. Without that
  line the result is `lost`.
- `read_work_state` hashes the commit and the content of each file that `git status` calls changed or untracked, also
  inside submodules, also those that the repository tells git to ignore (a submodule that ignores its own submodules is obeyed). Staging alone changes nothing. It takes no lock, never writes the index, and runs no program that a
  plain `git status` would not run. It is `null` when anything cannot be read, or after 20 s. Changes inside an untracked
  nested repository do not count. Values from two machines cannot be compared.
- A run reads that state first. A stop ends the read too. After the 20 s the command runs all the same, with a
  `null` state. The command's own limit starts with the command.

Files that two agents change (`commands/shared_changes.rs`, `lib/sharedChanges.ts`, `store/sharedChanges.ts`):

- `read_shared_changes` and its remote twin take two folders. They return `null` unless these are two
  worktrees of one repository whose branches have a merge base. The whole worktree counts, also when
  the folder is a subfolder.
- Each side is compared with the merge base: committed, staged, unstaged and untracked changes. The line
  ranges are those of the base, so both sides count alike. Like in a git merge, changes that touch
  overlap unless they are identical, and a file that is the same on both sides is left out. A file with
  an unresolved merge conflict overlaps with any change. One taken out of the index counts as deleted,
  also when it is still on disk. A lock file is left out (`LOCK_FILES`). Only files changed on both sides
  have their content read.
- The local command uses libgit2. The remote one is a single `bash` script (with `awk` and `xargs`). The
  comparison is the same code, and each Rust test reads its repository both ways.
- A pair is two folders of one project on one machine, each with a running agent. Agents that share a
  folder count as one side, named after the workspace, or after the agent when it is alone there
  (`agentFolders`). A pair is checked when one of its agents finishes a turn
  (`lib/useSharedChangeChecks.ts`), when Home opens and when the Diff tab of one of them opens; there is
  no timer. At most two local checks run at once. A remote one waits for the other background reads of
  its host (`lib/hostReads.ts`, also used by Home's To review list) and is given up after 30 s. A failed
  check keeps the last result. A turn and Home use each workspace's primary folder, the Diff tab the
  root on screen.
- Home shows one line for each pair with overlapping lines (`organisms/SharedFileWarnings.tsx`). Dismiss
  hides it until the pair shares another file, or overlaps in one that did not overlap then. The Diff tab
  tags every shared file and explains it above the diff (`organisms/SharedFileNotices.tsx`). Both views
  leave out an ignored file, until it overlaps if it did not when it was ignored. Dismissed pairs and
  ignored files are kept in memory only.
- The answer holds the merge base (`base`). "Compare" and "See its changes" pass it to `read_git_diff` or
  its remote twin, which then count from that commit instead of `HEAD`: committed, uncommitted and
  untracked changes, without stage state. Only a full commit id is accepted, and only in the "all" scope.
  The Compare page then starts on its Branch scope. Opened in another way it starts on All, which counts from
  each side's last commit; choosing Branch reads the commit that the pair shares, and says so when there is
  none. With a commit given, the page checks its pair once when it opens, since a restart keeps its commit but
  not the results, and follows the shared commit if it moved (`lib/useSharedCommit.ts`).

Git paths when the workspace folder is a subdirectory of the repo (`GitRepoInfo.repoPrefix`, e.g. `apps/web/`):

- Status keys (`read_git_status`) and diff paths are repo-root relative, locally and remotely.
- The working-tree diff (`read_git_diff`) and Stage all cover only the folder: remotely via
  `-- .` (and `ls-files --others` run inside the folder), locally by checking each path against
  the literal prefix (`folder_scope`; its libgit2 pathspec is only a pre-filter, since libgit2
  globs can't match a folder like `app/[id]/` or `a!b/` literally). The status scan still sees the
  whole repo; the frontend drops status entries outside the folder. A status read that lands (or
  fails) after the root changed is dropped, like the diff path mapping. A move out of the folder
  stays one staged rename row keyed by its in-folder path.
- Commit takes only the folder's staged changes; changes staged outside it stay staged and are
  not committed. A rename across the folder boundary is one staged row in the Diff tab, so both
  halves are committed together. Nothing staged inside the folder is an error ("Nothing staged in
  this folder to commit"). Any conflicted index entry, in the folder or not, is refused, as is a
  repo mid-merge, rebase or cherry-pick. The first commit of an unborn branch works. At the repo
  root (empty prefix) commit is unchanged: the whole index, a plain `git commit` remotely.
  - Locally (`folder_commit_tree`) the tree is written from a scratch in-memory index: HEAD's
    tree, with every staged change touching the prefix copied over from the real index (deletions
    included). The real index is left alone: its in-folder entries now match the new HEAD.
  - Remotely the same index is built in a `mktemp -d` file and committed with
    `GIT_INDEX_FILE=… git commit`, so hooks and signing still run. `git commit -- .` is not used
    because it commits the paths' working-tree state, unstaged edits included. Index records are
    looked up with one batched `ls-files` and kept by exact path (a literal pathspec still matches
    a directory's contents); bash < 4 falls back to one `ls-files` per path. Any lookup failure
    aborts before the commit. Afterwards, like `git commit --only`, every path the commit changed
    is copied from the scratch index back into the real one, so a pre-commit hook that re-stages
    files can't desync it. The copy is one `--index-info` write (removals as mode-0 records), so
    it lands whole or not at all; if it fails, the error says the commit was still created.
  - The real index isn't locked while hooks run: a `git add` of a committed path made during a
    slow hook is overwritten by the copy-back (the working tree keeps the edit).
- Unstage all resets only the folder's index entries to HEAD (`git reset -- .`; at the repo root
  still a full `git reset`). It does not pair renames, so unstaging a move out of the folder leaves
  the outside half staged.
- Blame takes a folder-relative path. Remote blame runs inside the folder; local blame
  (`git_blame_blocking`) prepends the canonicalized `repo_prefix` itself, since HEAD's tree and
  `blame_file` resolve paths from the repo root.

SSH host options and connection test (`src/commands/ssh.rs`, `src/commands/ssh_connection_test.rs`):

- **Per-host options.** A registered host (`SshHost` in `lib/agents.ts`) may
  carry `hostname`, `user`, `port` and `identityFile` (an absolute path to a
  private key). Rust reads them straight from the registry:
  `init_ssh_host_registry` (called from `setup`) keeps the `ssh-hosts.json`
  store instance, which is the same in-memory instance the frontend's
  `LazyStore` writes to (tauri-plugin-store returns the already-loaded store for
  a path), so there is no sync step and no stale copy.
  `configured_host_options(alias)` returns a `HostOptions`, and
  `host_option_args` turns it into `-o HostName=… -o User=… -o Port=…` (one `-o`
  per set field, so a hand-added alias that isn't in `~/.ssh/config` still
  reaches the machine the user entered) followed by `-i <path> -o
  IdentitiesOnly=yes`. They are applied in `ssh_exec_with_host_options` (so
  every `ssh_exec`/`ssh_exec_own_connection`/`SshTarget` caller gets them), in
  the preview port forward, and in `pty_start` for `ssh` PTYs
  (agent/terminal/script/log panes), where the host is the argv element after
  `--` that `buildSshWrapArgs` always emits. They sit before ssh's shared `-o`
  block and before `--`; ssh is still invoked with the **alias**, so the alias's
  other `~/.ssh/config` settings (ProxyJump, …) keep applying and command-line
  values win over the config file's for the same key. An empty field passes
  nothing, so ssh falls back to its config for it. **Imported rows follow
  `~/.ssh/config`.** `importHosts` marks rows with `source: "ssh-config"`; for
  those, `host_option_args` gets no HostName/User/Port (only the identity file),
  so a later config edit still applies. Saving a row whose hostname/user/port
  were edited in the dialog (or adding one by hand) sets `source: "manual"`, and
  from then on its values are passed as overrides. Rows saved before `source`
  existed have no marker: `follows_ssh_config` treats them as imported while
  `parse_ssh_config` still resolves the alias to exactly the stored values (the
  config is only read for unmarked rows, and its parse is cached by file mtime
  and size). The dialog shows "Follows ~/.ssh/config for this alias; edit a
  field to override" for an untouched imported row, since the values it displays
  are the import-time snapshot, not what ssh uses. Every field is validated at
  both boundaries: `lib/sshHostValidation.ts` in the dialog, and again whenever
  Rust reads the registry (`is_safe_ssh_token`-based `is_valid_ssh_hostname`:
  letters, digits, `.-_:`, ≤253 chars; `is_valid_ssh_user`: letters, digits,
  `.-_@`, ≤255 chars; neither may start with `-` or contain `%` tokens;
  `is_valid_port`: 1–65535). Both sides run the same samples from
  `packages/shared/src/fixtures/sshHostFields.json`, so the two validators can't
  drift. An invalid field is dropped on its own, as is an identity file that
  fails `validate_identity_file` (absolute, no `%`/`${` that ssh would expand,
  exists, regular file — metadata only, never the key; re-run on every lookup,
  so a moved key falls back to ssh's own key discovery). Registry rows are
  deserialized one by one, so a malformed row only loses its own options.
  **Shared connection.** Status polls, the folder picker, and git and file
  calls (`ssh_exec`, `ssh_exec_shared`) share one connection per host through a
  ControlMaster socket (`SshTarget`). Its path hashes the host's
  resolved option args and what `ssh -G` prints for them, so distinct hosts never
  share a socket, and an edit in Settings or anywhere in the ssh config
  (`Include`, `Match`, wildcards) gives a new one. `ssh -G` runs at most once per
  5 s and host, so a call can still use the old target that long after an edit,
  or open a connection to the new one under the old name.
  An edit that `ssh -G` doesn't show for this host, such as a jump host's own
  entry or a DNS change, keeps the old connection until it has been idle for
  30 s. When `ssh -G` fails, nothing is shared. An already-open pane keeps
  polling over the connection it has, though only every 5 s after an edit. Once
  that connection ends, its polls open their own instead of a shared one, because
  ssh would then connect to the new target under the old socket name.
  On Linux the socket is in `$XDG_RUNTIME_DIR` (else `~/.cache`), never in a
  world-writable folder, because ssh trusts whatever listens on it. The folder
  is probed once; when none will do, nothing is shared. Nothing
  closes the connection explicitly: `ControlPersist` ends it 30 s after its last
  use, so closing a pane can't cut another caller off. `SERVER_ALIVE_OPTS` ends a
  dead one within about 15 s, and ssh then connects again. ssh also opens a
  connection of its own when the server refuses one more session (`MaxSessions`,
  10 by default); the notes it prints about that are left out of error messages
  (`without_connection_sharing_notes`). On Windows, whose ssh can't multiplex,
  these calls and port forwards never try to share, even when the user's ssh
  config sets `ControlMaster` (`platform_opts`): each opens its own connection,
  and polls run every 5 s. Interactive panes still follow that config there, and
  so does the ssh that `ProxyJump` starts. Interactive
  panes, port forwards, connection tests, agent sync steps and transcript reads
  (`-C`) keep their own connections.
- **`test_ssh_connection(host, hostname?, user?, port?, source?, identityFile?,
  agentBinary)`.** Tests the dialog's current (possibly unsaved) values,
  resolved like the registry's (an imported, untouched row leaves its target to
  the config) but checked with the same validators and rejected instead of
  dropped (`probe_options`), so a manual row's pass refers to the target on
  screen (for an untouched imported row it refers to what `~/.ssh/config`
  resolves, which the dialog notes: "Follows ~/.ssh/config for this alias; edit
  a field to override"); the dialog disables the button while any value is
  invalid. One fresh ssh round trip with `BatchMode=yes` (fails instead of
  prompting), `ControlMaster=no`/`ControlPath=none` (neither Atelier's sockets
  nor a user-config master can hide an auth problem), the shared
  `ConnectTimeout=5`, and a 15 s overall kill timeout (a blocking rc file would
  otherwise hang it). Host keys use the same `StrictHostKeyChecking=accept-new`
  as panes, so testing a new host trusts its key exactly as opening a pane
  would. The probe runs with `-v`: the connection check passes with "…; new host
  key trusted (<type> <fingerprint>)" so the user can verify it, but only when
  ssh logged a line starting `Warning: Permanently added` and a `debug1: Server
  host key:` line, both before an `Authenticated to` line it also logged (fails
  closed; anything after that line may be the remote side's stderr). A changed
  key is still refused by ssh; with exit status 255 and the warning before any
  `Authenticated to`, the check fails with "Host key changed since it was
  trusted — verify it before reconnecting". These checks make the messages hard,
  not impossible, for the server to fake (an sshd Banner is also pre-auth).
  `debug`, `Authenticated to`, `Transferred:` and `Bytes per second:` lines are
  skipped when picking ssh's last stderr line as a failure reason. On timeout
  the output so far is kept: with the auth marker present the connection passes
  and the agent check fails with "Login shell didn't finish within 15s"; without
  it the connection fails as timed out. The remote command echoes a marker once
  authenticated, then runs `command -v <agentBinary>` through `"$SHELL" -l -i
  -c`, the same interactive login shell remote panes launch the agent in, and
  prints the result on a marker-prefixed line because rc files may write their
  own output. Output is parsed line by line into `identity` (only when a file is
  given; if it fails, the network checks are `skipped`), `connection` (fail =
  the changed-key message above, else ssh's last non-debug stderr line), and
  `agent` (pass = resolved path, or `Shell alias: …` when `command -v` reports
  an alias). Each is `{ status: "pass" | "fail" | "skipped", detail? }`.
  `agentBinary` is the default agent's `agentBinaryName` and is checked against
  a CLI-name character set before it reaches the remote shell.

Agent detection (`src/commands/agents.rs`):

- `detect_machine_agents(host?, binaries)` — reports, for this machine or an
  SSH host, the OS (remote: `/etc/os-release` `PRETTY_NAME`, else `uname -s`;
  local: the `os_info` crate), the
  architecture, and for each agent binary its absolute path and the version
  from `<binary> --version`. It looks in the install folders first
  (`~/.local/bin`, `~/.opencode/bin`), then on `PATH`, because a
  non-interactive shell often lacks the installer's `PATH` entry. The remote
  check is one SSH round trip in a login shell with a 20s timeout; each
  binary name is checked against the CLI-name character set first, and a
  `host` that is not a registered SSH alias is refused
  (`check_detection_inputs`). The Machines screen calls it through `lib/machineAgents.ts`. It is read-only:
  it installs and updates nothing.

Machine profiles and sync (`src/commands/agent_sync.rs`, `lib/agentRecipes.json`,
`lib/profileDrift.ts`, `store/machineProfiles.ts`, `store/machineSync.ts`):

- **Profile.** A `MachineProfile` (`lib/machineProfiles.ts`) is a machine's
  desired state: name, description, `agents` (each an `AgentId` and a
  version rule: `latest`, `stable` or `pinned` with a version) and
  `connectors` (names of connector catalog entries, see "MCP connectors"
  below). Each section is a list that `normalizeProfile` defaults to `[]`
  when a saved profile predates it, so a new section is one new field plus
  one default, with no migration. `store/machineProfiles.ts`
  (`LazyStore("machine-profiles.json")`) keeps `profiles`, `assignments`
  (hostKey `"local"` or SSH alias → profile id; one profile per machine),
  `autoUpdater` (see below) and the connector catalog `connectors`. Editing
  a profile installs nothing.
- **Recipes.** `lib/agentRecipes.json` holds, per agent, the docs link, the
  version rules its vendor installer supports, and per platform (`posix`,
  `windows`) an `install` command per rule and an optional `update` command.
  Claude Code: `curl -fsSL https://claude.ai/install.sh | bash` (`bash -s
  stable` / `bash -s <version>`), `irm https://claude.ai/install.ps1 | iex`
  on Windows (`& ([scriptblock]::Create((irm …))) <version>`), and `claude
  update` for Latest. OpenCode: `curl -fsSL https://opencode.ai/v2/install |
  bash -s -- --no-modify-path` (`--version <v>`), re-run to update, no Windows
  installer (manual install with the docs link). Codex and Pi have no
  recipe: manual installs. A remote host is always `posix`: detection and
  sync run a POSIX shell over SSH, so Windows remotes are not supported.
- **Drift.** `computeDrift` (`lib/profileDrift.ts`) compares the profile with
  `detect_machine_agents`' report: a missing agent, a pinned agent on another
  or unreadable version, an installed agent not in the profile ("Add to
  profile"; Sync never removes anything), and Claude Code's auto-updater
  state. **Latest and Stable have no newest-version lookup**: no vendor
  documents a cheap, reliable endpoint for the version a native installer
  would fetch, so an installed agent counts as in sync and the Agents tab
  offers Update instead. Drift is checked when the detail opens, after a
  sync and on Check again; there is no background polling.
  `useMachineDrift` also records each machine's count in `machineSync`'s
  `driftCounts` for the list badges.
- **Auto-updater.** Native Claude Code installs update themselves, which
  would undo a pin. A pinned Claude Code adds a step that sets
  `env.DISABLE_AUTOUPDATER=1` in every account's `settings.json` on the
  machine (the default `~/.claude` and each managed account folder), through
  `set_claude_auto_updater(host?, configDir?, disabled)`. It returns whether
  it changed the file: `true` means Atelier set it (`"atelier"`), `false`
  means the user already had it (`"user"`). The owner per account is kept in
  `machineProfiles.autoUpdater`. Once Claude Code is Latest, Stable or out of
  the profile, the drift asks to remove the key only where Atelier set it. A
  `settings.json` that is not a JSON object (invalid JSON, an array, a
  string) or that cannot be read is left alone and fails the step; only a
  missing file counts as empty. The account folder must be an absolute path
  that already exists: Atelier never creates it. A remote write decodes into
  a temp file beside `settings.json` (with the same mode, through `cp -p`),
  then renames it over the file, so a failed write never truncates it; a
  symlinked `settings.json` is resolved and its target replaced. Atelier
  does not read the file back: a hand edit after a sync is not seen.
- **Steps.** `driftSteps` turns each fixable item into a `SyncStep` with its
  exact command (or, for the auto-updater, a sentence naming the file edit),
  agents first. `SyncReviewDialog` lists them with checkboxes, the manual
  installs as items it can't tick, and a note when sessions run on the
  machine: running sessions keep their version until restarted.
- **Runner.** `run_agent_sync_step(runId, host?, step)` takes the structured
  step `{ agent, action, rule, version }`, never a command line: it builds
  the command from the same JSON (embedded with `include_str!`) and rejects
  an unknown agent, a rule the recipe lacks, a platform without an
  installer, and a pinned version that is not a plain dotted version. It and
  `set_claude_auto_updater` also refuse a `host` that is not an alias of the
  SSH host registry (`ssh-hosts.json`, read in Rust by
  `ensure_registered_host` in `ssh.rs`; with no registry loaded every remote
  host is refused). The webview writes that registry, so this guards against
  a wrong or stale host, not against a compromised webview. Each command's
  checks sit in a plain function that takes the host check
  (`sync_step_command`, `check_auto_updater_inputs`), so a test proves an
  unregistered host is refused before anything runs. A local account folder
  must be absolute, and on Windows on a drive: a UNC or `\\?\UNC\` path
  (`is_local_absolute_dir`) is refused, since Windows would offer the
  user's credentials to that share. The
  command runs under `sh -c` with `~/.local/bin` and `~/.opencode/bin` first
  on `PATH`, or under `powershell.exe -NonInteractive` on a Windows host.
  Over SSH (`remote_step_command`), the script still runs in `sh`. It
  travels base64-encoded, and the login shell only parses
  `sh -c '<decoder>'`: one single-quoted span with no backslash, which sh,
  bash, zsh, fish and csh read the same way. The decoder tries `base64 -d`,
  then `base64 -D` (old macOS), then `openssl base64 -d -A`, and leaves
  stdin to the step. The script first takes the `PATH` that
  `"$SHELL" -l -i` prints after an `ATELIER_PATH=` marker, the same shell
  agent detection uses, so a Claude Code installed through npm or nvm
  resolves. It keeps the plain `PATH` when that value is missing or has an
  entry that is empty (`a::b`, a trailing `:`) or not absolute. The ssh
  client runs with `BatchMode=yes` (`ssh_exec_batch`): the
  step runs in its own process group, where a password prompt would stop
  it until the timeout, so a host that needs one fails at once. An agent step's stdin is `/dev/null`; connector
  steps use `run_streaming`'s stdin payload to pass secrets (see below). Each stdout/stderr line, cut at its
  last carriage return, is emitted as `agent-sync-output { id, line }`; the
  result carries the command, the exit code, whether it hit the 15-minute
  timeout, and the last 40 lines. Locally the step runs in its own process
  group (a process tree on Windows), and a timeout kills the whole group with
  the installer's children, through `kill(2)` on the negative pgid (libc) or `taskkill /T
  /F`. Over SSH the timeout kills the ssh client, which does not stop the
  remote side, so the remote script runs under `timeout -s KILL` (the
  local limit plus 10 s). GNU `timeout` kills the whole remote process
  group; BusyBox `timeout` kills only the step's shell, so an installer's
  children may outlive it. A host without `timeout` (stock macOS) runs the
  script without that limit, and its installer may keep running after a
  local timeout. Atelier does not use
  `ssh -tt` for this: a tty would echo the stdin payload, which carries
  connector secrets.
- **Run state.** `store/machineSync.ts` (in memory) runs a machine's steps one
  at a time, keeps the running step's last output line, and records a
  failure's cause, command and output. Other machines stay usable; a failure
  does not stop the next step. It can cancel the queued steps, retry every
  failed step or one, and dismiss the result. A connector step's retry runs
  only the accounts its outcome listed in `failedAccounts`. A connector step
  planned for a Claude Code version that a pin step of the same sync installs
  carries `claudePin`; it fails without running unless that pin step is done,
  since an older Claude Code may not be able to restore an entry the step
  replaces (see "MCP connectors"). `MachineDetail` re-detects the
  agents and re-reads the connectors when a run finishes.

MCP connectors (`src/commands/connectors.rs`,
`src/commands/connector_masking.rs`, `src/commands/connector_secrets.rs`,
`lib/connectors.ts`, `lib/connectorMasking.ts`, `lib/connectorIpc.ts`,
`lib/connectorRows.ts`):

- **Scope.** Atelier manages MCP servers at Claude Code **user scope** only
  (`--scope user`). Project `.mcp.json` files and plugin marketplaces are out
  of scope. Connectors apply per machine: a sync adds a connector to every
  Claude account on the machine, the default `~/.claude` and each managed
  account folder (each is its own `CLAUDE_CONFIG_DIR`).
- **Catalog.** A `ConnectorDefinition` holds the name, the transport
  (`stdio`, `http` or `sse`), the command and arguments or the URL, the names
  of its environment variables (stdio) or headers (http, sse), and the auth
  kind: `none`, `secret` or `oauth` (http and sse only). Profiles name
  catalog entries; `saveConnector` upserts one by name. A profile that names
  an entry the catalog lacks cannot be saved.
- **Secrets.** Secret values live in the OS keychain (`keyring` crate:
  Keychain on macOS, Credential Manager on Windows, Secret Service on Linux),
  service `Atelier MCP connectors`, account `<connector>/<name>`. Each value
  is **bound to its target**: `set_connector_secret(connector, key, value)`
  takes the whole definition and also stores, under `<connector>/<name>#target`,
  a SHA-256 fingerprint of where the secret may go (stdio: the command and
  the arguments, in order; http and sse: the URL only, so switching between
  them keeps the secrets). The sync step computes the fingerprint of the
  definition it is asked to install and refuses a secret whose stored one
  differs, or that has none (saved before binding), with an error that names
  the connector and asks to enter the secret again. So a compromised webview
  cannot send a stored secret to another server. `connector_secrets_status`
  takes the definition and returns `missing`, `stored` or `unbound` (stored
  for another target or before binding) per secret: no value ever goes back
  to the webview. `ConnectorDialog` asks for every secret again once the
  command, the arguments or the URL change, and shows an `unbound` one as
  "Enter again for this server"; the save then binds the values to the new
  target. `delete_connector_secret` removes the value and its fingerprint. Values are read in Rust at sync time and reach
  `claude` on stdin. They never appear on a command line, in Atelier's
  settings, in an emitted output line or in a returned error (`redact`
  masks them with `••••`, both as typed and JSON-escaped). A remote sync
  reads the local keychain and sends the value over the SSH channel's stdin.
  **The keychain protects Atelier's copy only.** `claude mcp add-json
  --scope user` writes each value in plain text into the `.claude.json` of
  every target account, on this machine and on each SSH host, as Claude Code
  stores every user-scope server. Anyone who can read that file can read
  the secret.
- **Reading.** `read_machine_connectors(host?, configDirs)` reads each
  account's `.claude.json` top-level `mcpServers` (the user scope) and its
  `.credentials.json` `mcpOAuth` entries, in one SSH round trip for a remote
  host. A missing `.claude.json` means no connectors; one that exists but
  can't be read is an error for that account. It does **not** use `claude
  mcp list`: that prints text for people, and it starts every server for a
  health check, which is slow and runs third-party code. The parse keeps
  the shape only (transport, command, args, URL, and the env and header
  **names**) and drops every env and header value. Credentials in the
  command, the args and the URL are masked with `••••` before they leave
  Rust: the value of a credential-named `--flag=value`, `--flag value` or
  `NAME=value` (token, secret, password, credential, bearer,
  authorization, cookie, auth, pwd, pass, or a name ending in `key`),
  including a `--flag value` written as one argument (`"--token tok"`);
  the value of a credential-named header given as `Name: value` after
  `--header`, `-H` or short flags ending in `H` (`-sH`), attached as
  `--header=Name: value`, `-sH=Name: value` or curl's `-HName: value` or
  `-sHName: value`, or
  written in the same argument as the flag (`"--header Name: value"`),
  with spaces allowed before the colon; and
  the userinfo and every query and fragment value of a URL
  (`?token=…`, `#access_token=…`), in an argument or in `url`, read the
  widest way URL parsers read it. An argument is read as a URL from its
  start to its end, and from each letter inside it that no letter comes
  before through digits, `+`, `-` and `.`, as those start no scheme
  (`1https://u:p@h` too)
  (`sh -c 'psql postgresql://u:p@h'`, `--dsn=x,https://u:p@h`,
  `-dpostgresql://u:p@h`, `sh -c 'psql -dpostgresql://u:p@h'`,
  `${DB:-postgresql://u:p@h}`, `sh -c 'x mailto:a?token=t'`,
  `sh -c 'sqlplus jdbc:oracle:thin:scott/p@h'`). Such a URL runs up to
  the next space and also, as one URL may sit in another's query, up to
  the next URL: for a URL with an authority or an Oracle thin userinfo,
  the next such URL. The first URL of each piece between spaces is also
  read to the end of that piece, so `?next=https://x/&token=t` masks
  `t`. A quote that ends a masked value before a space or the end stays
  shown, as it closes the quote the URL was written in
  (`curl 'https://h/?a=••••'`);
  text such as `localhost:8080`, `node:fs` or `C:\tools` holds nothing to
  mask. A scheme may nest (`jdbc:mysql://u:p@h`), Oracle's
  `jdbc:oracle:thin:user/password@h` has a userinfo up to its last `@`
  (`scott/ti?pw@h`) and a query from its first `?` or `#` (both are
  masked when they overlap), a query or fragment
  counts without an authority too (`mailto:a?x=1`),
  leading control characters and spaces are skipped (`\rhttps://u:p@h`),
  a tab or line break anywhere is dropped (`ht<TAB>tps://u:p@h`), the
  special schemes `http`, `https`, `ws`, `wss`, `ftp` and `file` need no
  slashes and take `\` for them (`https:u:p@h`, `https:\\u:p@h`), and the
  userinfo runs to the last `@` before the first `/`, `?` or `#`, a `\`
  included (`https://u:p\ss@h`). Strings with no scheme, such as
  `u:p@h:5432` or `host=h;password=p`, are not read as URLs and stay as
  written, and neither is a query piece without `=` (`?apikeypw1`,
  `?token%3Dpw1`). An empty userinfo (`https://@h`) shows as
  `https://••••@h` but
  holds no credential. Only the flag name before a space decides whether
  the next argument is a credential's value, so `"--name mykey" srv`
  keeps `srv`.
  The command is split into arguments as a shell would (`split_command`),
  without running one: a space, tab or newline outside quotes separates
  arguments, as for bash, so `--token a<NBSP>b` passes `a<NBSP>b` whole
  (inside an argument, every trim and the split of a `--flag value`
  written as one argument use all Unicode spaces); `'...'` is literal;
  `"..."` and `$"..."` take the escapes `\"`, `\\`, `\$` and `` \` ``;
  `$'...'` takes bash's escapes `\\`, `\'`, `\"`, `\?`, `\a`, `\b`, `\e`,
  `\E`, `\f`, `\n`, `\r`, `\t`, `\v`, `\cX` (control-X, with `\c\\` as one
  escape), `\xHH`, `\uHHHH`, `\UHHHHHHHH` and octal `\NNN` (a code point
  past U+10FFFF or a surrogate reads as U+FFFD), and keeps any other
  escape as written, `\c` before the closing quote included, since bash
  pairs each backslash with the next character before it decodes; a
  backslash outside quotes escapes the next character; a backslash before
  a line break, outside quotes or in `"..."`, joins the two lines; and parts
  written side by side make one argument (`TOKEN="a b"` is one argument,
  `--token\ tok` too). An unterminated quote runs to the end of the
  command, so what follows it stays inside it. Each argument is then
  masked with the `args` rules, so `TOKEN=x node` hides `x`,
  `node $'--token' tok` hides `tok`, and `node --token\ tok` hides `tok`.
  After a credential-named flag, the next argument is its value even when
  it starts with a `-` that a quote or backslash protects
  (`--token "-abc"`, `--token \-abc`); an unprotected `-abc` is a flag and
  is kept. On top of those, a header in a command fails closed, whatever
  its name: the argument after `--header`, `-H` or short flags ending in
  `H` (`-sH`, `-vsH`), and the header attached to `--header=`, `-H=`, `-H`
  or short flags ending in `H` or written after one of those flags and a
  space in the same argument (anything attached to `-H` or `-sH` counts,
  such as `-Htok`, `-Hlocalhost:8080` or `-sHX-Session:abc`; only curl
  short options that take no value may come before the `H`, since one
  that takes a value takes the rest, so `-XHEAD` and `-DHOME` are no
  header), is masked after its first colon and the spaces
  after it, or whole when no header name (letters, digits and `-`) comes
  before its first colon (`-HAPI_KEY=abc:def`, `-H:tok`). An unquoted
  space may have split the header's value (`--header
  Authorization: Bearer tok`), so every argument after it is masked whole
  up to the next flag: an argument that starts with a `-` no quote or
  backslash protects. A quoted `-` never ends it, so `--header
  Authorization: Bearer "-tok"` masks `-tok`. A header flag starts the
  run even when it is masked whole as a credential's value, since a
  credential-named flag may take no value (`--no-token "-H"
  "Authorization: tok"`), so `--token "-H" srv` masks `srv` too. Failing
  closed, a `-H` that is no credential, such as `-H 127.0.0.1`, is masked
  too, and blocks a Legacy restore. The output keeps the command as
  written, quotes, escapes, line joins and whitespace included, and
  replaces each masked value by `••••` once per quoted or
  unquoted run it was written in: `TOKEN="a"b` shows as
  `TOKEN="••••"••••`. Each non-empty masked value, as the server receives
  it (unquoted, unescaped), counts as a credential for the Legacy restore
  refusal below and is masked in the restore output. Where the command
  spells it otherwise (`a"b` for `"a"b`, `t\x6fk` for `$'t\x6fk'`), the
  restore also masks it as spelled, and since output is masked line by
  line, it masks each line of a value that spans lines
  (`'X: a\<NL>b'`) on its own; all of these follow the length rule of
  the restore below. No expansion
  runs: `$VAR`, `$(...)` and backticks are kept as written, so a credential
  that only an expansion produces is not seen. The header rule that
  ignores the name applies to the command only. In `args`, a header with
  a header name keeps the credential-named rule above. One with no header
  name before its first colon is masked whole when it surely is a header:
  given to `--header`, attached with `=` (`-H=tok`, `--header=tok`,
  `-sH=X_Bad: tok`), or holding a colon (`-H " Authorization: tok"`).
  Other tools use `-H` for a host or to follow links, so
  `server -H localhost`, `ls -lH /tmp` and `-Hello` stay readable, the
  URL rule still reads the argument (`server -H https://u:p@h`), a
  credential-named `NAME=value` given to a header flag is masked
  (`-H token=tk`), and an attached text that holds no secret goes to the
  other rules (`-Htoken tk`). Inside one argument, only the URL rule
  reads: the flags and headers of a script string
  (`sh -c "curl -H 'Authorization: tok'"`) are not seen, like the
  expansions of a command.
  `mask_args_into` / `mask_url_into` / `mask_command_into` in
  `src/commands/connector_masking.rs` and `maskArgs` / `maskUrl` /
  `maskCommand` in `lib/connectorMasking.ts` implement the same rules, and
  both check them against
  `packages/shared/src/fixtures/connectorMasking.json`, the values each
  finds included where a sample lists them. Both also check
  `packages/shared/src/fixtures/connectorLeaks.json`, every spelling that
  ever leaked, with its credential: it must not show, Rust must find it so
  a Legacy restore is refused, and the restore output must hide it in each
  line that holds it. Add every new leak spelling there. A
  local `.claude.json` that exists but cannot be read is an error for that
  account, not an account without connectors.
  `hasCredential` says whether a non-empty credential was masked in the
  command, the args or the URL, as the Legacy restore refusal counts it:
  the empty userinfo of `https://@h` shows a mask but holds none.
  `signedIn` is `true` or `false` from a non-empty `accessToken` in
  `mcpOAuth`, and `null` (unknown) when the credentials file is missing, as
  on macOS where Claude Code uses the Keychain. Atelier never writes
  `.claude.json` itself.
- **Drift.** `computeDrift` adds, per profile connector: `missing` (in some
  accounts), `differs` (transport, command, arguments, URL or secret names;
  a secret's value is not compared), and `connector-sign-in` for an OAuth
  connector no account has signed into. `connectorDiffers` masks the
  definition's command, arguments and URL with the same rules before it
  compares them with the masked installed ones, so a credential changed
  inside them is not seen as drift. Installed servers not in the
  profile are `connector-extra` with "Add to profile" (a server not in the
  catalog joins it as it is, without values). A server with
  `hasCredential` is refused with a message (`connectorImportError`): the
  mask would be stored as a real value, so the user adds it to the catalog
  by hand. A connector that needs Claude Code on
  a machine without it is blocked. The order of steps is agents, then
  connectors, then the auto-updater, so a sync can install Claude Code first.
- **Install.** `run_connector_sync_step(runId, host?, step)` takes the
  catalog entry, the accounts and the detected Claude Code version, validates
  every field (name, command, arguments, URL, env and header names, absolute
  account folders, on this machine too), and runs `claude mcp add-json <name> - --scope
  user` per account with the JSON on stdin; the JSON always carries `type`.
  A `differs` account first runs `claude mcp remove <name> --scope user`.
  Before that, Atelier reads the account's current entry from its
  `.claude.json` (and fails the step if it cannot). On an SSH host this read
  runs with `BatchMode=yes` and `ServerAlive*` options (`SERVER_ALIVE_OPTS`)
  and is given up after 30 seconds (`bounded_read`), so a stalled host or
  mount cannot hang the step. If the add then fails, it adds the old entry
  back with the same plan as the add: `claude mcp add-json` with the old
  JSON on stdin, or, on a Claude Code too old for it, `claude mcp add`
  (Legacy). Legacy takes the old entry as arguments, so a replace whose
  current entry has env or header values, has a credential in its command,
  arguments or URL (anything `mask_command_into` / `mask_args_into` /
  `mask_url_into` would mask), or is of a kind Atelier does not manage,
  is refused before anything runs, with "Update Claude Code". The reasons
  are checked in that order. On an SSH host, when the add timed out, the
  restore first says it is waiting, then waits 15 seconds
  (`REMOTE_OVERRUN`: the remote `timeout` grace of 10 s plus the ssh
  `ConnectTimeout` of 5 s,
  `SSH_CONNECT_TIMEOUT_SECS`), so that the remote add has likely stopped
  before the restore writes the same `.claude.json`. The wait is best
  effort: `ConnectTimeout` bounds the TCP connect and the banner, not
  authentication or the remote shell's startup, so after a slow login the
  remote add can still run when the restore starts. A host without GNU
  `timeout` gets no such guarantee (see "Runner"). The output reports the failed add and whether
  the restore worked: "failed" when it ran and exited with an error,
  "didn't finish" when it timed out, "couldn't start" when it never
  started. The redaction (`Redaction`) holds the keychain values and the
  old entry's env and header values, longest first so a value that holds
  another is masked whole; a backed-up value shorter than 4 characters
  (the `1` of `DEBUG=1`) is not masked. When the account replaces an
  entry, its remove, add and restore runs also mask the credentials found
  in the old entry's command, arguments and URL (the URL userinfo
  included) in their shown commands and their output, in one pass, and
  the part of each that output may print alone: the token after the
  last space (`Bearer tok`), or else the password after the first `:` or
  `/` (`u:pw`, `scott/pw`). A part that starts with `//` is a URL, and a
  number shorter than 4 digits (the `30` of `10:30`) or a part with no
  letter or digit is too common, so none of them is masked. One
  of 4 characters or more is masked wherever it appears; a shorter one
  only where it stands alone (not next to a letter, digit, `_` or `-`),
  so a `TOKEN=x` does not turn "already exists" into "already e••••ists".
  Keychain values are masked wherever they appear, whatever their length.
  As output is masked line by line, each line of a value that spans lines
  is masked on its own too. A short line follows the rule of a short
  value from the same source, but is masked only where it stands alone,
  so a short line of a backed-up env value (the `1` of `a<NL>1`) is not
  masked and "exit code 1" stays readable. A short line with no letter or
  digit (the `}` of a JSON secret) is not masked.
  The rest of the arguments, the URL and `--scope user` stay readable.
  `add-json` from stdin needs Claude Code 2.1.327 or newer (an unknown
  version is assumed new enough). An older version falls back to `claude mcp
  add --scope user --transport http <name> <url>` or `claude mcp add --scope
  user <name> -- <cmd> <args>`, unless the connector has secrets: those would
  land on the command line, so the step is refused with "Update Claude
  Code". Each run unsets `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT` and
  `CLAUDE_CODE_SSE_PORT`, so it works when Atelier itself was started from a
  Claude Code session, and sets `CLAUDE_CONFIG_DIR` per account. The timeout
  is 2 minutes. A failure in one account does not stop the step: every
  account runs, and the outcome lists the failed ones in `failedAccounts`
  (each with `replace` set to whether an entry is still there), so a retry
  runs only those. After a failure Atelier reads the account's entry from
  `.claude.json` again (bounded like the first read), since a command that
  timed out may still have written it, and `replace` is whether an entry is
  there. When that read fails, it guesses: a restore that worked, or any add (plain or restore)
  whose output says the entry "already exists", counts as present; a
  replace whose entry was already gone when the step read it, and whose
  remove then fails, counts as absent, so the retry adds instead of
  removing again. A restore that failed while an entry is there says so:
  that entry may not be the one that was there before, so the user reviews
  it before syncing again. The exit code is the first failure's, and
  `error` holds why a command could not start, if one could not, redacted
  like the output.
- **Host check.** `read_machine_connectors`, `run_connector_sync_step` and
  `remove_connector` refuse a `host` that is not an alias of the SSH host
  registry (`ensure_registered_host`) before they read or run anything, as
  `detect_machine_agents` does. Their checks sit in `check_machine_accounts`,
  `check_sync_step_inputs` and `check_removal_inputs`, which take the host
  check, so tests prove each refuses an unregistered host. It guards against
  a wrong or stale host: the webview writes the registry itself.
- **Sign-in.** Atelier registers an OAuth connector but cannot sign in. The
  drift shows "Needs sign-in" and the review lists it as an item it cannot
  tick; the user runs `/mcp` in Claude Code on that machine.
- **Removal.** Sync never removes a connector. Removing one from a profile
  leaves it installed; the machine's Connectors tab then shows it as not in
  the profile, with **Remove** (for catalog entries), which confirms and runs
  `remove_connector(host?, name, configDirs)`, that is `claude mcp remove
  <name> --scope user` in each account that has it.

Account-detection commands (`src/commands/claude_account.rs`):

- `read_local_claude_account` / `read_remote_claude_account(host, configDir?)` — report the
  logged-in Claude account for a machine by reading `oauthAccount`
  (email / organization / display name) from `~/.claude.json` (or
  `<configDir>/.claude.json` for a Claude account, see below) and parsing it with
  `serde_json`. Local reads the file directly; remote streams it over the
  encrypted SSH channel (`cat`) and runs the **same** parser — robust to
  pretty-printed JSON, which a hand-rolled grep was not. Each resolves to `ok` /
  `not_logged_in` / `not_installed`, or the remote command errors on connection
  failure.

Claude accounts. A machine can hold several Claude logins side by side: each
account is a Claude Code config folder (`lib/claudeProfiles.ts`'s
`ClaudeProfile`, kept per host in `store/claudeAccounts.ts`, edited in the
Machines screen's Accounts tab, `ManagedAccountsSection`). An agent pane picks one through
`LaunchOptions.accountId` (launch popover / new-workspace dialog per session;
a workspace default already stored in `launchDefaults` still applies but has no
editor any more; `""` means the
host default) and `WorkspacePaneLayer` adds `CLAUDE_CONFIG_DIR=<folder>` to
that pane's env, for Claude panes only. Nothing on disk is swapped, so panes on
different accounts run at once and a resumed session keeps reading its own
account's transcripts. Every Rust reader of Claude's files takes the folder as
an optional `configDir` (`commands/claude_config_dir.rs` resolves it; absent =
`~/.claude` / `~/.claude.json`): status hooks go into `<configDir>/settings.json`,
session titles and stats read `<configDir>/projects`, rate limits read
`<configDir>/.credentials.json`, and `read_*_usage(configDirs)` scans every
account's `projects` on top of the default one. Folders must be absolute: the
value reaches a remote shell single-quoted, so `~` would never expand.

  parsed from `~/.claude/projects/**/*.jsonl` with `serde_json` into day×model
  token/session buckets (`commands/usage.rs`). Claude Code writes one assistant
  message as several lines sharing a `message.id`, each repeating `usage`
  (only `output_tokens` grows), so `DayBuckets` keeps each id once per file,
  using the last line seen; lines without an id count individually. A subagent
  transcript (`<session>/subagents/agent-*.jsonl`) also repeats messages of
  its parent session or of sibling subagents (same id, request and timestamp),
  so each file's cached `FileDay`s keep their message ids with
  `[input, output, cacheRead, cacheCreation]` tokens, and `merge` credits each
  id to one owner file per host: the parent session over a subagent, then the
  copy with the most output tokens, then the first path. The ledger totals and
  the per-session rows (`files`) both count that owner only, so the rows still
  sum to the totals. `files` has one row per session, not per transcript: a
  subagent's owned messages fold into the row of the session whose folder
  holds its `subagents/` (`session_id_from_path`), so they're attributed to
  that session's workspace, account and machine like the parent's. A subagent
  whose parent transcript is gone still lands in that session's row (the
  folder name is the session id). Each row also carries `subagents` (each
  subagent's own owned day×model buckets), which the frontend windows like
  `days` (`filterFileUsage`) and shows as "incl. N subagents · X" under the
  row's tokens (`SessionLedgerRow`). A persisted per-file `(size,mtime)` cache (`UsageCache`
  managed state → `app_data_dir/usage-cache-v3.json`; the name is bumped when
  counting changes, since a cached file is only re-parsed when its size or
  mtime changes; the in-memory cache is seeded from disk once, and that seed
  deletes the older names) means each refresh
  only transfers/parses changed files, and the cross-file dedupe runs in memory
  over the cached ids: remote lists metadata via `find -printf`, then `cat`s
  only stale files (marker-delimited) in one SSH round trip, and goes through
  the same `merge`.

- `read_local_session_stats(sessionId, knownVersion?)` /
  `read_remote_session_stats(host, sessionId, knownVersion?)` — one Claude
  session's transcript (`~/.claude/projects/*/<sessionId>.jsonl`) summarised
  for the per-pane stat chip (`commands/session_stats.rs`): first timestamp
  (session age), last real user prompt (tool results, meta lines and
  slash-command echoes excluded), the last `system`/`turn_duration` line, and
  the latest non-sidechain assistant usage (context tokens = input + cache read
  + cache creation) and model — all from the parent transcript only, since
  context is the parent conversation's. `days` (tokens/cost) also counts the
  session's subagents (`<sessionId>/subagents/*.jsonl`): each parent line is
  parsed once and feeds the Usage ledger's own `DayBuckets`, and the parent
  and subagent files go through the ledger's owner rule (`session_days`), so
  a pane's tokens/cost match its ledger row: the parent owns any message it
  shares with a subagent, even when its own copy is truncated. Two cases
  would break that parity, neither seen in real transcripts: two parent
  transcripts sharing ids (a forked or copied session), since only one of
  them owns each shared id; and one session id in two project folders, which
  the ledger folds into one row while the chip reads only the first folder
  it finds. A session can have hundreds of subagent files, so they're
  never all re-read: they're cached per file in the ledger's own `UsageCache`
  (seeded from disk first, so whatever the ledger already parsed is reused;
  written back in memory only and marked unsaved, so the ledger's next save
  writes them even when its own rows didn't change), and a read lists the
  folder's sizes/mtimes and parses only new or changed files
  (`with_fresh_files`). The parent's parse so far is kept per (host, session)
  in `SessionStatsCache` (`ParentRead`: stats, `DayBuckets`, the offset after
  the last complete line and the 4 KB before it), so a read only parses and
  transfers the lines added since. A last line without a newline is shown when
  it is complete JSON, but read again next time. The transcript is read again
  from the start when it is now shorter than the offset, has another inode
  (not checked on Windows), or no longer has the same 4 KB before the offset.
  A read takes the entry out of the cache while it runs, so a concurrent one
  starts from scratch instead of counting lines twice. The entry is dropped when
  the transcript goes missing or the pane closes (`forget_session_stats`, called
  from the store's `forget`). Remote: one SSH command prints the subagents' `find -maxdepth 1
  -type f` listing (rows outside the session's `subagents/` folder are
  dropped), then an unchanged marker, or the parent's `stat`
  version and either the bytes from 4 KB before the cached offset or its whole
  content. A second round trip `cat`s only stale subagent files, when there are
  any; a parent rewritten in place without getting shorter than the offset also
  costs one, since only the received bytes reveal it.
  Returns `missing` / `unchanged` / `fresh { version, stats }`: the version
  stamps the parent's size+mtime+inode plus a hash of the subagent files' stamps,
  and passing it back returns `unchanged` when neither changed. A remote
  `stat` without `-c` (non-GNU) yields no version (`null`), so every read of
  that parent is a full one. A missing parent is `missing` even when
  subagents exist. Local reads are UTF-8-lossy (a mid-append tear is fine); a
  vanished file is `missing`, other I/O errors are errors.
  Frontend:
  `store/sessionStats.ts` caches results by `claudeSessionId` (keeping the last
  value on error, pruned when the pane closes), shared by the pane header's
  `SessionStatsChip` and the status bar's `StatusBarSessionStats` (focused
  pane). A refresh requested while one is in flight runs exactly one follow-up
  read rather than being dropped; closing the pane invalidates any read still in
  flight so it can't write the entry back. `lib/useSessionStatsRefresh.ts` (one per
  pane) re-reads on every status change — delayed ~1.5s off `working`, since
  the `turn_duration` line lands after the Stop hook that flips the pane to
  done — and every 20s only while working; no polling at rest. Derivations
  (context %, durations, formatting) live in `lib/sessionStats.ts`; the
  context window is 200K unless the model id has `[1m]` or the context already
  exceeds 200K (transcripts don't record which variant ran), and is labelled
  "est." unless the model id declares it. The header chip hides below a 28rem
  header via a container query (`@container` / `@md:inline-flex`). Claude
  panes only (`statsSessionId`).

- `read_local_rate_limits` / `read_remote_rate_limits(host)` — real Claude
  rate-limit windows (`commands/rate_limits.rs`), read from the undocumented
  `/api/oauth/usage` endpoint the Claude Code CLI itself calls. The OAuth
  access token is read from `~/.claude/.credentials.json` (local: directly;
  remote: streamed over SSH via the same `cat`+marker helpers as
  `commands/usage.rs`), but the actual HTTP request is always made from the
  local machine — auth is by bearer token, not source IP, so a remote-sourced
  token works identically to a local one and no outbound call is needed from
  the remote host. Degrades to a typed `Unavailable { reason }` (never a hard
  error) on a missing/API-key-only token, a network failure, or a non-2xx/
  malformed response, since the endpoint is unversioned and can change without
  notice. Feeds `useUsageWarning` (prefers this over the peak-day heuristic
  when available) and the quota tile in the top-level Usage view (`UsageView`,
  `mainView.kind === "usage"`).

Grab-screenshot delivery (`src/commands/fs.rs`):

- `write_atelier_binary_file(folder, rel_path, base64_data)` /
  `remote_write_atelier_binary_file(host, …)` — write a preview-grab screenshot
  into `<folder>/.atelier/screenshots/` so the Attach markdown can point the
  agent at a real file. Both return the workspace-relative path actually
  written: an existing name gains a `-2`/`-3` suffix rather than being
  overwritten. The local one reuses `ensure_gitignore_entry` (`.atelier/`); the
  remote one exists because the agent runs on the far side (`remoteBashScript`
  cwds into the *remote* folder), where a locally written path is unopenable,
  and `remote_write_text_file`'s `cat >` would corrupt PNG bytes. Its command
  (`remote_write_binary_command`) preflights `command -v base64 … || exit 127`
  **before any redirection** — redirection creates the target file before the
  command on its left runs, so without it a host lacking `base64` would leave a
  zero-byte PNG — and decodes into `<path>.tmp`, renaming only on success. Exit
  127 is classified as a `missing_remote_tool` AppError naming the host; nothing
  is written and no markdown referencing a file is sent. It also ensures the
  `.atelier/` `.gitignore` entry in the same round trip — `ensure_gitignore_entry`
  is local-fs only, and a screenshot of whatever was on screen must not become an
  untracked file an agent can `git add -A`. Written files are never swept
  automatically — an agent may read one long after the attach.

### Shared (`packages/shared/src/`)

| File | Role |
| --- | --- |
| `types/skill.ts` | `SkillFileSchema`, `SkillSchema`, `SkillTreeSchema`, `CreateSkillSchema` (Zod) — the skill file-tree shapes of `.claude/skills/<name>/` trees. Nothing imports them since the Skills tab was removed. |
| `types/grabPayload.ts` | `GRAB_BUDGET` size caps, secret-name/value redaction patterns, and payload-sanitization helpers for the preview pane's element-grab feature. |

## PTY lifecycle

The Rust side keeps a `Mutex<HashMap<String, PtySession>>` so multiple PTYs run in parallel, each addressed by a session id minted on the frontend.

1. **Open workspace.** The store generates a fresh `sessionId` (uuid) and inserts a runtime entry.
2. **Terminal mounts**, keyed on `ptyId` (`<sessionId>:<epoch>`, computed by `lib/workspaceTypes.ts`'s `ptyIdFor`). Creates xterm and attaches `FitAddon`. The `WebglAddon` is acquired through a bounded **renderer pool** (`lib/rendererPool.ts`, cap 16) only while the pane is visible — fullscreen siblings (`display:none`, still mounted) release their WebGL context and fall back to xterm's DOM renderer, so live GL contexts never exceed WebView2's ~16 limit regardless of pane count. The `visible` prop is computed in `App` and threaded through `SessionPane`. `App.tsx` only mounts the pane trees of the three most recent workspaces — see "Switching workspaces" below. On Windows every PTY is a ConPTY, so `Terminal` sets xterm's `windowsPty` option (`lib/windowsPty.ts`, detected from the webview's user-agent client hints): without it, growing the pane pulls scrollback rows into the viewport while ConPTY keeps repainting by absolute row against its own blank rows, garbling the history above the viewport until a remount replays the raw stream.
3. **Exit listener armed.** Calls `listen("pty-exit", ...)`, filtering by `payload.id === ptyId`. Output is not a global event — see step 4.
4. **Attach-or-start.** `usePtySession` calls `pty_attach(id, onData)` first, before anything else, with a fresh `Channel<ArrayBuffer>` addressed by the stable `ptyId`. If a live Rust session already exists for that id (the pane was unmounted only because its workspace was backgrounded — see below), Rust swaps the session's channel in place and reports the **scrollback mark**: the absolute end offset of the last chunk the reader thread had persisted at the instant of the swap (or the file's size when the session has emitted nothing yet), which is exactly how far the replay has to go. Only when `pty_attach` reports `null` (no live session, so no mark) does the hook fall through to `pty_start` with `{ id, command, args, cwd, rows, cols }` plus a channel of its own. The pane's persisted scrollback is then replayed into the fresh xterm (`scrollback_read` → `term.write(bytes, cb)`) bounded by that mark — `scrollback_read`'s optional `upTo` argument returns only the bytes at or below it — or in full when there is no live session, and the hook **waits for that write's parse callback** — not merely for the call — before subscribing `term.onData` and before treating the channel as live. Chunks the fresh channel delivers while that parse is in flight are held in arrival order and flushed through the same `onData` path afterwards, so the visible stream is `prefix ++ tail` with no hole and no duplicate. See step 6 for why the parse, not just the call, is the boundary. Because `ptyId` (not a per-mount uuid) is the Rust map key, React StrictMode's mount → cleanup → mount cycle addresses the *same* key from both mounts; the microtask yield at the top of `usePtySession`'s effect lets the phantom (first) mount's cleanup finish — and, since nothing has attached/started yet at that point, its conditional `pty_kill` is a no-op — before the live (second) mount ever calls attach/start.
5. **Rust side** (on a genuine `pty_start`) opens a PTY pair, spawns the child on the slave side, inserts `{ input, master, output }` into the map (`output`, in `commands/pty_output.rs`, holds under one lock both the swappable `Channel` and the scrollback offset of the last published chunk, so `pty_attach`'s swap and the mark it reports are one atomic step), and spawns a reader thread that persists each `&buf[..n]` read to the session's scrollback file first and then, under the sink's one lock, publishes that chunk's absolute end offset and sends or groups the raw bytes for whichever channel is currently attached (`InvokeResponseBody::Raw`) — no `from_utf8_lossy`, so multi-byte chars split across a read boundary stay intact for xterm's streaming decoder. A failed append publishes nothing, so the chunk is neither replayed nor claimed as replayed.
6. **Bidirectional flow.** xterm `onData` → `invoke("pty_write")` → the session's input queue → its writer thread. PTY output → reader thread → attached channel (raw bytes) → xterm `write(Uint8Array)`.
   - **Output is grouped.** A chunk goes out at once when nothing was sent in the last 8 ms, so the echo of a key does not wait. Otherwise it joins a group, which leaves 8 ms after the last message or as soon as it holds 64 KB. The published mark covers a group that is still pending, so a pane change drops the group and leaves it to the replay.
   - **Reading pauses when the pane falls behind.** The pane reports the totals it received and parsed on its channel (`pty_ack`, `lib/outputAck.ts`), at most once per 64 KB. The reader stops at 512 KB not parsed and goes on at 128 KB; the PTY fills up and the program itself waits. Every chunk is persisted before the pause, and replayed scrollback is not counted. Without a pane there is no pause: a detach, an attach, a kill and a page load each release the reader. A paused session sends an empty message every second, which the pane answers with its totals, so a lost report repairs itself. A window that answers nothing for 5 seconds gets another 512 KB each time, so it slows a program but never stops it.
   - **A hidden window holds up the program only after 32 MB.** xterm parses from timers, and a hidden window runs those once a second or less: about 130 KB/s instead of 8 MB/s. Messages still arrive at full speed. So a hidden pane reports output as parsed on arrival, until 32 MB wait for the parser. Past that, the program is slowed down to the parser's speed until the window is shown: xterm discards output once 50 MB wait.
   - **Input has one queue and one writer thread per session (`commands/pty_input.rs`).** `pty_write` only queues, so a program that does not read never blocks the main thread. It rejects when the session is gone, when an earlier write failed, or when 16 MB already wait; a write that fails later is not reported to its own caller.
   - **The scrollback replay parses before input is wired.** The replay is not inert history: a persisted stream carries every terminal *query* the program that ran there asked (`ESC[6n` DSR, `ESC[c` DA1, `ESC[?Ns$p` DECRQM, `ESC]10;?`/`ESC]11;?` colour probes), a fresh xterm answers them all, and those answers leave through `onData` — which the hook forwards to the live PTY. Wired before the parse has finished, the running process receives replies to questions it asked before the remount and a shell echoes them as literal junk at the prompt. So `usePtySession` awaits `term.write(bytes, cb)`'s callback and only then subscribes `onData`; nothing is listening while the replay parses, so the replies go nowhere. This is deliberately an *ordering* fix, not a "replaying" drop-flag: a gate over `onData` would also swallow the reply to a **live** startup query (Claude Code blocks on its initial DSR), which is what the `pendingInput` queue exists to preserve. The channel itself is attached *before* the replay (step 4), so holding its chunks is what keeps that ordering: they are flushed only once the parse callback has fired, through the normal `onData` path, so `onFirstOutput`/`sawOutput`/classify/dev-server side effects fire once per chunk, at delivery.
   - **Input quirks (`lib/terminalInput.ts`).** Two behaviors a raw xterm doesn't give Claude Code for free, both handled in `Terminal`'s key handler and injected via `term.input(...)`: Shift+Enter sends `ESC+CR` (`\x1b\r`, the soft newline Claude's `/terminal-setup` binds for non-kitty terminals) instead of a bare CR that would submit. Ctrl+V forwards the `\x16` control byte so Claude reads the OS clipboard image itself — but only for an image-only clipboard: WebView2 never exposes clipboard images to the DOM `paste` event, so `lib/terminalClipboard.ts`'s `pasteClipboard` reads the clipboard through the `clipboard-manager` plugin (`readText`, then `readImage`; each rejects when that kind is absent). Text always wins and is pasted via `term.paste()` (bracketed-paste aware); the handler `preventDefault`s so the browser's own paste event doesn't paste it a second time. Before pasting, `pasteClipboard` strips the bracketed-paste markers (`ESC[200~` / `ESC[201~`, repeatedly) so clipboard content can't close the bracket early and run the remainder as typed input. **Trust decision:** `capabilities/default.json` grants `clipboard-manager:allow-read-text`, so the main window's webview (and only it — the capability is scoped to `windows: ["main"]`) can read clipboard text at any time; the app only calls `readText` on an explicit user paste (Ctrl+V / Ctrl+Shift+V / the context menu's Paste), never in the background.
   - **Text Atelier composes (`pasteIntoSession` in `lib/sendToSession.ts`).** It refuses while the agent is waiting for an answer, strips every control character, then writes the text as one line. Always one line: a remote agent pane drops back to a login shell when its agent exits, xterm can still report the paste mode that the agent had set, and a shell without that mode runs each line. The line always carries bracketed paste marks, because some agents take single letters as answers. It does not depend on the mode xterm reports, which is lost when a long scrollback is trimmed and replayed; bash and zsh accept the marks without it, while some other shells (dash, PowerShell) garble or drop the line. `writeUnlessPrompt` first draws the output already received; for a Claude pane it then reads the screen, and it writes in the same tick. Every write also checks the session status, which covers a pane that is not mounted and the agents whose screen Atelier does not read. A prompt whose output has not arrived yet is still missed. Use it for any new feature that inserts generated text into a pane. Single file paths go through `quotePathForShell` instead, since a shell is a valid target for them.
   - **Clipboard, zoom, links, search.** Ctrl+Shift+C copies the selection (always swallowed — xterm would otherwise send `\x03`), Ctrl+Shift+V pastes text only. Ctrl+= / Ctrl+- / Ctrl+0 step the global `settings.terminalFontSize` (clamped by `lib/terminalPreferences.ts`), which reaches every pane through the existing `fontSize` prop. A right-click menu (`RowContextMenu`) offers Copy / Paste / Select all / Search / Clear; the opt-in `settings.copyOnSelect` copies on mouseup (not on every `onSelectionChange`, so a drag writes the clipboard once). Links open only on Ctrl+click (Cmd on macOS) and show a hover tooltip with the URL and that hint. Links a program embeds (OSC 8) follow the same rules through xterm's `linkHandler`; their tooltip shows the address that opens, not the visible text, with lookalike hosts in punycode and any credentials dropped (`embeddedLinkTarget`). The find bar (`molecules/TerminalSearchBar`) always searches with decorations on — the search addon only fires `onDidChangeResults` when they are — to show `n / m` / "No results", with case / whole-word / regex toggles (`lib/terminalSearch.ts`). Scrollback comes from `settings.terminalScrollback` and is live-applied to open panes. `minimumContrastRatio: 4.5` lifts the colours a program picks to 4.5:1 on their background; xterm halves that target for text sent with the dim attribute (SGR 2) and then fades it, so such text can still end up fainter.
   - **Copy mode (`lib/copyMode.ts`).** Ctrl+Shift+Space enters a keyboard copy mode: while active the key handler routes keys through the pure `reduceCopyMode` state machine (vim/arrow motion, `v` visual select, `y` yank, `Esc`/`q` exit) instead of the PTY, rendering the selection with `term.select()` and copying via the clipboard plugin on yank. Ctrl/Cmd+C copies like `y`, and no other key but F6 does anything. The cursor starts on the last visible row, reaches the whole history (`g` / `G` for its ends) and the view follows it. xterm markers hold the cursor and the anchor on their lines while new output pushes old lines out; when a redraw erases the line, they keep its row. Text composed with an input method is dropped too: xterm reads it from composition and `input` events, not from keys, so the container stops those events in the capture phase.
7. **Exit.** Reader hits EOF, sends the last group, waits until the pane has received it (at most a second), then emits `pty-exit`. Terminal prints `[process exited]`.
8. **Delete / quit.** Terminal unmounts. Cleanup calls `pty_kill` only if the session's `ptyId` no longer appears in any workspace's layout (closed, reset, or the workspace itself removed) — see "Switching workspaces" below for the case where it deliberately does *not* kill. A kill closes the session's `Output` before `pty_kill` returns: what the program still prints while it goes down is read and dropped, so it cannot reach a scrollback file that was cleared or that a reopened pane uses.

**Background-shell detection** (part of the session-status overhaul, milestone #18). Both the local and remote paths converge on the same pure ppid-chain walk, `commands::process_tree::descendant_pids`, and the same frontend algorithm, `lib/shellActivityTracker.ts`'s `createShellActivityTracker` — a pid only counts once it's beyond the session's baseline set *and* has survived `requiredConsecutiveObservations` consecutive observations — 2 locally, 3 remotely, since the faster 1s remote cadence needs more observations to mean the same span of time (avoids flagging a session's own permanent children, e.g. an agent pane's `claude` process, or an ordinary foreground tool call as "background"). Both toggle a `"shell"` `BackgroundSource` on `Session.backgroundActivity` via `useWorkspaces().setSessionBackgroundActivity`, keyed by `ptyId` and outliving a pane's own mount — only `usePtySession`'s `!stillMounted` cleanup branch stops either.

- **Local.** `PtySession` also stores the spawned child's own PID (captured via `child.process_id()` at step 4/5 above). `commands::process_tree::pty_background_children_batch(ids)` refreshes one app-managed `SharedSystem` (a single `sysinfo::System`, off the main thread through `spawn_blocking`, reused across calls instead of rebuilt per call), indexes its process snapshot by ppid once, and walks that index for every root PID in `ids` in one pass — so process-enumeration cost no longer scales with the number of tracked panes. `lib/backgroundShellDetector.ts` runs a single shared 3s interval (not one per `ptyId`) that batches every ready local `ptyId` into one call and fans the per-id results back out, through a ptyId-keyed, idempotent module registry (`startTracking`/`stopTracking`, mirroring `statusTransport`'s shape).
- **Remote.** There's no local process table to enumerate over SSH, so detection is Rust-owned and event-driven instead of frontend-polled — `commands::remote_process_tree::remote_shell_watch_start(id, host, rootPidPath)` adds the pane's root-pid marker to its host's poll (`commands::remote_watch`), which `status_watch_remote_start` also adds the pane's status file to. One thread per host runs one ssh command per tick, at the shared 1s/5s `poll_interval` backoff, whatever the number of panes. The command (`poll_script`) reads every status file from its own offset, every marker, and `ps -Ao pid=,ppid=` once. It puts a per-session tag in front of every line it copies, so nothing a program writes to a status file can pass for another session's output, and a failed poll, or one killed after 30 s, moves no offset. A new status file wakes the thread at once; that early poll leaves the process trees out, because the frontend counts their observations as time. Each of `status_watch_remote_stop`/`remote_shell_watch_stop` (`RemoteWatchMap::unregister`) only drops its own work and never waits for a poll in progress; the thread ends once no pane on the host uses it. Only a tick that finds the root-pid marker already written emits a `"remote-shell-children"` event (`{ id, pids, rootPid }`) — a not-yet-written marker (the launch script hasn't reached that line) emits nothing at all, deliberately, so it can never be captured as the frontend tracker's baseline. `rootPid` rides along so the frontend can detect it changing (a stale marker from a previous run of the same, restart-stable `ptyId`) and re-baseline instead of comparing against a foreign process tree. The remote root pid itself has no existing discovery mechanism (unlike the local child's PID, which portable-pty reports directly) — `lib/agents.ts`'s remote launch script (`buildCommand`/`buildTerminalCommand`) writes its own `$$` to a `$HOME`-relative marker file (`lib/statusFile.ts`'s `remoteRootPidFilePath`, same colon-sanitized-path convention as the status file) before handing off to the login shell via `exec` (which preserves the pid across the exec). `lib/remoteBackgroundShellDetector.ts` registers the watch and subscribes to the event (via the shared `subscribeById`), applying the same `createShellActivityTracker` to each pushed observation — but with its own settle window and a higher required-consecutive-observations count, since the remote 1s poll cadence is faster than local's 3s and needs its own calibration to mean the same thing (see that file). The settle window is anchored to the first observation actually *received*, not to when tracking started — a slow remote launch (a loaded host, ProxyJump, a cold shell profile) already delays that first observation by however long it takes, and anchoring to local PTY spawn instead would let a launch slower than the window baseline from an all-but-empty process tree the instant the marker lands. A root-pid change (see above) re-arms this window too, for the same reason.
- **Hook-sourced `workflow`, `monitor`, and `watch` (with `subagent` bookkeeping for context).** Not every `BackgroundSource` comes from OS-level process inspection — a Workflow-tool run (`workflow_start`/`workflow_done`) is sourced from Atelier's own hook-driven status file instead, since it has no OS process to watch. It follows the same shape Task-tool dispatches already used for `pendingSubagents` bookkeeping (`subagent_start`/`subagent_done`, correlated in `statusEventCorrelation.ts` for the done-deferral logic described under "Deterministic status side-channel" below) — but note `subagent` itself never toggles a `backgroundActivity` source; only `shell` (local/remote shell detection, above) and `workflow` do. `commands::status_hook_relay`'s `build_status_lines` (PreToolUse) emits `workflow_start` when `tool_name == "Workflow"`; completion has no dedicated Stop-shaped hook the way a subagent's `SubagentStop` does, so it's sourced from **PostToolUse** instead — this hook is shared with Artifact's `watch_done` and ScheduleWakeup's `scheduled_off` (see the `watch`/`scheduled` bullets below), installed with a single `matcher: Some("Workflow|Artifact|ScheduleWakeup")` so it only fires for one of these three tools' completions, not every tool call — filtered again in `build_post_tool_status_lines` to `tool_name == "Workflow"` as defense in depth. `statusEventCorrelation.ts` tracks a `pendingWorkflows` count (mirroring `pendingSubagents`, not a plain boolean flag) so two overlapping Workflow dispatches on the same pane don't have the first completion clear the badge while the second run is still going; `applyStatusEvent` toggles `onBackgroundActivity` only when the count crosses zero, and a turn boundary (`started`/`submitted`) forces the count back to zero so a denied/interrupted Workflow (or a `workflow_done` that never arrives at all — see the remote gap below) can't latch the badge on past the pane's next turn. A genuine PTY exit is a separate path — real exits reach the store directly (`globalExitListener.ts`/`WorkspacePaneLayer.tsx` call `applySessionEvent` without going through `statusEventCorrelation.ts` at all), so it's `applySessionEvent`'s own `"exited"` handling in `store/workspaces.ts` — not the correlation module's turn-boundary reset — that clears a still-latched `backgroundActivity` when a session exits mid-Workflow. `onBackgroundActivity` is delivered separately from the `SessionEvent` `emit` channel — a background-activity toggle needs no debounce/deferral, unlike a `done` transition. **Known gap:** `captures_tool_data` hooks (both `subagent_start` and `workflow_done`) route through a relay subprocess that re-invokes Atelier's own binary path, which doesn't exist on a remote host — `skip_tool_relay` silently drops them there. `subagent_done` still arrives remotely (`SubagentStop` needs no tool-data parsing), but Workflow has no such fallback: a remote session gets no `workflow_done` signal at all — the turn-boundary reset above still recovers the badge once the pane's next turn starts, so it self-heals within one turn rather than staying stuck for the rest of the session, but a background Workflow run on a remote pane still won't clear promptly. Tracked as a known limitation, not fixed as part of wiring the local path.
- **Hook-sourced `monitor` — a flag, not a count, and no completion signal at all.** A `Monitor`-tool dispatch gets a "monitor_start" line the same way Workflow gets "workflow_start" (`build_status_lines`'s `tool_name == "Monitor"` arm), and since Monitor's `description` field is a short, curated string (unlike Workflow's unverified schema) it's used as the line's target, same as `Task`'s — though the field means "at least one Monitor call was *dispatched*", not "confirmed armed": `PreToolUse` fires before the permission decision, so a call the user denies still sets the flag for the rest of the turn. There is **no `monitor_done` anywhere** — deliberately, not an oversight: Monitor arms a background watch and its own tool call returns immediately ("you keep working," per the tool's own description) rather than blocking until the watch ends, so a PostToolUse hook for Monitor would fire at arm time, not at the watch's actual end — using it the way Workflow's PostToolUse is used would clear the badge the instant it lit up. A watch ending (script exit, or cancellation via `TaskStop`) reaches the agent as a `<task-notification>`, not a Claude Code hook event of any kind, so *this relay* has no synchronous signal to observe for it at all — not a remote-host gap, an architectural one (a *different* mechanism could in principle correlate a notification back to a watch by tailing the Claude Code transcript the way `commands::session_title` already does, but that's real, undone work, not something ruled out by the platform). `statusEventCorrelation.ts` tracks this as `pendingMonitor: boolean` (not a count like `pendingWorkflows` — there is nothing to decrement), set by `monitor_start` and cleared only by the pane's next turn boundary or the session exiting, the same two backstops `workflow` falls back on when its own completion signal is missing. Because the only turn boundary "started"/"submitted" tracks is a **new user prompt** (`UserPromptSubmit`, not the current turn's own `Stop`), the badge's actual failure mode cuts both ways, not just one: it can stay lit past the watched process actually finishing (badge on, nothing running) if the user hasn't sent a new message yet, *and* it can go dark at the next user prompt even though the watch — which by design outlives the turn that armed it — is often still genuinely running (badge off, something still running). Neither is fixable without a real completion signal; both are accepted alongside `workflow`'s known gaps, not bugs to fix later. Finally, `monitor_start` rides the same `captures_tool_data` PreToolUse relay `workflow_start`/`subagent_start` do, so it inherits their existing remote-host gap too: `skip_tool_relay` drops it entirely on a remote install, meaning the `monitor` badge never lights at all for a remote session, not merely late or early.
- **Hook-sourced `watch` — keyed by artifact URL, split across PreToolUse/PostToolUse like `workflow`.** The `Artifact` tool's `watch`/`unwatch` actions (a live-update subscription on a published Artifact, and its explicit cancellation) are both calls on the *same* tool, discriminated by `tool_input.action` — `build_status_lines` emits `watch_start` for `action == "watch"` at **PreToolUse**, same as Workflow's own dispatch. `watch_done`, though, is sourced from **PostToolUse** (`build_post_tool_status_lines`, sharing the `Workflow|Artifact|ScheduleWakeup` matcher on the same `PostToolUse` `ManagedEvent` — Claude Code's hook matcher is a regex, so this is an alternation, not a literal string), not resolved at PreToolUse the way the arming half is. That split matters: PreToolUse fires before the permission decision, so a `watch_start` firing early (before an eventual denial) is the same safe-direction lateness `workflow_start`/`monitor_start` already accept — but a `watch_done` firing early would be the *unsafe* direction, clearing a still-live watch's badge on a denied or interrupted `unwatch`. Routing completion through PostToolUse instead means a denied call never runs long enough to reach it, exactly mirroring why Workflow's own completion is PostToolUse-sourced. `render_tool_target` carries an `Artifact` call's `url` as the line's `tool_target` (it only ever renders a curated field per tool — Artifact's `url`, Task/Monitor's `description`, ScheduleWakeup's `reason` — and nothing at all for any other tool). `statusEventCorrelation.ts` keys `pendingWatchUrls` on that URL (a `Set<string>`, not a count like `pendingWorkflows`) — deliberately, not the obvious choice: unlike a Workflow dispatch (fungible, no id to correlate against), a `watch`/`unwatch` call names the specific artifact it targets, and an unkeyed count would double itself on a repeat `watch` of an already-watched artifact (the tool reports "already connected", arming nothing new) and would let an `unwatch` of an unrelated URL decrement a *different* watch's count out from under it. Presence is toggled via the same shared `fireIfToggled` helper `workflow`/`monitor` use, comparing `.size > 0` before/after. The remaining gaps: **publishing an artifact auto-arms a watch with no `watch_start` at all** (per the Artifact tool's own description, `publish` itself starts the live-update subscription — the far more common way a watch begins than an explicit `watch` call — so the badge under-reports in the common case, a known limitation not solved here), an `unwatch` the user never makes relies on the turn-boundary/exit backstop rather than a real signal — and since the only turn boundary tracked is a **new user prompt** (`UserPromptSubmit`, not the current turn's own `Stop`), a watch is realistically only badged for the remainder of the turn that armed it, going dark at the user's very next message even though the subscription — which is designed to be session-lifetime — is typically still live (the same accepted flaw `monitor`'s bullet above documents in detail); a live-update republish itself is out-of-band and unobservable (same as a Monitor process finishing — no hook fires for it); and `watch_start`/`watch_done` inherit the same remote-host drop every `captures_tool_data` event has (`skip_tool_relay`) — for `watch_done` specifically, that means (like `workflow_done`) no non-relay fallback exists remotely at all.
- **`scheduled` — an independent axis, NOT a `backgroundActivity` source.** A session parked on Claude's own `ScheduleWakeup` tool (dynamic-loop mode) is deliberately armed to resume later, not "doing background work" the way `workflow`/`monitor`/`watch` are — so it's `Session.scheduled: boolean` (`workspaceTypes.ts`), a sibling of `status`/`backgroundActivity`, not a member of `BackgroundSource`. Sourced the same hook-driven way as `watch`, and for the same reason: `ScheduleWakeup` is one tool whose `tool_input.stop` field discriminates arming from disarming, both PreToolUse-observable — `build_status_lines` emits `scheduled_on` for `stop != true` at **PreToolUse** (arming, same safe-direction lateness as `watch_start`); `build_post_tool_status_lines` emits `scheduled_off` for `stop == true` at **PostToolUse** (disarming, same denied-call-must-not-clear reasoning as `watch_done`), sharing the same `Workflow|Artifact|ScheduleWakeup` `PostToolUse` hook. `render_tool_target` uses the tool's `reason` field (a required, short, curated sentence — safe like `Task`'s `description`) as the target; a `stop: true` call carries no `reason` (the tool's own docs say to omit every other field then), so its target is `None`. Unlike `pendingWatchUrls`, `pendingScheduled` is a flag: only one schedule is ever armed per session (a repeat `scheduled_on` re-arms, not stacks), so there's nothing to key by URL the way concurrent artifact watches need. `applyStatusEvent` delivers this through a separate `onScheduledChange` field on its callbacks options object (`statusEventCorrelation.ts`) — not `onBackgroundActivity` — wired in `globalStatusListener.ts` to a new `setSessionScheduled` store action, mirroring `setSessionBackgroundActivity`'s shape. The "wakeup fires" half of the acceptance criteria is expected to fall out of the existing turn-boundary reset: a fired wakeup re-invokes the agent as a new turn, which Claude Code's own `UserPromptSubmit` hook (mapped to "started") is expected to fire for the same way it does for a human-typed prompt — this hasn't been independently verified against a live `/loop` session as part of this ticket, but it matches this codebase's own direct behavior across the session that implemented this feature (every autonomous `/loop` continuation observed "started" fire normally). If that assumption is ever found to not hold, `pendingScheduled` has no other clearing path for the common case (a schedule that's never explicitly cancelled) short of the session exiting. **Known false-negative**, undocumented until now: the turn boundary this relies on fires on ANY new prompt, not just a fired wakeup — a schedule is designed to outlive the turn that armed it, so a session that receives an ordinary human message while a schedule is still armed has its badge clear immediately even though the schedule itself is still live, exactly the same accepted flaw `monitor`'s bullet documents for its own turn-boundary-only backstop. **Known remote-host gap:** unlike `watch_done` alone, BOTH halves are affected here — `scheduled_on` rides the `captures_tool_data` PreToolUse relay `skip_tool_relay` drops on remote installs (same as `monitor_start`), so the flag is never set at all on a remote session, not merely cleared without a matching completion signal.

Pane titles can automatically derive from the first user message in the session's Claude Code transcript (located at `~/.claude/projects/<encoded-cwd>/<uuid>.jsonl`). The Rust module `commands::session_title` watches the transcript directory for a new `.jsonl` file, scans it for the first non-empty `{"type":"user"}` message, and emits a `"session-title"` Tauri event. The frontend's `usePtySession` hook applies this derived title via its `onTitle` callback option. Derivation applies only to local agent sessions, happens once, and never overrides a manual pane rename (`session.name`).

### OSC marker protocols (live cwd + shell-ready)

`commands::pty`'s reader thread (PTY lifecycle step 5) also runs every chunk through `commands::osc::OscScanner`, a small byte-level state machine that recognizes two OSC (Operating System Command) escape sequences riding the PTY stream, independent of xterm's own rendering of that same stream:

- **OSC 7** (`ESC ] 7 ; file://host/path BEL|ST`) — the shell's live working directory. Emits a `pty-cwd` Tauri event (`{ id, cwd }`); the frontend's `usePtySession` hook exposes it via the `onCwdChange` option, and `App.tsx` wires it to `useWorkspaces().updateLiveCwd(workspaceId, sessionId, cwd)`, which sets the runtime-only `Session.liveCwd` field (not persisted to the restore blueprint — a restart re-derives it from the workspace's static `folder`).
- **OSC 777** (`ESC ] 777 ; ready BEL|ST`) — a private "shell is ready" marker, fired once. We use 777 rather than the more common OSC 133 prompt-boundary convention because some shells' own integrations (starship, bash-preexec) already emit 133 for purposes we don't control; a private sequence number can't collide with a real shell's own markers. Emits a `pty-ready` event; `usePtySession` exposes it via `onShellReady`, and `App.tsx` wires it to `useWorkspaces().markShellReady(workspaceId, sessionId)`, which sets the runtime-only `Session.shellReady` flag — the first concrete consumer of the signal, with the marker's original motivation (gating a future command-injection feature) left to build on top of this.

Both markers are only ever present because Atelier's own shell wrapper prologue emits them — `lib/agents.ts` prepends `PWSH_OSC_PROLOGUE` (local, pwsh: overrides the `prompt` function, chaining to the original, so cwd tracks every prompt render), `POSIX_OSC_PROLOGUE` (local on Linux/macOS: sets `PROMPT_COMMAND`, and emits the initial cwd once; its OSC 7 has an empty host, so the scanner keeps the path as-is) or `REMOTE_OSC_PROLOGUE` (remote, bash/zsh over SSH: sets `PROMPT_COMMAND`) ahead of every `buildCommand`/`buildTerminalCommand` launch line. The scanner itself is transport-agnostic (it just watches bytes), so this works transparently over SSH. One accepted limitation: for an **agent** pane, `claude`/`opencode` takes over the foreground immediately after the prologue's initial marker, so only the *first* cwd is captured — the hosting shell, not the agent, owns further `cd`s once launched. Terminal panes (`buildTerminalCommand`) track cwd live for the whole session since the prompt function re-fires on every command. `OscScanner::new(is_remote)` disambiguates OSC 7's host field: a local (Windows) session treats a leading `/<drive-letter>:` path as a local drive path and anything else as a UNC path (`\\host\path`); a remote (POSIX/SSH) session keeps the path as-is regardless of host, since POSIX shells commonly stamp their own hostname into OSC 7 even for an ordinary local path.

## State and key flow

The session id minted on workspace open is the stable logical identity: the store, the active-session focus events (`focus-terminal:<sessionId>`), and the pane's drag-and-drop key all use it. The **PTY id** layered on top is `<sessionId>:<epoch>` — the React remount key, the xterm instance identity, *and* the Rust PTY map key (`pty-exit`/`pty-cwd`/`pty-ready` payloads are keyed by it too). Resetting a session (`resetSession`) bumps its `epoch`, which changes the pane's React key and `ptyId`, remounting `Terminal` with a fresh PTY while the logical session id stays put — the epoch suffix isolates the new PTY from the torn-down one so stale output can't bleed into the fresh terminal, and it also means the pre-reset `ptyId` no longer appears in any layout, so its `Terminal` unmount kills the old PTY rather than mistaking it for a background-unmount (see below).

### Switching workspaces (keep recent terminals, keep every PTY)

`App.tsx` keeps the pane trees of the **three most recent** workspaces mounted (`lib/recentWorkspaces.ts`, the active one included), so going back to one of them is instant and keeps its scroll position, selection and search. The limit bounds memory: a pane with a full scrollback takes about 17 MB. An inactive `WorkspacePaneLayer` is invisible and moved out of the clipped pane area. It keeps its size there, so its terminals follow a window resize, and xterm stops drawing them because they are out of view. It gives up keyboard focus, releases its WebGL contexts, does not refresh session stats, and cannot write to the clipboard through OSC 52. Output that is replayed cannot either, in any workspace. Dialogs and menus of its panes close (`lib/useOverlayOpen.ts`): they render in a portal, so they would stay on screen and act on a pane nobody sees. When a process fails there, only the notifications report it, so mute and the notification settings apply. Its terminals still parse their output, so prompts and status stay current.

Older workspaces are unmounted: every `SessionPane`/`Terminal` instance is torn down (xterm, WebGL, `ResizeObserver`, dnd-kit hooks, Tauri listeners). `usePtySession`'s cleanup then calls `pty_detach`, which drops the session's channel so that nothing more is sent to the window. It names the channel it drops, so a late call cannot cut off a pane that has attached since. The underlying Rust PTY is not affected: `usePtySession`'s cleanup only calls `pty_kill` when the session's `ptyId` has actually disappeared from every workspace's layout (closed, reset, or the workspace removed) — a plain backgrounding leaves the layout, and thus the id, untouched, so cleanup skips the kill and the child process keeps running unattended. Switching back remounts the pane and `usePtySession` calls `pty_attach` (see PTY lifecycle step 4) to reattach to the still-live session instead of spawning a duplicate; that call reports the scrollback mark, and the replay (`scrollback_read` with `upTo: mark`, before anything the new channel delivers) repopulates the fresh xterm buffer up to exactly that point. Attaching first is what closes the hole: the reader thread persists a chunk before it sends it, so replaying a snapshot and attaching afterwards lost every chunk emitted in between. That replay still has to finish **parsing** before input is wired: the replayed bytes contain the queries the previous process asked, a fresh xterm answers them, and an `onData` subscription would carry those answers into the still-running process as if typed — so live chunks arriving during that window are held and flushed after it. See PTY lifecycle steps 4 and 6. Scrollback persistence itself runs in the Rust reader thread (`append_bytes_blocking` in `commands/scrollback.rs`), not in the frontend's `onData` handler, so it keeps writing every chunk to disk regardless of whether a pane is backgrounded — nothing produced while unmounted is lost from the replay.

Fullscreen is a transient view-only state held in `App` (`fullscreenSessionId`, not persisted): it is passed to `PaneTreeView` as `fullscreenId`, which sizes that pane's wrapper to the full container (and hides the resize handles) while the sibling panes get `display:none` (the `hidden` prop) — sibling panes stay mounted since they're still part of the same active workspace; their PTYs and scrollback survive. Unmounting them instead would kill their PTYs. `Terminal` does not refit a pane that has no layout box, so a hidden sibling keeps its size and its program does not redraw. Toggling it off restores the split. `App` also leaves it when an opened workspace makes another of its panes active, so a pane that is jumped to or reopened is never hidden.

### Prompt snippets

A snippet is a text the user reuses, for one project or for all. `store/snippets.ts` keeps them in Atelier's own `snippets.json`, not in the repository. A write first makes sure that the saved list was read, so it can never replace that list with a partial one. A snippet whose project is deleted counts as "All projects" (`snippetProject` in `lib/snippets.ts`): nothing is written, and the confirmation of the deletion says it.

- **Choosing.** The `;` mode of the command palette lists the snippets of the active workspace's project, then those for all projects. In each group the best match comes first, then the most recently used. The normal search shows them after the actions.
- **Variables.** `{{name}}` takes letters, digits, `_` and `-`; anything else in braces stays as typed. `lib/useSnippetRun.ts` fills in `branch`, `folder` (the full path of the workspace folder) and `project`. The branch is read when the snippet is chosen, for at most 5 seconds. `organisms/SnippetFillDialog.tsx` asks for the others, and for an automatic one without a value. When there is something to type, it opens within the key press that chose the snippet, and the branch arrives later. It suggests the last answers, kept in memory only. Without a question there is no dialog, unless the branch has characters outside `[\w./-]`: its name comes from the repository, so the user then reads the full text first. A value is never expanded again.
- **Inserting.** The text goes through `pasteIntoSession`: one line, never submitted. `fillSnippet` applies the same rule, so the preview is the text that arrives. The target is the agent pane that was active when the palette opened, never another one. When the agent refuses the text, or its pane is gone, the dialog opens or stays, with the reason. Without an agent it offers a copy.
- **Focus.** `CommandPalette.tsx` removes the palette at once when a snippet dialog takes over. During its closing animation Radix still counted it as the top layer: it took the Escape meant for the dialog, and its delayed focus of the search field made the dialog select, and so lose, what was typed. The dialog gives the focus back to the pane, or to the control that had it when the panes are not in view.

### Main views and navigation

`settings.layout.mainView` (persisted) picks what fills the main area: `workspace`, `dashboard` (rendered as **Home**), `project`, `usage`, `attention`, `machines`, `finish`, or `settings`. The native window title follows the view (Home/Usage/Machines/Compare/Finish a worktree/Attention Queue/Settings/Project). Dashboard/Project/Usage/Attention Queue/Machines/Settings are overlays above the still-mounted pane tree (`MAIN_VIEW_OVERLAY_CLASSNAME`), so the title bar, window controls and breadcrumb stay visible on every view. The Attention Queue (`components/organisms/AttentionQueue.tsx`) is built from `lib/attentionQueueData.ts` (`collectBlockedQueue` plus each session's captured `attention`, the last terminal transcript via `lib/terminalBufferRegistry.ts`, the workspace's diff summary/files via `store/workspaceGitSummary.ts`, and session context/cost from `sessionStats`) and offers open/review/flag/mute/snooze/handoff. The agent's own options are the answer buttons, Allow and Deny alike, but only for a fully read prompt whose 2–3 options are all plainly an allow or a deny (`lib/attentionApproval.ts`). An approval requires a second explicit A/Enter; a denial does not, but neither D nor the button denies for 500 ms after another prompt takes the place of the one shown. Enter does not open a pane while an answer is on its way, nor for 500 ms after it. That holds when the answered agent has already left the list, until the user moves to another agent. The repeats of a held Enter do nothing on a button of the queue. Keys pressed in an open menu or dialog never reach the queue. An approval cannot start while the command's end is below the fold (`lib/scrollUnread.ts` scrolls to it instead). In the list of a narrow window A, D and Enter only open the detail (`lib/attentionKeyAction.ts`). The numbered option + Enter goes **in place** — the queue keeps its focus and advances to the next item. The selection follows its session when the list changes. Answer on Home opens the queue on that session, and ends its snooze. The in-pane blocked banner offers every option of a fully read prompt as a button. Alt+1…3 (physical digit row, not the numpad) picks among the first three from anywhere in the pane, the focused terminal included; with no prompt showing the keys go to the program, and with one that cannot be answered, or that appeared or came back into view (from under a review, another page or another workspace) less than 500 ms ago, they do nothing. The repeats of a held key never answer, on the card's buttons included, and the terminal passes on the repeats of a key only when its first press went to the program too (`lib/heldKey.ts` also spots the repeats that WebKitGTK leaves unmarked), so a held key never carries on into a pane that it opened or answered. The card's buttons do nothing for the same 500 ms. A session whose prompt nobody has read says "Prompt not captured" and offers Open pane. See "Reading and answering a prompt" below. Snooze is in-memory but keyed to the prompt's `capturedAt`, so a new prompt reopens it; the queue's Later tray lists snoozed sessions with a duration choice and Return now, and never says "All clear" while a blocked session is snoozed. Handoff opens a new agent pane in the same workspace with `lib/attentionHandoff.ts`'s brief as the initial prompt. `App` keeps a bounded in-memory view history (`viewHistoryRef`, recorded by `setMainView`): Project's and Usage's Back (and Escape) walk back through the screens they were opened from, falling back to the workspace view when the stack is empty. `closeMainView` clears the stack. A pane that is opened from one of these views, or shown again when it closes, gets the keyboard focus once it is no longer `inert` (`focusPaneOnceUncovered` in `lib/paneFocusRegistry.ts`; a full-window review does the same). The top-level Machines view (`components/organisms/MachinesScreen.tsx`) is a list of this machine and each SSH host beside a detail with Overview, Connection, Agents, Accounts, Connectors and Defaults tabs, and a Profiles view that edits machine profiles (see development.md → "Machines screen" and "Machine profiles and sync" above); it replaces the former Settings → Machines tab. It is reachable from the command palette, the header overflow menu, Home's unreachable-machine line, and Home's "Add an SSH host" (which opens it with the Add machine dialog). Overview offers "New workspace here" scoped to that machine. `components/organisms/WorkspaceCompare.tsx` compares two workspaces' diffs side by side (per-side stats, and for each file identical/different/not compared or only-left/only-right) and is reachable from the command palette. Identical means that both files have the same `FileDiff.contentId`, the git blob id of the whole file, whatever the two diffs or their base commits look like; a file whose content the backend did not read in full (a remote untracked file from 256 KB, a submodule, a binary by git attribute, a file staged as deleted but still on disk) has none and is never called identical. A row opens `CompareFileDialog` with both sides' changes. A side that failed to load, or a folder that is not a repository, shows an error and nothing is compared. Home's Escape returns to the active workspace. All four use `useEscapeToClose` (Settings stops an Escape pressed inside one of its fields from reaching it, except in the empty search box; a non-empty search box clears on Escape instead). Settings focuses its heading on open; the global shortcut handler no longer special-cases Escape on the Dashboard. The header wordmark and its grid icon are one Home control (the duplicate Dashboard button was folded into it). `Ctrl+Alt+1…9` jumps to the Nth pane in the active workspace. The command palette is a 52rem, two-column-feeling surface with an interactive prefix legend, a selected-row preview panel and a footer hint/count. With an empty query it lists the recently focused sessions; a query searches every session that has a pane, in any workspace, by its live title (the pane header's label when it has none), workspace name or status (`lib/commandPaletteSessions.ts`). Each session row shows the session's own status and each workspace row the `aggregateStatus` of its sessions. Choosing a session goes through `jumpToSession`, and its pane gets the focus once the dialog has closed. Usage adds a machine-scope bar above the ledger and a monthly budget meter driven by `settings.usageBudgetUsd`; the stat tiles, trend, rollup and quota follow the selected machine, not just the ledger. The trend chart ships a labelled y-axis with gridlines, a persistent model legend, a selected-day value, a screen-reader table, and a data-bearing aria-label; initial load uses stat/ledger skeletons, and attributed ledger rows can open their workspace. Usage shows "Updated Xm ago · source", marks tiles partial when a machine's fetch fails, and the budget meter reports month-to-date percent plus a projected month-end spend against an even pace. A failed workspace load renders `BootRecovery` (Retry / Open config folder) instead of an endless spinner. Home's "New workspace" action opens the shared NewWorkspaceDialog pre-filled with the current project/machine. The workspace toolbar shows the changed-file count from `store/workspaceGitSummary.ts` (fed by WorkspacePanel's own diff fetch) and opens the Diff tab on click. Home, Project, Usage, Compare, Machines and Settings share one frame, `molecules/PageFrame` (28px side padding, 100rem cap, optional Back link), so their titles start at the same left edge at every window width; Machines passes `fill` because it scrolls inside its own panes. The Attention Queue is the exception: its list and detail panes use the full width. All but Project also share the `molecules/PageHeader` title block, and Home rows share the `molecules/ListRow` primitive. Home's title is the session counts in one line (`liveStatusLine` in `lib/liveSessions.ts`, e.g. "2 need you, 3 working"), with the project and workspace counts as links below it. Home has two zones: **Live** (`organisms/LiveSessions`), a table of every live agent session on every machine, and **Resume** (`organisms/ResumeList`), one searchable list of idle workspaces, every project and closed workspaces. See "Home: Live and Resume" below. The project count turns on Resume's Projects filter, the workspace count focuses the sidebar, and Live's "Attention queue" button opens the queue. ProjectScreen's title is a real heading with a pencil-triggered edit mode, not an always-on input. Settings' vertical nav is grouped into General / System / About; modified values carry a reset affordance and explicit “This machine” / “All machines” scope labels. Its Keyboard tab supports per-shortcut remapping with conflict validation (`settings.shortcutOverrides`). ProjectScreen is split into Overview / Workspaces / Defaults tabs, defaulting to Overview; its workspace rows carry status, agent, folder and Open/Launch actions, and its settings card no longer sits as a permanent side rail. The project error state and the normal Back both use the single `onClose` back path. Forced-colours mode keeps pane status rings visible with a real outline, and status dots keep their colour cue. `Ctrl+Shift+A` opens the Attention Queue, and the header “Needs you” pill opens it too (the queue position still updates while a blocked session is focused).

### Reading and answering a prompt

- **Reading.** `lib/usePtySession.ts` reads the visible screen of a mounted pane after each burst of output, and `lib/extractAttention.ts` parses it. The command is every row between the prompt's heading and its question, folds included. Claude prints its description of the command there too, and nothing separates the two, so the description is part of the text.
- **Complete or not.** `complete` is true only when the prompt's top edge is on screen, the heading is one we know, every row in the prompt has a known place, the options are numbered from 1 without a gap, and no text was left out (`…`), folded by the terminal, or altered by invisible characters. Text that can pass for other text also makes it incomplete: letters that are not Latin, full-width forms and any space but the plain one. So does a footer hint we do not know. An incomplete prompt shows what was read and can only be answered in its terminal.
- **Identity.** `lib/promptTracker.ts` gives each prompt an id. A redraw, a cursor move or a change of width keeps it. Other text, a screen without the prompt, or new output after an answer gives a new one. It cannot tell apart two prompts with the same text when no reading fell between them and no answer passed through the pane, or two that differ only in whitespace across a change of width.
- **Answering.** `answerPrompt` (`lib/terminalBufferRegistry.ts`) waits until the output received so far is drawn, reads the screen again, and types the answer in the same tick only if the id still matches. Output still on its way from the agent at that moment cannot be seen.
- **Panes that are not mounted.** The panes of the three most recent workspaces stay mounted, so their prompts can be read and answered from the queue. Unmounting marks the captured prompt `stale`: nobody can check it, so it counts as not captured until the pane is open again. A prompt replayed from scrollback into a new process is ignored for the same reason.

### Home: Live, To review and Resume

`components/organisms/Dashboard.tsx` measures its own width (`lib/useElementWidth.ts`), not the window's: under 900px the Live table drops to five columns (Session, Activity, Machine, Usage, a "More actions" menu) and Resume uses a type dropdown; from 1500px Resume moves into a 440px right-hand column.

- **Live rows** come from `lib/liveSessions.ts`: `collectLiveSessionTargets` keeps agent panes that have not exited, `describeLiveSession` adds the turn timer, run time, cost and context from `store/sessionStats.ts`, and `sortLiveSessions` puts Needs you (longest wait first), then Working, Done and Idle. A blocked command has a second row (`molecules/LiveSessionCommand.tsx`), which says when the text is cut at six lines and when the prompt was not fully read. Above 12 sessions, idle rows fold behind "Show N idle sessions". The agent of a session is read only through `sessionAgentId`. Home and the command palette read the panes through `lib/useLiveLayouts.ts`, which re-renders on `liveSessionSignatures` (the pane fields that they read), not on every `liveCwd` tick.
- **To review** lists the agents that finished until the user reviews or dismisses them, or sends them a new message. `Session.finishedAt` holds that, apart from the status: focusing the pane still turns `done` into `idle`, and the row then says "Seen, not reviewed". `applySessionEvent` sets it when an agent goes to `done` after a turn of this process (`Session.turnStarted`, set by Enter in the pane, or a launch prompt; Enter that answers a prompt of the launch itself does not count) and clears it when a turn starts. An agent that only launched or resumed can also report "started" and "done", read from the replayed screen, so those neither add nor clear an entry. An agent that finished and then exited stays listed until its pane closes. `lib/finishedSessions.ts` also reads the blueprints in `restorable`, so workspaces not opened since a restart are listed; a pane is named by its `scrollbackId`, which it keeps from blueprint to open pane. Listed agents leave the Live table, except while one needs the user.
- **Size of the changes.** `lib/useFolderChanges.ts` reads the diff against HEAD of every root of the listed workspaces, once per folder, when Home opens and when an agent finishes in that folder while Home is shown; it never polls. One host answers one read at a time, and a remote read fails after 30s. The results stay out of `store/workspaceGitSummary.ts`, which belongs to the open panel. With no changes the row offers Open instead of Review, since the agent may have committed its work.
- **Check.** `components/organisms/SessionCheck.tsx` gives each row the state of the project check in its folder, with the one action that comes next (see "Project check").
- **Usage** is the estimated cost plus the used share of the login's 5-hour window (`lib/useFiveHourWindows.ts`, one `read_*_rate_limits` call per distinct host and account every 60s). Agents without Claude transcripts show "n/a". Only the active workspace's panes refresh their own stats, so `lib/useLiveStatsRefresh.ts` reads every live session once and keeps working ones fresh.
- **Actions.** Row click or Enter focuses the session. A blocked row has an Answer button (key A) that opens the Attention Queue on that item (`App`'s `openAttentionQueueAt`); Home never approves. Its command has a full-width row of its own, line breaks kept, cut with an ellipsis after six lines; the queue shows all of it. Interrupt (key I, working rows) sends Esc through `lib/sendToSession.ts`. Kill (key X) asks first, then closes the pane.
- **Machines.** `lib/useMachineReachability.ts` probes each SSH host that has a workspace (on the Machines screen, every host) with `read_remote_claude_account`; a failed probe shows one line with the cause, Retry and Open Machines. It also keeps `lastSeenAt` per host (in memory, this session only) and the hosts being probed. The probe is shared per host: every screen that asks for a host while its probe runs joins that one SSH call, a result that arrives after the 15s timeout still applies, and Retry is disabled and reads "Still checking…" while it runs. The Live header filters by machine when sessions run on more than one.
- **Resume** comes from `lib/resumeItems.ts`: workspaces without a live agent session, every project (empty ones included), and history entries whose workspace was deleted, sorted by last activity. `/` focuses its search and Escape clears it; Delete on a closed row removes it from history.

`App`'s `<header data-tauri-drag-region>` is the undecorated window's custom title bar. Above 1200px it is one row: left, sidebar toggle and the merged Home control (grid icon + ATELIER wordmark); centre, the `Breadcrumb` (from `computeBreadcrumbSegments`) with the machine as a trailing chip, inside a flex-1 filler marked `data-tauri-drag-region="deep"`; right, the workspace toolbar (`data-testid="workspace-toolbar"`, workspace view only), "Needs you" pill, notifications, Settings, shortcuts help, a persistent `⋯` overflow (Usage, Machines, Compare, New workspace, shortcuts) and `WindowControls`. Below 1200px (measured on the header, not the window) it becomes two rows: wordmark + breadcrumb title + window controls, then the navigation/actions row. The toolbar folds its icon buttons into its "Workspace actions" menu (`WorkspaceContextMenu`'s `extraActions`) when narrow or in the two-row layout. `Breadcrumb` caps at `min-w-8rem` so it never collapses to zero; when a trail has more than two segments the middle ones fold into a `⋯` menu, keeping the workspace and session. Quota moved out of the title bar into the status bar (`atoms/StatusBar`, 24px): active workspace, dirty summary, cwd, model, session count, session stats and the quota badge.

### Project check

A project can name one command that tells whether the work is good (`Project.check`, edited in the Defaults tab of `ProjectScreen` by `ProjectCheckSettings`). It is unset until the user types or picks one, and runs only when the user asks, unless they also choose "Each time an agent finishes". The backend side is `run_project_check`, `stop_project_check` and `read_work_state`.

- **One run and one result per folder.** `store/projectChecks.ts` keys both by machine and folder (`checkKey`), so agents that share a folder share its check. A check runs in the first root of the workspace with the environment of its panes (`checkRequestFor`). Each machine runs one check at a time and the others wait in order. Asking again for a folder that runs or waits joins that check. A stopped run keeps its place until the backend call returns, and the stop is sent again every second until then, because it can arrive before the run has started.
- **Automatic checks.** `lib/useProjectCheckWatcher.ts` starts one on the transition that sets `Session.finishedAt`, so never at startup. It needs a work state that differs from the last checked one (`needsAutomaticCheck`), so a turn that changes nothing keeps the result. A clean folder that was never checked gets one too, as the agent may have committed its work. Outside a repository there is nothing to compare, and no automatic check. A turn that ends while a check of its folder already runs waits for that run, whoever started it, then compares the files once more and starts at most one other check (`checkAfterTurn`). It starts none when the user stopped that run. Without a work state no earlier result is repeated in a notification. When an agent of the folder starts a turn, the automatic check that runs or waits there stops. A check that the user started runs on. Turning automatic off, or changing the command, drops the automatic checks of the project.
- **Out of date.** A result keeps the work state of the moment its check started. `refreshWorkState` reads the current one where git is already read again (`useFolderChanges`, the diff of `WorkspacePanel`) and when a check ends; there is no poll of its own. A pass says "looking for changed files" until that last read ends, and "files not compared" from then on when it gave no answer, until a later read does; on a remote host the read does not wait for the other reads. An unknown state never counts as different, and a failed read leaves the last known state. A command that itself writes files git does not ignore therefore ends out of date. A result of another command than the current one is not shown.
- **Output.** `ProjectCheckCard`, above the diff of the first root, shows the end of the output first. The output is untrusted: it is rendered as plain text, in a virtualized list, and reaches an agent only when the user clicks "Put in the agent's prompt". The text says that it is program output, not instructions. `redactSecretsInText` hides what looks like a secret, and the values of the check's own environment from six characters on are hidden too. `pasteIntoSession` never submits.
- **What is saved.** `project-checks.json` keeps the result, command, time, exit code and work state, never the output, an error message or the environment, since they can hold secrets. Stopped checks are not saved. Results of folders that no workspace has are removed.

### Accessibility

`index.css` clamps the accent's *text* role on light themes (`:root.light.themed`) by mixing `--theme-accent` toward black, so `--primary` stays readable as text while `--primary-fill` keeps the raw accent for button fills; dark themes are untouched. `:root.light` also carries its own foreground ramp (muted ≥8:1, subtle ≥4.5:1 against the lightest surface) and stronger hairlines (22% of the foreground vs 12%). The type scale is 10/12/13/15/18/24px with body at 13, and chart series use their own `--chart-1…5` tokens so a data line never reads as a status colour (`designTokens.test.ts` keeps their hues away from running and needs-you). A `@media (prefers-contrast: more)` block raises `--border`/`--input` to a higher foreground alpha and thickens the focus outline, leaving `--ring`'s colour as-is. Forced-colours mode separately keeps pane status rings visible (see Main views and navigation).

### Creating a workspace

The New workspace dialog (`NewWorkspaceDialog`) is the general entry point; the first-run Dashboard keeps its one-click "Open a folder…" (`openFolderAsWorkspace`) and per-host remote buttons, and `ProjectScreen` keeps its in-project form. On Launch, `createWorkspaceFromDraft` either opens the picked folder directly (`openPickedFolderAsWorkspace`: find-or-create the folder's project on that machine, then a workspace named after the folder), or — with a branch — first resolves the worktree path against the *repo root* (`resolveWorktreePath`, so `../app-feat` becomes a concrete sibling of the repo root in the folder's own separator style, `..` never climbing past the drive/UNC share/root). The repo root is `repoRootOf(folder, GitRepoInfo.repoPrefix)`: the dialog reads `readGitRepoInfo` for the picked folder (local or remote), holds Launch with a "Checking repository…" note until it settles, and only offers the worktree fields when it's a repo (a failed read just opens the folder plainly), and `GitWorktreeList` gets `repoPrefix` from `GitPanel` — so a workspace on a subfolder (`/repo/apps/web`) still defaults to `/repo-<branch>`, never a folder inside the main checkout. Limitation: `repoRootOf` counts prefix segments off the folder path, so a folder reached through a symlink or junction can yield the wrong root. Both derive the default with `deriveWorktreePath(repoRoot, branch)` and send an absolute path. A `~` path is only accepted on a remote host and only as `~` or `~/…` (`worktreePathError`): locally git2 would create a literal `~` folder, and `~user` would be quoted verbatim over ssh. It then creates the worktree there (`createGitWorktree`), finds-or-creates the *repo's* project and opens a workspace on the worktree via `createWorktreeWorkspace` (the worktree joins that project as one more folder, the workspace is named after the branch). `App`'s `launchNewWorkspace` then opens the workspace and starts its first agent session with the dialog's launch options as a one-shot override (not saved as the workspace's launch defaults). A failure at any step toasts and leaves the dialog open; if it happens after the worktree was created, the toast names its path (a retry would otherwise just fail with "already exists"). The dialog can't be dismissed while a launch is in flight.

### Pane layout (recursive tree)

The Sidebar itself carries the session layer for the active workspace (indented rows with status and click-to-focus) and an All/Local/Remote scope filter over the workspace list. Above the pane tree, `components/organisms/WorkspacePaneLayer.tsx` renders `SessionStrip` — one tab per session with status, agent label, context % and unread/flag markers. It is the navigator for the session layer: clicking a tab calls `focusSession` + `applySessionEvent("focused")`, and the strip only renders while the workspace has at least one pane.

A workspace's layout is a recursive tree (`WorkspaceLayout { root: PaneNode | null, activeSessionId }`). A `PaneNode` is either a `LeafNode` (one `Session`) or a `SplitNode` (a `direction`, an ordered `children` array, and a parallel `sizes` array summing to 1). All tree mutations are pure functions in `lib/paneTree.ts` (`splitLeaf`, `removeLeaf`, `moveLeaf`, `resizeChild`, `restoreLeaf`, plus `collectLeaves`/`findLeaf`/`replaceSession`), reusing the per-split helpers in `lib/paneSizes.ts`. `components/organisms/PaneTreeView.tsx` **flattens** the tree (via `lib/paneLayout.ts`) into one absolutely-positioned wrapper per leaf — keyed by `sessionId` — inside a single `relative` container, plus a `ResizeHandle` overlay per split boundary; each wrapper's geometry is a `{pct, px}` rect computed from the `sizes` (the `px` term carries the inter-pane gaps). Rendering flat (rather than nesting panes inside split `<div>`s) keeps every pane at a stable position in the React tree, so splitting or collapsing only changes CSS geometry and never reparents — a reparent would unmount the `SessionPane`/`Terminal` and restart its PTY. Splitting a pane in its parent's direction inserts a sibling (halving the split pane's space); splitting in the opposite direction nests a new split. Drag-moving a pane onto another (`@dnd-kit/core` draggable+droppable leaves) removes it from its branch — collapsing a single-child split — and re-tiles it next to the target, equalizing both affected splits. Panes are created via per-pane **Split Right / Split Down** controls (or `Ctrl+Alt+Shift+→`/`Ctrl+Alt+Shift+↓`), which always split off an agent pane; the command palette's "Split pane right/down as terminal" actions split off a plain terminal instead; there is no workspace-level split-direction toggle. Layouts persist as a serialized tree blueprint (`lib/sessionRestore.ts`) with a migration from the legacy 1.2.0 flat shape.

`Session.kind` is `"agent" | "terminal" | "script" | "file" | "log"`. `lib/resolveSessionCommand.ts` maps a kind to the command/args/cwd its PTY launches with — `agent` goes through `buildCommand` (session resume, launch options, status file), `terminal` gets the plain shell, `script`/`log` run a stored invocation (`scriptCommand`/`logCommand` + args/cwd on the `Session`), and `file` never spawns a process. A **log** pane (added in v1.3, ticket #180) is a non-interactive tail/watch command (e.g. `pnpm test --watch`, `tail -f build.log`). Nothing creates a new one since the Run tab was removed; a log pane already in a saved layout still restores. It reuses the same `portable-pty`-backed spawn/stream plumbing as every other pane kind — the only difference is on the frontend: `Terminal` sets `disableStdin: true` for `kind === "log"`, so no keystroke is ever forwarded to `pty_write` and the pane is purely a read-only viewport. Unlike `script`/`preview`/`file` — which `store/workspaces.ts`'s `persistSessions` deliberately prunes from the restore blueprint, since their backing session or command isn't persisted — a `log` pane's invocation IS persisted (`logCommand`/`logArgs`/`logCwd` round-trip through `lib/sessionRestore.ts`), so it relaunches across an app restart exactly like an `agent` or `terminal` pane.

Workspace list: entirely local. `tauri-plugin-store` is the only source of truth — there is no remote sync, optimistic-update/rollback, or offline queue to reconcile.

Settings: `terminalFontSize`, `uiScale`, `terminalTheme`, `systemDarkTheme`, `terminalScrollback`, `copyOnSelect`, `screenReaderMode`, and `defaultAgentId` are all local-only, persisted via `tauri-plugin-store`. `uiScale` (85–150%, default 100) sets the root font size from `main.tsx` via `lib/uiScale.ts`.

Session restore: a workspace's pane arrangement persists locally as a status-free **blueprint** (`{ sessions: {kind,name}[], direction, activeIndex }`) under the `saved-sessions` key. `load()` reads blueprints into an in-memory `restorable` map but mounts nothing — boot lands on the launcher, no agents start. Opening a workspace (`open`) rehydrates its blueprint once: `rehydrate()` mints fresh session ids with `status: "working"`, the panes mount, the agents relaunch, and the blueprint is consumed. `persistSessions` writes `restorable[id] ?? toBlueprint(live[id])` per workspace, so a workspace you never open keeps its stored blueprint while opened ones derive theirs from live panes. Pure helpers live in `lib/sessionRestore.ts`; a one-time migration reads the legacy `workspace-layouts` key when `saved-sessions` is absent. Each agent leaf also carries its pane's `agentId`, so panes of different agents in one workspace each relaunch their own agent (see "Agent invocation"). Restored agent panes resume their Claude Code conversation: each agent-kind session carries a stable `claudeSessionId` (separate from the churning `sessionId`, minted once and carried through the blueprint unchanged) plus `claudeSessionStarted`. `buildCommand` passes `--session-id <id>` on a pane's first-ever launch and `--resume <id>` on every relaunch after that, so a rehydrated pane continues the same Claude conversation rather than starting blank. The flag pair comes from the agent's `AgentCapabilities.sessionResume`: OpenCode uses `--session` for both launches (it creates the session when the id is new) and gets the id reformatted as `ses_<uuid without hyphens>`, since it rejects ids that don't start with `ses`; only terminal scrollback is not replayed. `claudeSessionStarted` only flips once a submitted turn actually completes (`Terminal`'s `onFirstSubmit` waits for a `done`/`blocked` event after `submitted`, not the raw Enter keypress) — a pane killed mid-turn, or one where the user only navigated a menu, writes no resumable transcript, so resuming it would fail. `resetSession` rotates `claudeSessionId` and clears `claudeSessionStarted`, so a manual reset starts a genuinely new conversation. Focusing a pane updates the blueprint's active pane via a trailing-debounced write (`scheduleFocusPersist`, 800 ms), so restore reopens the pane you were last looking at without writing to disk on every click.

Reopening a closed pane: every close by the user goes through `closePane` (`lib/closePane.ts`). The process is killed, and `closeSession` puts an agent or terminal pane in `store/closedPanes.ts`, which keeps the last ten in memory: the pane's blueprint, its workspace, the closing time and its place in the tree. Other kinds, a pane reset and a workspace deletion add nothing. `reopenPane` takes the entry out of the list, so it can only be used once, and `reopenSession` rehydrates it under a new session id. `restoreLeaf` puts it back in its old split, or `splitLeaf` puts it right of the active pane when that split is gone. The toast, the command palette and `Ctrl+Shift+Z` all call `reopenPane`.

- **Conversation.** An agent with `sessionResume` goes on with its own conversation. `claudeSessionStarted` is still unset during a first turn, so for such a Claude pane `closePane.ts` looks for the transcript. A prompt in it means resume, no transcript means a first launch under the same id, and anything else means a new id. Codex and Pi start a new conversation: Pi's `discoverSessionFlag` picks the newest session of the folder, which can belong to another pane. The toast and the palette say so before the click.
- **Saved output.** The scrollback file stays while the entry exists and is deleted with it. The list does not outlive the app, so `load()` calls `scrollback_prune`, which deletes the files that no saved pane names and that were last written more than a day before this start (a second copy of the app may still reopen newer ones). It is not called when no pane is saved, because a damaged store file also reads as empty. When a new program starts below a replayed output, `usePtySession` first resets the terminal modes that the killed program may have left on, such as the alternate screen.

Pi (pi.dev) resumes sessions differently from Claude: instead of Atelier pre-assigning a session id (the `sessionResume` + `ClaudeSessionArg` path used by Claude and OpenCode), Pi mints its own id and only exposes a resume flag for an *existing* session. `AgentCapabilities.discoverSessionFlag` marks this discover-based mode; the actual id is found by reading Pi's own session directory (`commands::pi_session::discover_pi_session`, picking the newest file by modified time — mirroring Pi's own session-resolution rule) right before spawn, inside `usePtySession.ts`'s async launch effect, not inside `buildCommand` (which stays synchronous). A generic, agent-agnostic `agentSessionStarted` flag (parallel to `claudeSessionStarted` but with no id counterpart) gates whether a relaunch even attempts discovery. This mechanism is local-only — a Pi session over SSH always starts fresh. Known limitation: two Pi panes in the same workspace folder will both discover and resume the same newest session on relaunch — there's no per-pane disambiguation, since Pi's own session id can't be tied to a specific Atelier pane beyond "the newest one for this cwd."

## Agent status

Each session carries a semantic status — `Session.status: SessionStatus` (`"blocked" | "working" | "done" | "idle" | "exited"`):

- `working` — actively generating · `blocked` — awaiting input/approval · `done` — turn finished, unseen · `idle` — done and seen · `exited` — process ended.

The flow is: **detect → event → reduce → render.**

- **Detect (`lib/usePtySession.ts`).** The hook is the only place with side effects. On a short debounce after output settles (`CLASSIFY_DEBOUNCE_MS`), it reads the **rendered xterm screen** (`term.buffer.active`, the visible viewport) and classifies its *layout* via `classifyScreen` (`lib/classifyScreen.ts`) into `working | blocked | done`, then emits the corresponding event (`started`/`blocked`/`done`) — deduped so an unchanged screen re-emits nothing. `classifyScreen` is a structural port of herdr's `claude_code.rs`: a two-border prompt box with `❯` between them is the idle composer (`done`), not a blocking selection; interrupt chrome (`esc to interrupt`), a spinner glyph + ellipsis, or an `N … still running` status line on the last line above the box means `working`; an `enter to select · esc to cancel · navigate` form below the last rule means `blocked`. Classifying the rendered screen (not raw chunks) removes ANSI stripping and the cross-chunk fragility, and keeps `done` from firing while working chrome is on screen. Enter emits `submitted`. It reports these as a single `onEvent(event)` callback; the timer is cleared on unmount/exit. Shell sessions (`kind: "terminal"`) only ever go `working`/`exited`.
- **Reduce (`lib/sessionStatus.ts`).** `reduceStatus(current, event, kind)` is a pure state machine — the single source of truth for transitions. `done → idle` ("seen") fires only on a `focused` event, which `App` emits when the user clicks a pane.
- **Store.** `applySessionEvent(workspaceId, sessionId, event)` runs the reducer and writes the result; status is ephemeral (not persisted). Each status event re-renders `App`, which reads every layout. `WorkspacePanel` is wrapped in `memo`, so the panel and its diff stay out of that: pass it only props that keep their identity (`App.redraws.test.tsx` counts the renders).
- **Render.** `StatusDot` (per pane) renders the five primary states; `WorkspaceAvatar` (collapsed Sidebar) shows only `done` and `working`. Colours: `working` green (`--pulse`, pulsing), `blocked` `--signal-amber` everywhere (dot, pane ring, badges, pills), and no other session status uses amber. Its dot is a *steady* diamond rather than a pulsing circle, so it differs from `working` by shape too (and stays distinct under `prefers-reduced-motion`, which stops the pulse), `done` sky, `idle` grey, `exited` red only for a non-zero exit code — a code-0 exit renders as a hollow grey dot, and an unknown code (the PTY reported `null`, e.g. a failed `child.wait()`) as a dashed hollow grey dot, never as a clean exit. The exit code is recorded on `Session.exitCode` (runtime-only, `undefined` when unknown) by `applySessionEvent(…, "exited", code)` from both the pane's `onExit` and `globalExitListener`, and cleared once the session leaves `exited`. `StatusDot`, `PaneExitedBar` and `statusDescription` agree on all three cases: clean (neutral), unknown (neutral, "code unknown"), non-zero (danger). The Sidebar collapses a workspace's sessions to one badge via `aggregateStatus(sessions)` with priority `blocked > working > done > idle` (exited ignored unless all exited), so a blocked session is never hidden behind a working one. `SessionPane` also rings the pane (amber for `blocked`, blue for `done`) so the waiting session stands out in a split; the attach-hover target uses a dashed `--primary` outline instead so it can't read as a status. Closing a `working` or `blocked` session goes through `useConfirmedPaneClose`; `lib/sessionStatus.ts`'s `closeConfirmCopy` gives each state its own title/description. A `done` session closes without a question, because it can be reopened. When the process has exited, `molecules/PaneExitedBar` shows "Process exited (code N) · Restart · Close" inline under the header (Restart = `resetSession`, Close = the pane's close action). The pane header shows no status word — the dot's tooltip (`statusDescription` in `lib/sessionStatus.ts`) explains the state, including that a `done` pane turns `idle` once focused. "Needs you" is the only wording for a blocked agent (`NEEDS_YOU` and `blockedSessionLabel` in `lib/blockedSessionLabel.ts`). The header pill is the one global signal, shown on every view and at every window width (count, or `Needs you · i/n` while the focused session is in the blocked queue; click = Attention Queue, Ctrl+Enter = `focusNextBlockedSession`). Each place then has one signal of its own: the Sidebar row badge (on the collapsed rail, the avatar badge), the session row or tab, the pane, and the row on Home. Outside the window there are the window title's `[Needs you]` and the tray. The Attention Queue is the full triage surface; SessionPane's inline permission card carries the same captured context into the pane. `SessionPane`'s own per-pane indicator is `molecules/StatusBadge` (not a bare `StatusDot`) — it layers the primary dot (wrapped in that tooltip) with two independent, always-optional modifiers: `atoms/BackgroundActivityBadge` (an activity icon, plus a count once more than one source is active, tooltip listing each by name — see "Background activity & scheduled modifiers" below for where `backgroundActivity` comes from) and `atoms/ScheduledBadge` (an alarm-clock icon, tooltip "Scheduled to resume", for `Session.scheduled`). Both modifiers use a neutral (`text-subtle-foreground`) tone deliberately, not a new saturated color, so they read as "additional info" rather than competing with the primary dot's status color or with `--signal-amber` (reserved for "a human must act") across every accent variant (default/`.dev`/`.themed`, and `.light` for Atelier Light) this app supports. `BackgroundActivityBadge` is suppressed while `status === "working"`, since the primary dot's own pulse already conveys "actively doing something"; `ScheduledBadge` has no such overlap with any primary status and is never suppressed.

### Deterministic status side-channel

`usePtySession` invokes the Tauri command `ensure_status_integration(agentId, host)` automatically before every `pty_start`, but only for `kind === "agent"` sessions (`Terminal` passes `agentSession: kind === "agent"`) — plain terminals and one-off script runs (`kind: "script"` panes) never trigger it. There is no manual per-agent setup step or Settings toggle. The Rust dispatcher (`commands::status_integration`) maps `agentId` to a `Family` enum whose variants carry the per-agent config as data (`Family::JsonHooks(&'static JsonHookConfig)` / `Family::JsPlugin(&'static JsPluginConfig)`) — adding an agent to an existing family (e.g. Codex below) is a new `const` config, not new match-arm logic:

- **`JsonHooks`** (Claude Code, Codex) — `commands::status_hooks::install` merges lifecycle hook entries into the harness's own hook-config file (`~/.claude/settings.json` for Claude, `~/.codex/hooks.json` for Codex — same JSON hook-array shape, just a different path and event names), local or over the remote host's equivalent path (injected lazily on first remote launch via the SSH launch script). Claude's hooks map `UserPromptSubmit → working`, `Stop → done`, `Notification(permission_prompt) → blocked`; Codex's map `Stop → done`, `PermissionRequest → blocked` (Codex event names are illustrative — wired to prove the family generalizes, not verified against a live Codex install). Each hook appends a `{ ts, event }` JSONL line to a per-session file whose path Atelier supplies via `ATELIER_STATUS_FILE` (local: child environment variable; remote: exported in the SSH launch script). A hook-config file that can't be parsed, isn't a JSON object or can't be read is left untouched and the install fails; for the first two `usePtySession` shows a toast with the parse error, and the session still starts without hook status. Writes go to a temp file beside the target, then a rename (`write_local_file` / `write_remote_file` in `commands::remote_file`), keeping the file's mode and following a symlinked file to its target.
- **`JsPlugin`** (OpenCode) — `commands::status_plugin_js::install` writes a small JS plugin file to `~/.config/opencode/plugins/atelier-status.js` (or the remote equivalent) that listens for OpenCode's own lifecycle events (`session.idle → done`, `permission.asked → blocked`) and appends the same `{ ts, event }` JSONL shape to `ATELIER_STATUS_FILE`.

Both families converge on the same per-session status file, so the watcher/poll pipeline below is agent-agnostic.

Atelier observes that file for changes:

```
Local:  notify watcher (commands/status_watch.rs) → status-event Tauri event → usePtySession.onEvent
Remote: 1 s SSH poll per host (commands/remote_watch.rs) → status-event Tauri event → usePtySession.onEvent
```

Both paths feed the same `onEvent → applySessionEvent → reduceStatus` pipeline already used by `classifyScreen`. If `ensure_status_integration` fails, `classifyScreen` becomes the full fallback transport for Claude only (`reclassify` in `usePtySession.ts`, driving `working`/`blocked`/`done`) — OpenCode (and any future non-Claude agent) never runs it, since it's tuned to Claude's exact TUI rendering.

When `ensure_status_integration` succeeds (the deterministic hook path), `classifyScreen` doesn't stop running — it steps down from primary transport to an always-on **backstop** (`reclassifyBackstop`), corroborating in one direction only:
- **Into/out of `blocked`.** Claude's Notification hook only fires for certain idle/background subtypes — an inline interactive Yes/No permission prompt never triggers it at all, and resolving one isn't a new turn either (no `UserPromptSubmit`/`Stop`), so hooks alone would leave a session stuck. The backstop reads the same live-blocked-form/prompt-shape classification and emits `blocked`/`started` for these hook-invisible transitions.
- **Toward `working`.** `Stop` fires when the root turn returns, but is blind to anything that outlives it — a dispatched subagent, a `run_in_background` shell, a background Workflow. `classifyScreen`'s spinner/interrupt-chrome/`"N shell(s)/local agent(s) still running"`/`"waiting for N background agent(s) to finish"` detection keeps reading `working` for as long as any of that is visibly still going, and the backstop corroborates toward `started` regardless of what the hook path last reported. A false `working` read here has no self-correction path (only hooks emit `done` for a deterministic session) — the corroboration branch refuses to trust one until at least one real byte has arrived from the live process, so it can never be pinned by a stale replayed screen at mount time.

It never declares `done` itself — that stays exclusively hook-owned for a deterministic session; a passive `classifyScreen` reading of `done` that isn't an exit-from-blocked is a no-op.

### Background activity & scheduled modifiers

`Session.backgroundActivity: BackgroundSource[]` (`"subagent" | "shell" | "workflow" | "monitor" | "watch"`) and `Session.scheduled: boolean` are a second, independent axis from primary status — a session can be `done`/`idle` and still have work outstanding underneath it (except a background `shell`, which keeps an agent session `working`; see below). Both fields are runtime-only (not persisted to the restore blueprint) and cleared on `"exited"`, so a session always starts a fresh app launch with no stale modifiers. `subagent` is a member of `BackgroundSource` for exhaustiveness but never actually toggles a badge — a Task-tool dispatch's completion (`SubagentStop`) only resolves the deferred-`done` replay in `statusEventCorrelation.ts`, it isn't surfaced to the UI.

- **`workflow` / `monitor` / `watch` / `scheduled` (hook-relay-detected).** These four piggyback on the same PreToolUse/PostToolUse hook relay that deterministic primary status uses (see above), rather than a separate mechanism: `status_hook_relay.rs`'s `build_status_lines` (PreToolUse) writes a `workflow_start`/`monitor_start`/`watch_start`/`scheduled_on` status-file line when a `Workflow`/`Monitor`/`Artifact(watch)`/`ScheduleWakeup` tool call is dispatched, and `build_post_tool_status_lines` (PostToolUse) writes the matching `workflow_done`/`watch_done`/`scheduled_off` line once the tool call completes (a `Monitor` watch has no "done" event at all — see below). The frontend's `statusEventCorrelation.ts` (`correlateStatusEvent`/`applyStatusEvent`, called only from the app-lifetime `globalStatusListener.ts`) tracks each as `PendingState`: `pendingWorkflows`/`pendingMonitor`/`pendingWatchUrls`/`pendingScheduled`. Dispatch is armed at PreToolUse (the "safe" direction — a denied call still arms it, since a `workflow`/`monitor`/`watch` badge or the `scheduled` indicator lighting up late for a call that turns out denied is harmless), while `workflow_done`/`watch_done`/`scheduled_off` resolve at PostToolUse specifically to avoid the "unsafe" direction (a denied `Workflow`/`unwatch`/`ScheduleWakeup(stop:true)` call clearing an indicator that's still genuinely active). `pendingWorkflows` and `pendingWatchUrls` are counted/keyed (not flags) so two concurrent Workflow runs, or two concurrent artifact watches on different URLs, don't have one's completion clear the badge for the other still in flight. `pendingMonitor` and `pendingScheduled` are plain flags: a Monitor watch has no completion signal at all (cleared only at the next turn boundary or session exit), while a `ScheduleWakeup` re-arm/disarm is inherently binary (one schedule per session, not several fungible ones). `applyStatusEvent`'s `fireIfToggled` helper fires `onBackgroundActivity`/`onScheduledChange` only when a field's presence actually crosses (count zero↔nonzero, or a flag's value changes), not on every raw event.
- **`shell` (process-tree-detected, not hook-based).** A session's PTY spawning a background shell (`&`, `nohup`, a detached process) has no hook to observe, so it's detected by polling the PTY's descendant process tree instead: `backgroundShellDetector.ts` runs a single shared 3s interval that batches every ready local `ptyId` into one `pty_background_children_batch` call (a local Tauri command) and fans the per-id result back out, and `remoteBackgroundShellDetector.ts` subscribes to a Rust-owned 1s-polling remote process-table query (`commands::remote_process_tree`) that shares the host's one status poll (`commands::remote_watch`), backing off to 5s if multiplexing breaks. Both feed the same `shellActivityTracker.ts` algorithm — a baseline settle window (5s) so an agent's own startup children aren't mistaken for a background shell, then a persistence filter (observation-count-based, tuned separately for each poll cadence) before reporting a present/absent transition — into `Session.backgroundActivity`'s `"shell"` entry via `setSessionBackgroundActivity`. Unlike the other sources, `shell` also holds the primary status of an agent session: a background shell outlives the turn that started it, so the turn's `done` waits. `applySessionEvent` keeps a `done` as `working` while `"shell"` is present and sets the runtime-only `Session.doneHeldByShell`. A shell that the detector sees after the `done` already landed (it lags the shell's start by a few seconds) turns a `done` or `idle` session back to `working` the same way. When the shell exits, `setSessionBackgroundActivity` replays the held `done`, so the notification and `unread` fire then. A new turn (`started`/`submitted`), a `blocked` prompt, or an exit drops the hold; a `focused` event keeps it.

Both mechanisms write into the same `Session.backgroundActivity`/`Session.scheduled` fields that `molecules/StatusBadge` renders (see "Render" above); the badge UI doesn't know or care which detection path lit a given source.

### Notifications

Status *transitions* (not just current state) are consumed by `useNotificationWatcher` (mounted once in `App`). It subscribes to `useWorkspaces`, runs `diffTransitions(prev.layouts, next.layouts)` — edge detection, so a re-fired `blocked` event never re-notifies — and for each session that entered `blocked`/`done`/`exited` calls `shouldNotify(...)` (`lib/notifications.ts`, pure). The decision is workspace- and focus-aware: it suppresses the workspace you're actively viewing, sends an in-app `sonner` toast when the window is focused (with a "Jump to" action that calls `lib/jumpAndFocusSession` — `jumpToSession` + `focusActivePane`, a no-op if the session is gone; `NotificationCenter` entries use the same helper, falling back to just opening the workspace), and an OS notification via `tauri-plugin-notification` when it isn't (configurable). All toggles (`blocked`, `done`, `exited`, toast, system, system-only-when-unfocused, sound) live in the local `useSettings.notifications` prefs; the optional sound is a Web Audio beep. Window focus is tracked through Tauri's `onFocusChanged`. When the turn started an automatic project check, the toast, system notification, sound and announcement of `done` wait for it and add "Check passed" or "Check failed". They are sent without a result when the check stops, cannot start or takes over 10 minutes, dropped when the pane or workspace is gone, and focus and mute count at the time they are sent. The notification center always records events at once, even when channels are muted; its bell badge and group counts coalesce unread **sessions** (`countUnread`), rows render a dot + word + pane label, and the bell itself announces nothing. Each transition is spoken once: by the toast's own live region when a toast shows, otherwise through `store/announcer.ts`, even when notifications are off (a muted workspace or session stays silent). A failed exit in the active workspace is left to the pane's own toast. `App` announces only a falling "needs you" count, down to "No sessions need you"; muted agents neither trigger it nor count in it, though the header pill counts them. The announcer joins messages less than 500 ms apart, so that the count does not replace the message of the exit or the close that caused it. `useNotificationPermission` exposes the OS permission state and a test-notification action in Settings.

This watcher only ever sees this machine's live panes — there is no cross-machine activity digest.

## Agent invocation

Agents are defined in `apps/desktop/src/lib/agents.ts`'s `AGENTS` map (`AgentId = "claude" | "opencode"`):

```ts
export const AGENTS: Record<AgentId, {
  label: string;
  command: string;
  args: string[];
  capabilities: AgentCapabilities;
}> = {
  claude: {
    label: "Claude Code",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "claude"],
    capabilities: { supportsModel: true, supportsPlanMode: true },
  },
  opencode: {
    label: "OpenCode",
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "opencode"],
    capabilities: { supportsModel: false, supportsPlanMode: false },
  },
};
```

**The agent is chosen per session pane.** Each agent-kind `Session` carries its own `agentId`, persisted in the restore blueprint. The workspace's `agentId` is only the default for new panes: the main click of the new-session split button (`molecules/NewSessionSplitButton.tsx`, in the session strip and the workspace toolbar), the `new-agent-session` shortcut and the empty-state "Start agent" button open the default agent. The split button's caret menu (an `AgentPicker` menu) and the command palette's "New <agent> session" actions (one per available agent) open another agent in the active workspace. Splitting an agent pane keeps the split pane's agent. Changing the workspace's "Default agent" (context menu) never re-routes existing panes. Everything per pane reads `sessionAgentId(session, ws.agentId)` (`lib/sessionAgent.ts`): the launch command (`resolveSessionCommand`), session resume flags, stats id (`statsSessionId`), status integration (`usePtySession` gets the pane's `agentId`), the Claude-only `CLAUDE_CONFIG_DIR` account, strip and attention-queue labels, and the session MRU. Blueprints saved before per-pane agents have no `agentId`: `load()` runs `assignPaneAgents(bp, ws.agentId)` so their agent panes inherit the workspace's agent, before the default can change.

`AGENTS` only carries launch/capability data; it has no say in status-integration family selection. That selection lives entirely in the Rust dispatcher (`commands::status_integration`), matched on the `agentId` string — see "Deterministic status side-channel" above.

On Windows the agent is hosted inside `pwsh` so PATH resolution finds `.cmd` shims. `portable-pty`'s `CommandBuilder` uses `CreateProcess` which doesn't search PATH for `.cmd` extensions directly.

On Linux and macOS (`lib/platform.ts`'s `isWindowsHost()` reads the webview user agent), local panes ignore the entry's `command`/`args` prefix and run the user's own login shell: `/bin/sh -c '<POSIX_OSC_PROLOGUE>; exec "${SHELL:-/bin/sh}" -l -i -c "$1"' sh '<agent line>'` for an agent, and the same without `-i -c "$1"` for a terminal pane. The login shell sources the user's rc files, so PATH entries such as nvm or `~/.local/bin` resolve as in a normal terminal. The agent line uses the remote path's POSIX quoting (`posixAgentLine`), and passing it as `$1` avoids a second level of quoting.

Each entry carries `capabilities` (which launch flags the CLI supports — `supportsModel`, `supportsPlanMode`). `buildLaunchArgs` in `agents.ts` gates `--model`/`--permission-mode plan` per agent using `capabilities`, and `components/molecules/LaunchControls.tsx` reads `capabilities.supportsPlanMode` to hide the Plan Mode toggle for agents that don't support it (OpenCode today). Every agent picker — `NewWorkspaceDialog`'s `AgentPicker`, `WorkspaceContextMenu`, and Settings' default-agent picker — iterates `Object.entries(AGENTS)` generically, so a new `AGENTS` entry needs no picker-side changes. Deterministic status detection is wired separately, entirely on the Rust side — see Deterministic status side-channel, above.

Every session reports Atelier as its terminal: `set_session_env` (`commands/pty.rs`) sets `TERM=xterm-256color`, `COLORTERM=truecolor`, `TERM_PROGRAM=atelier` and `TERM_PROGRAM_VERSION`, and drops the identity variables of a terminal Atelier was itself started from (`TMUX`, `KITTY_WINDOW_ID`, ...). Workspace and project variables are applied last, so they win. Over SSH, `TERM` travels with ssh's pty request and `remoteEnvExports` adds `COLORTERM` and `TERM_PROGRAM` to the script.

Remote sessions are launched over `ssh -t` with the script delivered on the ssh child's **stdin**, not in argv: `lib/agents.ts`'s `remoteBashScript` composes a fixed, secret-free remote command — `bash --norc -s` — so no env export, `cd` target, launch line or prompt is ever visible in `ps auxww`/`/proc/<pid>/cmdline` on the remote host. The wrapper bash reads no rc (`--norc`) because a plain `bash -s` fed from a PTY is interactive in bash's terms and sources `~/.bashrc` first — and Fedora/RHEL's `/etc/bashrc` sets `SHELL=/bin/bash` for interactive shells, which made every remote pane exec bash instead of the user's zsh. The script then hands off to the user's **interactive login shell** (`exec <login shell> -l -i`), resolved from the password database (`getent passwd "$(id -u)"`) rather than `$SHELL`, falling back to `$SHELL` then `/bin/sh` (macOS has no `getent`, and an unset `SHELL` would turn `exec $SHELL -l` into an `exec -l` no-op that leaves the pane sitting in the reader). That shell sources its rc file (e.g. `~/.zshrc`), where ssh-agent, PATH entries and keyring-backed secrets (the values `infisical-sync` exports, e.g. LiteLLM credentials) are registered — matching what a manual `ssh` session gets, instead of leaving git-over-SSH without an agent and agents without their credentials. The remote terminal pane ends with the same handoff (`remoteLoginShellHandoff`), so it lands in the same shell with the same rc.

### Launch controls

Agent sessions can carry `LaunchOptions` (model / plan mode / extra flags). The cascade is
global default (`settings.defaultLaunchOptions`) → per-project default (`project.launchDefaults`) →
per-workspace default (`workspace.launchDefaults`, local-only) → per-launch override (the "+"
split-button popover), each tier overriding the previous per-field via `resolveLaunchOptions`
(`resolveInheritedLaunchDefaults` composes the first three). The resolved options are stored
on the `Session` and appended to the `claude` invocation by `buildCommand` (local `pwsh -Command`
string on Windows, the login shell's `$1` line on Linux/macOS, and the remote base64 bash script). Default launch (no options) is byte-for-byte unchanged.

## Multi-root workspaces (v1)

A workspace can declare secondary root folders alongside its primary `folder` — for monorepo/microservice work spanning several directories (e.g. `frontend/`, `backend/`, `shared-proto/`) without forcing one pane per folder. No agent CLI supports multiple roots natively, so Atelier synthesizes a merged launch context itself rather than changing what `cwd` the agent process runs in.

- **Data model.** `Workspace.folders?: string[]` (`store/workspaces.ts`) is optional and local-only, same tier as `env`/`setup`/`run` — not synced to the backend. `folder` remains the single primary/launch folder, unchanged in meaning: OSC live-cwd tracking and the PTY's actual `cwd` still key off it alone. Multi-root behavior only activates when `folders` is present with length > 1; a lone secondary folder is stored but does not trigger context synthesis.
- **UI.** No creation flow currently offers secondary folders (the New workspace dialog opens a single folder); a workspace that already carries `folders` keeps working as described below.
- **Context synthesis.** `lib/multiRootContext.ts`'s `buildMultiRootContext(folder, folders)` reads each root's `CLAUDE.md` (via the `local_read_file` Rust command) and concatenates them, each section headed `## Context from <folder>`. A missing `CLAUDE.md` in any root is skipped silently. With `folders` empty/undefined it returns the primary folder's raw content alone (or `""`).
- **Wiring.** `lib/useMultiRootContext.ts` is a small hook (used by `WorkspacePaneLayer`) that fetches and caches the synthesized string whenever `folders.length > 1`, keyed by folder set. `lib/resolveSessionCommand.ts` passes it to `buildCommand` (`lib/agents.ts`) only when that gate holds; `buildCommand` prepends it ahead of the session's `initialPrompt` (never replacing it) via a new optional trailing `combinedContext` parameter. Launch mechanics are otherwise unchanged; the PTY's `cwd` stays the primary `folder`.

**Explicitly deferred (not implemented):**
- OSC live-cwd root-awareness — `osc.rs` is untouched; `liveCwd` still only reflects the primary folder.
- Remote/SSH multi-root — `ssh.rs` is untouched; `folders` only applies to local, single-host workspaces.

## Background and tray support

`apps/desktop/src-tauri/src/lib.rs` registers a system tray icon (`tray-icon` Cargo feature) with a "Show Atelier" / "Quit" menu, plus an `on_window_event` hook that intercepts every `CloseRequested` and calls `window.hide()` + `api.prevent_close()` instead of letting the window (and, since it's the only window, the process) close — so the X button always backgrounds the app rather than exiting it. The tray icon's left-click and its "Show Atelier" item both unminimize/show/focus the main window. Because hiding the window never terminates anything, agent processes and their PTYs keep running while the app is backgrounded — the "Agents are still running, quit anyway?" confirm dialog only applies to the tray's "Quit" item, the one path that actually exits: a Rust-side `app.emit("tray://quit-requested", ())` asks the frontend (`App.tsx`) to run that busy-check-and-confirm flow, then `getCurrentWindow().destroy()`s the window (which bypasses the hide-intercept, since `destroy()` doesn't fire `CloseRequested`) to actually exit.

**Attention-session tray/badge sync.** `apps/desktop/src/lib/useTraySync.ts` watches the workspace store's blocked and unread sessions (via `collectBlockedQueue` plus a same-file unread scan) and invokes the `update_tray_attention_state` command (`apps/desktop/src-tauri/src/commands/tray.rs`) with a summary of every session needing attention, skipped when the summary hasn't actually changed. That command rebuilds the tray menu (one item per attention session, above "Quit", capped at 10 with an "…and N more" indicator), badges the tray icon with a red dot, sets the tray tooltip, and updates the taskbar: `Window::set_overlay_icon` on Windows, `Window::set_badge_count` elsewhere. Clicking a session's menu item shows the main window and emits `tray://focus-session`, which `useTraySync` forwards to the store's `jumpToSession` (which also clears that session's unread flag).
