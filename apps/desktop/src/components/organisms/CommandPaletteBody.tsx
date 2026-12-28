import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Search,
  Settings,
  SquareTerminal,
  Bot,
  SplitSquareHorizontal,
  SplitSquareVertical,
  X,
  Undo2,
  CircleHelp,
  ArrowRightCircle,
  FolderKanban,
  FileText,
  Play,
  Pin,
  PinOff,
  Bell,
  BellOff,
  Download,
  Globe,
  LayoutDashboard,
  Activity,
  LayoutGrid,
  FolderPlus,
  GitCompare,
  GitMerge,
  Server,
  Zap,
  MessageSquareText,
  Plus,
} from "lucide-react";
import { EmptyState } from "@/components/atoms/EmptyState";
import { CommandPaletteWorkspaceItem, type WorkspaceItem } from "@/components/molecules/CommandPaletteWorkspaceItem";
import { CommandPaletteGhostItem } from "@/components/molecules/CommandPaletteGhostItem";
import { CommandPaletteActionItem } from "@/components/molecules/CommandPaletteActionItem";
import { CommandPaletteSectionHeader } from "@/components/molecules/CommandPaletteSectionHeader";
import { CommandPaletteOptionRow } from "@/components/molecules/CommandPaletteOptionRow";
import { CommandPaletteDivider } from "@/components/molecules/CommandPaletteDivider";
import { CommandPaletteMruItem, type MruItem } from "@/components/molecules/CommandPaletteMruItem";
import { CommandPaletteModeLegend } from "@/components/molecules/CommandPaletteModeLegend";
import { CommandPalettePreview, type CommandPreviewItem } from "@/components/molecules/CommandPalettePreview";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { useSessionMru } from "@/store/sessionMru";
import { useProjects } from "@/store/projects";
import { useSnippets, type Snippet } from "@/store/snippets";
import { useRecentFiles, type RecentFile } from "@/store/recentFiles";
import { useWorkspaceFileIndex } from "@/store/workspaceFileIndex";
import { NEEDS_YOU } from "@/lib/blockedSessionLabel";
import { reopenPane, startsNewConversation } from "@/lib/closePane";
import { formatRelativeTime } from "@/lib/time";
import { useClosedPanes } from "@/store/closedPanes";
import { fuzzyMatch } from "@/lib/fuzzyMatch";
import { matchesShortcut, shortcutHint } from "@/lib/shortcuts";
import { revealWorkspacePanelTab } from "@/lib/workspacePanelTab";
import { sessionKindLabel } from "@/lib/sessionKindIcon";
import { aggregateStatus, type SessionStatus } from "@/lib/sessionStatus";
import { collectLeaves } from "@/lib/paneTree";
import { useLiveLayouts } from "@/lib/useLiveLayouts";
import { commandPaletteSessions } from "@/lib/commandPaletteSessions";
import { fetchNpmScripts, fetchRunConfig, type NpmScriptsData, type RunConfig } from "@/lib/npmScripts";
import { buildScriptInvocation } from "@/lib/buildScriptInvocation";
import { resolveInheritedEnv } from "@/lib/resolveInheritedConfig";
import { confirmAndExportWorkspace } from "@/lib/exportWorkspace";
import type { ConfirmOptions } from "@/lib/useConfirm";
import { SETTINGS_TABS } from "@/lib/settingsTabs";
import { reopenSnapshot } from "@/lib/useRecentHistory";
import { AGENTS, type AgentId } from "@/lib/agents";
import { useAgentAvailability, availableAgentIds } from "@/store/agentAvailability";
import { PREFIX_MODES, type PrefixMode } from "@/lib/commandPalettePrefixModes";
import { ALL_PROJECTS, OPEN_AGENT_FIRST, snippetVariables, snippetsForProject } from "@/lib/snippets";
import { READING_BRANCH } from "@/lib/useSnippetRun";
import { plural } from "@/lib/machineList";
import { NEW_WORKSPACE_LABEL } from "@/lib/openFolderWorkspace";
import type { LucideIcon } from "lucide-react";

// Scoped to the workspace that fetched it, so a late response for a
// workspace the user has since switched away from can never render (or
// run) as if it belonged to the now-active one.
export type LoadedNpmScripts = { workspaceId: string; data: NpmScriptsData };

export type CommandPaletteBodyProps = {
  open: boolean;
  initialQuery?: string;
  onClose: () => void;
  onSelectSession: (workspaceId: string, sessionId: string) => void;
  onSelectWorkspace: (id: string) => void;
  onOpenDashboard: () => void;
  onOpenAttentionQueue: () => void;
  onOpenMachines: () => void;
  onOpenCompare: () => void;
  onFinishWorktree: () => void;
  onOpenUsage: () => void;
  onOpenSettings: (tab?: string) => void;
  onOpenProject?: (id: string) => void;
  onShowShortcuts: () => void;
  onNewWorkspace: () => void;
  sessionActionsEnabled: boolean;
  hasFocusedSession: boolean;
  activeWorkspace?: Workspace;
  onNewTerminalSession: () => void;
  onNewAgentSession: (agentId: AgentId) => void;
  onSplitHorizontal: () => void;
  onSplitVertical: () => void;
  onSplitHorizontalTerminal: () => void;
  onSplitVerticalTerminal: () => void;
  onCloseFocusedPane: () => void;
  onReorganizeLayout: () => void;
  canReorganizeLayout: boolean;
  blockedSessionCount: number;
  onGoToNextBlocked: () => void;
  showPreview?: boolean;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  npmScripts: LoadedNpmScripts | null;
  onNpmScriptsLoaded: (loaded: LoadedNpmScripts) => void;
  runConfig: RunConfig | null;
  onRunConfigLoaded: (config: RunConfig) => void;
  /** Names the agent a snippet goes to; undefined when no agent is in front. */
  snippetTarget: string | undefined;
  readingBranch: boolean;
  onChooseSnippet: (snippet: Snippet) => void;
  onNewSnippet: () => void;
};

type GhostItem = { kind: "ghost"; id: string; name: string; folder: string; remoteHost?: string; agentId: string; projectId?: string };
type ActionItem = { kind: "action"; id: string; label: string; detail?: string; hint: string; icon: LucideIcon; onSelect: () => void; snippet?: Snippet };
type Item = WorkspaceItem | GhostItem | ActionItem | MruItem;

const MRU_VISIBLE_LIMIT = 8;

// Caps rendered file-open results — the palette list isn't virtualized, and
// a broad query against a large repo's full file index (unlike every other
// section here, which is naturally small) can otherwise score-and-render
// tens of thousands of rows per keystroke.
const FILE_RESULTS_LIMIT = 50;

const EMPTY_RECENT_FILES: RecentFile[] = [];

// At most ties the weakest possible single-character fuzzy name/folder match
// (which scores 1 point with no bonuses) — never higher — so a status keyword
// like "blocked" can't outrank a genuine multi-character name match.
const STATUS_MATCH_SCORE = 1;

// Exact-prefix rather than fuzzy: the status vocabulary (blocked/working/done/
// idle/exited) is short enough that a fuzzy subsequence match (e.g. "d" or
// "de") would false-positive against nearly every status.
function statusPrefixMatch(status: SessionStatus, query: string): boolean {
  const q = query.trim().toLowerCase();
  return q.length > 0 && (status.startsWith(q) || (status === "blocked" && NEEDS_YOU.toLowerCase().startsWith(q)));
}

// Cumulative start index of each group within the flat keyboard-nav space,
// derived from group sizes so adding/removing a group can't desync the
// per-item `data-index` values from `activeIndex`.
function groupOffsets(sizes: number[]): number[] {
  const offsets: number[] = [];
  let total = 0;
  for (const size of sizes) {
    offsets.push(total);
    total += size;
  }
  return offsets;
}

// Pure fuzzy-scoring of `items` against one or more matcher functions —
// returns each item's best score, the per-matcher scores (so callers can
// combine a subset of them for a different purpose, e.g. cross-group
// ranking), and the first matcher's matched-character indices — without
// mutating anything, so callers decide how (and whether) to record them.
function scoreByMatchers<T>(
  items: T[],
  matchers: ((item: T) => ReturnType<typeof fuzzyMatch>)[],
): { item: T; score: number; matchScores: (number | null)[]; nameMatchIndices: number[] }[] {
  return items
    .map((item) => {
      const matches = matchers.map((matcher) => matcher(item));
      if (matches.every((m) => !m)) return null;
      const matchScores = matches.map((m) => m?.score ?? null);
      const score = Math.max(...matchScores.map((s) => s ?? 0));
      return { item, score, matchScores, nameMatchIndices: matches[0]?.indices ?? [] };
    })
    .filter((x): x is { item: T; score: number; matchScores: (number | null)[]; nameMatchIndices: number[] } => x !== null);
}

export function CommandPaletteBody({
  open,
  initialQuery,
  onClose,
  onSelectSession,
  onSelectWorkspace,
  onOpenDashboard,
  onOpenAttentionQueue,
  onOpenMachines,
  onOpenCompare,
  onFinishWorktree,
  onOpenUsage,
  onOpenSettings,
  onOpenProject,
  onShowShortcuts,
  onNewWorkspace,
  sessionActionsEnabled,
  hasFocusedSession,
  activeWorkspace,
  onNewTerminalSession,
  onNewAgentSession,
  onSplitHorizontal,
  onSplitVertical,
  onSplitHorizontalTerminal,
  onSplitVerticalTerminal,
  onCloseFocusedPane,
  onReorganizeLayout,
  canReorganizeLayout,
  blockedSessionCount,
  onGoToNextBlocked,
  showPreview = false,
  confirm,
  npmScripts,
  onNpmScriptsLoaded,
  runConfig,
  onRunConfigLoaded,
  snippetTarget,
  readingBranch,
  onChooseSnippet,
  onNewSnippet,
}: CommandPaletteBodyProps) {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const layouts = useLiveLayouts();
  const history = useWorkspaces((s) => s.history);
  const create = useWorkspaces((s) => s.create);
  const openWorkspace = useWorkspaces((s) => s.open);
  const togglePin = useWorkspaces((s) => s.togglePin);
  const toggleMute = useWorkspaces((s) => s.toggleMute);
  const agentAvailability = useAgentAvailability((s) => s.availability);
  const runScript = useWorkspaces((s) => s.runScript);
  const openFile = useWorkspaces((s) => s.openFile);
  const openPreviewPane = useWorkspaces((s) => s.openPreviewPane);
  const closedPanes = useClosedPanes((s) => s.panes);
  const mruEntries = useSessionMru((s) => s.entries);
  const projects = useProjects((s) => s.projects);
  const snippets = useSnippets((s) => s.snippets);
  // Stable fallback reference — `?? []` would otherwise allocate a new empty
  // array on every render for a workspace with no recent files, undermining
  // the fileCandidates memoization below (which depends on this value).
  const recentFiles = useRecentFiles((s) => (activeWorkspace ? s.files[activeWorkspace.id] : undefined)) ?? EMPTY_RECENT_FILES;
  const fileIndexEntry = useWorkspaceFileIndex((s) => (activeWorkspace ? s.entries[activeWorkspace.id] : undefined));
  const loadWorkspaceFiles = useWorkspaceFileIndex((s) => s.load);

  const [query, setQuery] = useState(initialQuery ?? "");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // A stationary cursor resting over the list must not steal activeIndex when
  // the row under it changes from a re-render or scroll (e.g. keyboard nav,
  // typing narrowing the results). Hover-driven selection stays suppressed
  // until an actual mousemove is observed, and gets re-suppressed on every
  // keyboard nav / query change / open so the next hover-only reshuffle is
  // ignored too.
  const hoverEnabledRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    function onMouseMove() {
      hoverEnabledRef.current = true;
    }
    window.addEventListener("mousemove", onMouseMove);
    return () => window.removeEventListener("mousemove", onMouseMove);
  }, [open]);

  function handleHover(i: number) {
    if (!hoverEnabledRef.current) return;
    setActiveIndex(i);
  }

  useEffect(() => {
    if (open) {
      setQuery(initialQuery ?? "");
      setActiveIndex(0);
      hoverEnabledRef.current = false;
      requestAnimationFrame(() => inputRef.current?.focus());
    }
    // initialQuery is only meant to seed the query the moment the palette
    // opens (e.g. Ctrl+P dropping straight into files mode) — it must not
    // fight the user's own typing on every re-render while it stays open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
    hoverEnabledRef.current = false;
  }, [query]);

  useEffect(() => {
    const item = listRef.current?.querySelector(`[data-index="${activeIndex}"]`) as HTMLElement | undefined;
    item?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  // Raycast-style prefix: the first non-space character of the query
  // switches the palette into a single-category mode using the text after it.
  // "/" is only treated as the files prefix while a workspace is active (the
  // only time there's anything for it to show) — otherwise a remote
  // workspace's POSIX folder search (e.g. typing "/home" to filter by path)
  // would get silently hijacked into an always-empty Files mode.
  const trimmedQuery = query.trim();
  const prefixChar = trimmedQuery[0];
  const prefixMode: PrefixMode = !trimmedQuery
    ? null
    : prefixChar === "/" && !activeWorkspace
    ? null
    : PREFIX_MODES[prefixChar] ?? null;
  const rest = prefixMode ? trimmedQuery.slice(1).trimStart() : query;
  const effectiveQuery = prefixMode ? rest : query;
  const showDefault = prefixMode === null;

  // Lazily loads the active workspace's npm scripts (and, for local
  // workspaces, the OS run-config needed to invoke them) the first time the
  // `!` scripts mode is entered for that workspace — cached per workspace id
  // so switching back to a previously-loaded workspace doesn't refetch, and
  // gated on the scripts mode itself so opening the palette never pays an
  // IPC round-trip (an ssh one, for remote workspaces) the user didn't ask for.
  useEffect(() => {
    if (!open || !activeWorkspace || prefixMode !== "scripts") return;
    if (npmScripts?.workspaceId === activeWorkspace.id) return;
    const workspaceId = activeWorkspace.id;
    fetchNpmScripts(activeWorkspace.folder, activeWorkspace.remoteHost)
      .then((data) => onNpmScriptsLoaded({ workspaceId, data }))
      .catch(() => onNpmScriptsLoaded({ workspaceId, data: { package_manager: "npm", scripts: [] } }));
    if (!activeWorkspace.remoteHost) {
      fetchRunConfig().then(onRunConfigLoaded).catch(() => {});
    }
  }, [open, activeWorkspace, prefixMode, npmScripts, onNpmScriptsLoaded, onRunConfigLoaded]);

  // Lazily loads the active workspace's full file list (git-tracked +
  // untracked, excluding ignored) the first time the "/" files mode is
  // entered for that workspace — cached (and invalidated on git changes) by
  // useWorkspaceFileIndex, so this is a no-op once it's already loaded.
  // `fileIndexEntry` is in the deps (not just `open`/`prefixMode`) so a
  // git-changed invalidation while the palette is still open in files mode —
  // which clears the entry but changes none of the other deps — reloads
  // instead of leaving the list empty until the palette is reopened.
  useEffect(() => {
    if (!open || !activeWorkspace || prefixMode !== "files") return;
    loadWorkspaceFiles(activeWorkspace.id, activeWorkspace.folder, activeWorkspace.remoteHost);
  }, [open, activeWorkspace, prefixMode, loadWorkspaceFiles, fileIndexEntry]);

  const liveIds = new Set(workspaces.map((w) => w.id));

  const sessions = useMemo(
    () => commandPaletteSessions(workspaces, layouts, mruEntries),
    [workspaces, layouts, mruEntries],
  );
  const workspaceStatus = useMemo(
    () =>
      new Map(
        workspaces.map((w) => [w.id, aggregateStatus(collectLeaves(layouts[w.id]?.root ?? null).map((l) => l.session))]),
      ),
    [workspaces, layouts],
  );

  const nameMatchIndices = new Map<string, number[]>();

  // Scores `items` by a single label, converts each to an ActionItem via
  // `toAction`, and records its highlight indices — the shared shape behind
  // every action-shaped section (projects, files, scripts, settings/workspace
  // actions, plain actions) so that plumbing lives in exactly one place.
  function buildScoredActions<T>(items: T[], getLabel: (item: T) => string, toAction: (item: T) => ActionItem): ActionItem[] {
    return scoreByMatchers(items, [(item) => fuzzyMatch(getLabel(item), effectiveQuery)])
      .sort((a, b) => b.score - a.score)
      .map(({ item, nameMatchIndices: matchIndices }) => {
        const action = toAction(item);
        nameMatchIndices.set(`action:${action.id}`, matchIndices);
        return action;
      });
  }

  // An empty query shows the recently focused sessions only. A query searches
  // every session — fuzzy-matched against the session name and workspace name,
  // and status-prefix-matched against the live session status (so typing
  // "needs you" or "blocked" finds whatever needs you).
  // Gated on `showDefault` like every other mixed-view section — a "/"/"!"/etc.
  // prefix mode isolates its own category and hides sessions entirely.
  const searching = effectiveQuery.trim() !== "";
  const mruScored = showDefault
    ? scoreByMatchers(
        sessions
          .filter((s) => searching || s.timestamp !== undefined)
          .map((s) => ({ ...s, name: s.sessionName ?? sessionKindLabel(s.sessionKind) })),
        [
          (e) => fuzzyMatch(e.name, effectiveQuery),
          (e) => fuzzyMatch(e.workspaceName, effectiveQuery),
          (e) => (e.status && statusPrefixMatch(e.status, effectiveQuery) ? { score: STATUS_MATCH_SCORE, indices: [] } : null),
          (e) => (e.searchAlias ? fuzzyMatch(e.searchAlias, effectiveQuery) : null),
        ],
      )
    : [];
  // Cross-group ranking deliberately excludes the workspace-name matcher
  // (index 1): it scores identically to the workspace group's own name match
  // on the same query, so including it would always tie — and a tie hands
  // the win to MRU, meaning a session would always out-rank the exact
  // workspace it belongs to. Only a session's own name or status should be
  // able to win that contest — and since that same `rank` also drives the
  // group's own sort order (not just its `score`, which still includes the
  // workspace-name matcher), the row that wins the cross-group comparison is
  // guaranteed to be the row actually rendered at index 0.
  const mruRanked = mruScored
    .map((s) => ({ ...s, rank: Math.max(...[0, 2, 3].map((i) => s.matchScores[i] ?? -Infinity)) }))
    .sort((a, b) => b.rank - a.rank || b.score - a.score || (b.item.timestamp ?? 0) - (a.item.timestamp ?? 0));
  const mruTopScore = mruRanked.length > 0 ? mruRanked[0].rank : -Infinity;
  const mruItems: Item[] = mruRanked
    .slice(0, searching ? undefined : MRU_VISIBLE_LIMIT)
    .map(({ item: e, nameMatchIndices: indices }) => {
      nameMatchIndices.set(`mru:${e.workspaceId}:${e.sessionId}`, indices);
      return {
        kind: "mru",
        id: `${e.workspaceId}:${e.sessionId}`,
        workspaceId: e.workspaceId,
        sessionId: e.sessionId,
        workspaceName: e.workspaceName,
        sessionKind: e.sessionKind,
        sessionName: e.sessionName,
        status: e.status,
        exitCode: e.exitCode,
        timestamp: e.timestamp,
      };
    });

  // Sort active workspaces by fuzzy-match score, tiebreaking on
  // most-recently-opened using history order (or plain recency when the
  // query is empty and every score ties at 0).
  const historyOrder = new Map(history.map((h, i) => [h.id, i]));
  const wsScored = showDefault
    ? scoreByMatchers(workspaces, [(w) => fuzzyMatch(w.name, effectiveQuery), (w) => fuzzyMatch(w.folder, effectiveQuery)])
        .sort((a, b) => b.score - a.score || (historyOrder.get(a.item.id) ?? Infinity) - (historyOrder.get(b.item.id) ?? Infinity))
    : [];
  const wsTopScore = wsScored.length > 0 ? wsScored[0].score : -Infinity;
  const wsItems: Item[] = wsScored.map(({ item: w, nameMatchIndices: indices }) => {
    nameMatchIndices.set(`ws:${w.id}`, indices);
    return {
      kind: "workspace",
      id: w.id,
      type: w.type,
      name: w.name,
      folder: w.folder,
      remoteHost: w.remoteHost,
      status: workspaceStatus.get(w.id) ?? "idle",
    };
  });

  // Recent sessions normally lead (matching the empty-query "MRU first" UX).
  // Once a query narrows things down, the group with the stronger match
  // leads — but the comparison is deliberately asymmetric: mruTopScore is a
  // session's own name/status rank (workspace-name matches don't count, see
  // above), while wsTopScore is the workspace's full name/folder score. A
  // session found only via its workspace's name should never outrank that
  // exact workspace.
  const mruFirst = !searching || mruTopScore >= wsTopScore;

  // Ghost items: workbench history entries not currently in workspaces
  const ghostItems: Item[] = showDefault
    ? scoreByMatchers(
        history.filter((h) => !liveIds.has(h.id)),
        [(h) => fuzzyMatch(h.name, effectiveQuery), (h) => fuzzyMatch(h.folder, effectiveQuery)],
      )
        .sort((a, b) => b.score - a.score)
        .map(({ item: h, nameMatchIndices: indices }) => {
          nameMatchIndices.set(`ghost:${h.id}`, indices);
          return {
            kind: "ghost",
            id: h.id,
            name: h.name,
            folder: h.folder,
            remoteHost: h.remoteHost,
            agentId: h.agentId,
            projectId: h.projectId,
          };
        })
    : [];

  const mkAction = (id: string, label: string, hint: string, icon: LucideIcon, fn: () => void): ActionItem => ({
    kind: "action",
    id,
    label,
    hint,
    icon,
    onSelect: () => { onClose(); fn(); },
  });

  const projectItems: Item[] = onOpenProject && (showDefault || prefixMode === "projects")
    ? buildScoredActions(projects, (p) => p.name, (p) =>
        mkAction(`project-${p.id}`, p.name, p.host ?? "local", FolderKanban, () => onOpenProject(p.id)),
      )
    : [];

  // Path relative to the workspace folder — recents only carry an absolute
  // path, so it's derived the same way for every candidate regardless of
  // source (index entry or recent file).
  function relativeToFolder(path: string, folder: string): string {
    return path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path;
  }

  type FileCandidate = { name: string; path: string; rel: string };

  // Recents lead on an empty query (fast access to what you just touched);
  // once there's a query, search the full cached file index instead, merged
  // with recents (by absolute path) so a same-path hit doesn't render twice.
  // Memoized so a re-render that doesn't touch these deps (e.g. hovering a
  // row, which only moves activeIndex) doesn't rebuild the merged map —
  // the underlying index can be tens of thousands of entries.
  const fileCandidates: FileCandidate[] = useMemo(() => {
    if (!activeWorkspace) return [];
    const folder = activeWorkspace.folder;
    if (!effectiveQuery.trim()) {
      return recentFiles.map((f) => ({ ...f, rel: relativeToFolder(f.path, folder) }));
    }
    const byPath = new Map<string, FileCandidate>();
    for (const rel of fileIndexEntry?.files ?? []) {
      byPath.set(`${folder}/${rel}`, { name: rel.split("/").pop() ?? rel, path: `${folder}/${rel}`, rel });
    }
    for (const f of recentFiles) byPath.set(f.path, { ...f, rel: relativeToFolder(f.path, folder) });
    return Array.from(byPath.values());
  }, [activeWorkspace, effectiveQuery, fileIndexEntry, recentFiles]);

  // Scored against both the basename and the full relative path (so a
  // directory-fragment query like "store/work" can find a file a
  // basename-only match would miss), then capped *before* building
  // ActionItems/highlight indices for it — the palette list isn't
  // virtualized, so a broad query against a large index would otherwise
  // score-and-render every match.
  // Memoized so a re-render that changes neither (an agent status event, the
  // close animation) doesn't score the whole index again.
  const scoredFiles = useMemo(
    () => prefixMode === "files"
      ? scoreByMatchers(fileCandidates, [
          (f) => fuzzyMatch(f.name, effectiveQuery),
          (f) => fuzzyMatch(f.rel, effectiveQuery),
        ])
          .sort((a, b) => b.score - a.score)
          .slice(0, FILE_RESULTS_LIMIT)
      : [],
    [prefixMode, fileCandidates, effectiveQuery],
  );
  const fileItems: Item[] = activeWorkspace
    ? scoredFiles.map(({ item: f, nameMatchIndices: indices }) => {
          const dir = f.rel.includes("/") ? f.rel.slice(0, f.rel.lastIndexOf("/")) : "";
          const action = mkAction(`file-${f.path}`, f.name, dir, FileText, () => openFile(activeWorkspace.id, { name: f.name, path: f.path }));
          nameMatchIndices.set(`action:${action.id}`, indices);
          return action;
        })
    : [];

  const scriptItems: Item[] = prefixMode === "scripts" && activeWorkspace && npmScripts?.workspaceId === activeWorkspace.id
    ? buildScoredActions(npmScripts.data.scripts, (s) => s.name, (s) =>
        mkAction(`script-${s.name}`, s.name, "", Play, () => {
          const spec = buildScriptInvocation(s.name, `${npmScripts.data.package_manager} run ${s.name}`, {
            remoteHost: activeWorkspace.remoteHost,
            folder: activeWorkspace.folder,
            runConfig,
            env: resolveInheritedEnv(projects.find((p) => p.id === activeWorkspace.projectId)?.env, activeWorkspace.env),
          });
          if (spec) runScript(activeWorkspace.id, spec);
        }),
      )
    : [];

  // Equal matches, and an empty query, keep the order given: most recently used first.
  const toSnippetItems = (list: Snippet[]): ActionItem[] =>
    buildScoredActions(list, (s) => s.name, (snippet) => {
      const count = snippetVariables(snippet.text).length;
      return {
        kind: "action",
        id: `snippet-${snippet.id}`,
        label: snippet.name,
        detail: count > 0 ? plural(count, "variable") : undefined,
        hint: "",
        icon: MessageSquareText,
        // The palette closes once the snippet is inserted, or needs an answer.
        onSelect: () => onChooseSnippet(snippet),
        snippet,
      };
    });

  const offeredSnippets = showDefault || prefixMode === "snippets"
    ? snippetsForProject(snippets, projects, activeWorkspace?.projectId)
    : { own: [], shared: [] };
  const ownSnippetItems = toSnippetItems(offeredSnippets.own);
  const sharedSnippetItems = toSnippetItems(offeredSnippets.shared);

  const snippetActions: ActionItem[] = [
    mkAction("new-snippet", "New snippet…", "", Plus, onNewSnippet),
    mkAction("manage-snippets", "Manage snippets", "", Settings, () => onOpenSettings("snippets")),
  ];

  const goToNextBlockedAction = mkAction(
    "go-to-next-blocked",
    "Go to next agent that needs you",
    shortcutHint("next-blocked"),
    ArrowRightCircle,
    onGoToNextBlocked,
  );

  const openAttentionQueueAction = mkAction(
    "open-attention-queue",
    "Open Attention Queue",
    shortcutHint("attention-queue"),
    Zap,
    onOpenAttentionQueue,
  );

  // Only reachable while there's an active workspace — pin/mute/export and the
  // preview pane all act on a specific workspace, unlike the other global
  // actions below. Rename is deliberately not offered here: it's the only
  // action needing free-text input, and window.prompt isn't implemented in
  // Tauri's WebKit-based webviews — the existing sidebar-row inline rename
  // stays the one way to rename a workspace.
  const workspaceActions: ActionItem[] = activeWorkspace
    ? [
        mkAction(
          "toggle-pin",
          activeWorkspace.pinned ? "Unpin workspace" : "Pin workspace",
          "",
          activeWorkspace.pinned ? PinOff : Pin,
          () => void togglePin(activeWorkspace.id),
        ),
        mkAction(
          "toggle-mute",
          activeWorkspace.muted ? "Unmute notifications" : "Mute notifications",
          "",
          activeWorkspace.muted ? Bell : BellOff,
          () => void toggleMute(activeWorkspace.id),
        ),
        mkAction("export-workspace", "Export workspace…", "", Download, () => void confirmAndExportWorkspace(activeWorkspace, confirm)),
        mkAction("open-preview-pane", "Open browser pane", "", Globe, () => {
          revealWorkspacePanelTab(activeWorkspace.id, "preview");
          openPreviewPane(activeWorkspace.id);
        }),
        mkAction("finish-worktree", "Finish this worktree", "", GitMerge, onFinishWorktree),
      ]
    : [];

  const defaultAgentId = activeWorkspace?.agentId;
  const newAgentSessionIds = availableAgentIds(agentAvailability).sort(
    (a, b) => Number(b === defaultAgentId) - Number(a === defaultAgentId),
  );

  const settingsActions: ActionItem[] = SETTINGS_TABS.map((tab) =>
    mkAction(`settings-${tab.id}`, `Settings: ${tab.label}`, "", tab.icon, () => onOpenSettings(tab.id)),
  );

  const reopenActions: ActionItem[] = closedPanes.map((closed) => {
    const workspace = workspaces.find((w) => w.id === closed.workspaceId);
    const detail = [
      workspace?.remoteHost ? `${workspace.name} on ${workspace.remoteHost}` : workspace?.name,
      closed.agentId && AGENTS[closed.agentId]?.label,
      startsNewConversation(closed) && "new conversation",
    ].filter(Boolean).join(", ");
    return {
      ...mkAction(`reopen-${closed.id}`, `Reopen ${closed.label}`, `closed ${formatRelativeTime(closed.closedAt)}`, Undo2, () => void reopenPane(closed.id)),
      detail,
    };
  });

  const allActions: ActionItem[] = [
    mkAction("settings", "Open Settings", shortcutHint("settings"), Settings, onOpenSettings),
    mkAction("dashboard", "Home", shortcutHint("dashboard"), LayoutDashboard, onOpenDashboard),
    ...(blockedSessionCount > 0 ? [] : [openAttentionQueueAction]),
    mkAction("machines", "Machines", "", Server, onOpenMachines),
    mkAction("compare", "Compare workspaces", "", GitCompare, onOpenCompare),
    mkAction("usage", "Usage", "", Activity, onOpenUsage),
    mkAction("new-workspace-dialog", NEW_WORKSPACE_LABEL, "", FolderPlus, onNewWorkspace),
    ...(sessionActionsEnabled
      ? [
          mkAction("new-terminal", "New terminal", shortcutHint("new-terminal-session"), SquareTerminal, onNewTerminalSession),
          ...newAgentSessionIds.map((id) =>
            mkAction(
              `new-agent-session-${id}`,
              `New ${AGENTS[id].label} session`,
              id === activeWorkspace?.agentId ? shortcutHint("new-agent-session") : "",
              Bot,
              () => onNewAgentSession(id),
            ),
          ),
        ]
      : []),
    ...(sessionActionsEnabled && hasFocusedSession
      ? [
          mkAction("split-horizontal", "Split pane right", shortcutHint("split-right"), SplitSquareHorizontal, onSplitHorizontal),
          mkAction("split-vertical", "Split pane down", shortcutHint("split-down"), SplitSquareVertical, onSplitVertical),
          mkAction("split-horizontal-terminal", "Split pane right as terminal", "", SplitSquareHorizontal, onSplitHorizontalTerminal),
          mkAction("split-vertical-terminal", "Split pane down as terminal", "", SplitSquareVertical, onSplitVerticalTerminal),
          mkAction("close-pane", "Close pane", shortcutHint("close-pane"), X, onCloseFocusedPane),
        ]
      : []),
    ...(sessionActionsEnabled && canReorganizeLayout
      ? [mkAction("reorganize-layout", "Reorganize panes", "", LayoutGrid, onReorganizeLayout)]
      : []),
    ...reopenActions,
    mkAction("shortcuts", "Show Keyboard Shortcuts", shortcutHint("show-shortcuts"), CircleHelp, onShowShortcuts),
    ...workspaceActions,
    ...snippetActions,
    ...settingsActions,
    // Ranked first among actions whenever something needs you (see needsYouItems
    // below) — otherwise it's just another action, appended last.
    ...(blockedSessionCount > 0 ? [] : [goToNextBlockedAction]),
  ];
  const actionItems: Item[] = showDefault || prefixMode === "actions"
    ? buildScoredActions(allActions, (a) => a.label, (a) => a)
    : prefixMode === "snippets" ? snippetActions : [];

  const needsYouItems: Item[] = (showDefault || prefixMode === "actions") && blockedSessionCount > 0
    ? buildScoredActions([openAttentionQueueAction, goToNextBlockedAction], (a) => a.label, (a) => a)
    : [];

  // Recreates a deleted workspace from its history entry before opening it —
  // shared by both places a ghost item can be activated (Enter on the
  // selected row, clicking a ghost row directly).
  async function openGhost(ghost: GhostItem) {
    try {
      const knownProjectIds = new Set(projects.map((p) => p.id));
      const id = await reopenSnapshot(
        { name: ghost.name, folder: ghost.folder, agentId: ghost.agentId as AgentId, remoteHost: ghost.remoteHost, projectId: ghost.projectId },
        knownProjectIds,
        create,
      );
      openWorkspace(id);
      onClose();
    } catch (err) {
      console.error("Could not reopen workspace from history", err);
      toast.error("Couldn't reopen that workspace");
    }
  }

  type Section = {
    key: string;
    header: string | null;
    items: Item[];
    renderItem: (item: Item, index: number, isActive: boolean) => React.ReactNode;
  };

  const renderMru = (item: Item, i: number, isActive: boolean) => {
    const mru = item as MruItem;
    return (
      <CommandPaletteMruItem
        item={mru}
        isActive={isActive}
        matchIndices={nameMatchIndices.get(`mru:${mru.workspaceId}:${mru.sessionId}`) ?? []}
        onActivate={() => onSelectSession(mru.workspaceId, mru.sessionId)}
        onHover={() => handleHover(i)}
      />
    );
  };
  const renderWs = (item: Item, i: number, isActive: boolean) => {
    const ws = item as WorkspaceItem;
    return (
      <CommandPaletteWorkspaceItem
        item={ws}
        isActive={isActive}
        matchIndices={nameMatchIndices.get(`ws:${ws.id}`) ?? []}
        onActivate={() => { onSelectWorkspace(ws.id); onClose(); }}
        onHover={() => handleHover(i)}
      />
    );
  };
  const renderGhost = (item: Item, i: number, isActive: boolean) => {
    const ghost = item as GhostItem;
    return (
      <CommandPaletteGhostItem
        item={ghost}
        isActive={isActive}
        matchIndices={nameMatchIndices.get(`ghost:${ghost.id}`) ?? []}
        onActivate={() => void openGhost(ghost)}
        onHover={() => handleHover(i)}
      />
    );
  };
  const renderAction = (item: Item, i: number, isActive: boolean) => {
    const act = item as ActionItem;
    return (
      <CommandPaletteActionItem
        item={act}
        isActive={isActive}
        matchIndices={nameMatchIndices.get(`action:${act.id}`) ?? []}
        onHover={() => handleHover(i)}
      />
    );
  };

  // Section order follows mruFirst so the flat keyboard-nav space (and its
  // Enter target) always matches what's rendered first on screen.
  const mruSection: Section = { key: "mru", header: searching ? "Sessions" : "Recent sessions", items: mruItems, renderItem: renderMru };
  const wsSection: Section = { key: "workspaces", header: "Workspaces", items: wsItems, renderItem: renderWs };
  const actionsSection: Section = { key: "actions", header: "Actions", items: actionItems, renderItem: renderAction };
  const snippetSections: Section[] = showDefault
    ? [{ key: "snippets", header: "Snippets", items: [...ownSnippetItems, ...sharedSnippetItems], renderItem: renderAction }]
    : [
        {
          key: "own-snippets",
          header: projects.find((p) => p.id === activeWorkspace?.projectId)?.name ?? null,
          items: ownSnippetItems,
          renderItem: renderAction,
        },
        { key: "shared-snippets", header: ALL_PROJECTS, items: sharedSnippetItems, renderItem: renderAction },
      ];
  const sections: Section[] = [
    { key: "needs-you", header: NEEDS_YOU, items: needsYouItems, renderItem: renderAction },
    ...(mruFirst ? [mruSection, wsSection] : [wsSection, mruSection]),
    { key: "projects", header: "Projects", items: projectItems, renderItem: renderAction },
    { key: "ghost", header: "Recent", items: ghostItems, renderItem: renderGhost },
    { key: "files", header: "Files", items: fileItems, renderItem: renderAction },
    { key: "scripts", header: "Scripts", items: scriptItems, renderItem: renderAction },
    ...(showDefault ? [actionsSection, ...snippetSections] : [...snippetSections, actionsSection]),
  ];

  const items: Item[] = sections.flatMap((s) => s.items);
  const selected = items.length > 0 ? Math.min(activeIndex, items.length - 1) : -1;
  const offsets = groupOffsets(sections.map((s) => s.items.length));
  const selectedItem = selected >= 0 ? items[selected] : undefined;
  const previewItem: CommandPreviewItem | undefined = selectedItem
    ? selectedItem.kind === "workspace"
      ? { kind: "workspace", name: selectedItem.name, folder: selectedItem.folder, remoteHost: selectedItem.remoteHost, status: selectedItem.status }
      : selectedItem.kind === "mru"
        ? { kind: "mru", workspaceName: selectedItem.workspaceName, sessionName: selectedItem.sessionName, sessionKind: selectedItem.sessionKind, sessionId: selectedItem.sessionId, workspaceId: selectedItem.workspaceId }
        : selectedItem.kind === "ghost"
          ? { kind: "ghost", name: selectedItem.name, folder: selectedItem.folder, remoteHost: selectedItem.remoteHost }
          : selectedItem.snippet
            ? { kind: "snippet", name: selectedItem.snippet.name, text: selectedItem.snippet.text }
            : { kind: "action", label: selectedItem.label, hint: selectedItem.hint }
    : undefined;

  function activate(i: number) {
    const item = items[i];
    if (!item) return;
    if (item.kind === "mru") onSelectSession(item.workspaceId, item.sessionId);
    else if (item.kind === "workspace") { onSelectWorkspace(item.id); onClose(); }
    else if (item.kind === "ghost") void openGhost(item as GhostItem);
    else item.onSelect();
  }

  // Navigates off `selected` (the already-clamped index), not the raw
  // activeIndex — items can shrink without a query change (an async fetch
  // resolving, an MRU entry dropping), and basing the transition on the
  // clamped value keeps navigation self-healing the way the plain
  // Math.min/Math.max clamp used to.
  function navigate(target: number) {
    hoverEnabledRef.current = false;
    setActiveIndex(target);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    const lastIndex = items.length - 1;
    const isPlainCtrl = e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey;
    const isNavKey = ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || (isPlainCtrl && (e.key === "n" || e.key === "p"));
    if (isNavKey && lastIndex < 0) {
      // Nothing to navigate — e.g. the `!` scripts list is still loading.
      e.preventDefault();
      return;
    }
    if (e.key === "ArrowDown" || (isPlainCtrl && e.key === "n")) {
      e.preventDefault();
      navigate(selected >= lastIndex ? 0 : selected + 1);
    } else if (e.key === "ArrowUp" || (isPlainCtrl && e.key === "p")) {
      e.preventDefault();
      navigate(selected <= 0 ? lastIndex : selected - 1);
    } else if (e.key === "Home" && !trimmedQuery) {
      // Only claims Home/End for list-jump while the query is empty — once
      // there's text to edit, Home/End keep their normal caret-movement role.
      e.preventDefault();
      navigate(0);
    } else if (e.key === "End" && !trimmedQuery) {
      e.preventDefault();
      navigate(lastIndex);
    } else if (matchesShortcut("command-palette", e)) {
      // The palette owns keyboard input while open (see useGlobalShortcuts),
      // so it must handle its own toggle-closed here rather than relying on
      // the global handler, which never sees this keydown while the search
      // input holds focus.
      e.preventDefault();
      onClose();
    } else if (e.key === "Enter") {
      // Or the key press that follows goes to whatever has the focus by then.
      e.preventDefault();
      activate(selected);
    }
  }

  function handleSelectPrefix(prefix: string) {
    // Swaps out an existing prefix (keeping whatever the user typed after it)
    // and refocuses the input so they can carry on narrowing the new mode.
    const current = query.trimStart();
    const rest = current && PREFIX_MODES[current[0]] ? current.slice(1) : current;
    setQuery(`${prefix}${rest}`);
    inputRef.current?.focus();
  }

  const showsSnippetTarget = prefixMode === "snippets" || (selectedItem?.kind === "action" && !!selectedItem.snippet);
  const isEmpty = items.length === 0;
  const emptyStateDescription =
    (prefixMode === "files" || prefixMode === "scripts") && !activeWorkspace
      ? "This category needs an open workspace."
      : prefixMode
      ? "Nothing in this category — clear the search to see everything."
      : "Try a different search, or clear it.";

  return (
    <>
      {/* Input */}
      <div className="flex items-center gap-3 border-b border-border px-4 py-3 focus-ring">
        <Search className="size-3.5 shrink-0 text-subtle-foreground" />
        <input
          ref={inputRef}
          id="command-palette-input"
          role="combobox"
          aria-label="Search commands, workspaces, files, and actions"
          aria-expanded={!isEmpty}
          aria-controls="command-palette-list"
          aria-activedescendant={selected >= 0 ? `cp-opt-${selected}` : undefined}
          aria-autocomplete="list"
          aria-describedby={showsSnippetTarget ? "command-palette-snippet-target" : undefined}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Search, or use > # / ! ; …"
          className="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-subtle-foreground"
        />
        {showsSnippetTarget && (
          <span id="command-palette-snippet-target" className="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">
            {readingBranch ? READING_BRANCH : snippetTarget ? `to ${snippetTarget}` : OPEN_AGENT_FIRST}
          </span>
        )}
        <kbd className="rounded-md border border-border px-1.5 font-mono text-micro text-subtle-foreground">
          ESC
        </kbd>
      </div>

      {/* Results */}
      {isEmpty ? (
        <EmptyState
          title={`No matches for "${query.trim()}"`}
          description={emptyStateDescription}
          action={{ label: "Clear search", onClick: () => { setQuery(""); inputRef.current?.focus(); } }}
          className="px-4 py-6 text-center"
        />
      ) : (
        <div className="flex min-h-0 max-h-[min(30rem,62vh)]">
        <ul ref={listRef} id="command-palette-list" className="w-[60%] min-w-0 overflow-y-auto overscroll-contain scroll-py-2 py-2" role="listbox" aria-label="Results">
          {(() => {
            let seenAny = false;
            return sections.map((section, sIdx) => {
              if (section.items.length === 0) return null;
              const startIndex = offsets[sIdx];
              const showDividerBefore = seenAny;
              seenAny = true;
              return (
                <Fragment key={section.key}>
                  {showDividerBefore && <CommandPaletteDivider />}
                  {section.header && <CommandPaletteSectionHeader label={section.header} />}
                  {section.items.map((item, offset) => {
                    const i = startIndex + offset;
                    const isActive = i === selected;
                    const id = (item as { id: string }).id;
                    return (
                      <CommandPaletteOptionRow key={id} id={`cp-opt-${i}`} isActive={isActive} index={i}>
                        {section.renderItem(item, i, isActive)}
                      </CommandPaletteOptionRow>
                    );
                  })}
                </Fragment>
              );
            });
          })()}
        </ul>
        {showPreview && (
          <CommandPalettePreview item={previewItem} className="hidden w-[40%] shrink-0 sm:flex" />
        )}
        </div>
      )}

      <div className="flex items-center justify-between px-4 pb-1 pt-2 font-mono text-micro text-subtle-foreground">
        <span>↑↓ navigate · ↵ open · esc close</span>
        <span aria-live="polite">
          {items.length} {items.length === 1 ? "result" : "results"}
        </span>
      </div>

      <CommandPaletteModeLegend
        activeMode={prefixMode}
        workspaceAvailable={!!activeWorkspace}
        onSelect={handleSelectPrefix}
      />
    </>
  );
}
