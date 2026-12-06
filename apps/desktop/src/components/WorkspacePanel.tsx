import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { FolderTree, GitBranch, GitCompare, Globe, Play, Search, SlidersHorizontal, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { parseError } from "@/lib/error";
import { quotePathForShell, stripControlChars } from "@/lib/terminalInput";
import { startGitWatch, stopGitWatch } from "@/lib/gitWatch";
import { openInJetBrains } from "@/lib/jetbrains";
import { resolveSkillPath } from "@/lib/skillPath";
import { skillScope, type MergedSkill } from "@/lib/mergeSkills";
import { readGitRepoInfo, readGitStatus, diffPathToFilePath, folderRelativeStatus } from "@/lib/gitRepoInfo";
import {
  readGitDiff,
  readRemoteGitDiff,
  stageGitFile,
  unstageGitFile,
  stageRemoteGitFile,
  unstageRemoteGitFile,
  commitGitChanges,
  commitRemoteGitChanges,
  stageAllGitChanges,
  unstageAllGitChanges,
  discardGitFile,
  type DiffScope,
  type FileDiff,
} from "@/lib/gitDiff";
import { DiffPanel } from "@/components/organisms/DiffPanel";
import { collectLeaves, findLeafByPtyId } from "@/lib/paneTree";
import { JetBrainsIcon } from "@/components/atoms/JetBrainsIcon";
import { ToolItem } from "@/components/atoms/ToolItem";
import { ToolSection } from "@/components/molecules/ToolSection";
import { FileExplorer } from "@/components/organisms/FileExplorer";
import { GitPanel } from "@/components/organisms/GitPanel";
import { ErrorBoundary } from "@/components/atoms/ErrorBoundary";
import { EmptyState } from "@/components/atoms/EmptyState";
import { useRecentFiles } from "@/store/recentFiles";
import { useWorkspaceFileIndex } from "@/store/workspaceFileIndex";
import { useWorkspaceGitSummary } from "@/store/workspaceGitSummary";
import { buildScriptInvocation } from "@/lib/buildScriptInvocation";
import { fetchNpmScripts, fetchRunConfig, fetchMakeTargets, type NpmScriptsData, type RunConfig } from "@/lib/npmScripts";
import { SkillList } from "@/components/organisms/SkillList";
import { SkillDetail } from "@/components/organisms/SkillDetail";
import { PreviewPaneBody } from "@/components/organisms/PreviewPaneBody";
import { useSkills, skillContentKey } from "@/store/skills";
import { useWorkspaces, TERMINAL_PANE_KINDS } from "@/store/workspaces";
import { useProjects } from "@/store/projects";
import { useSettings } from "@/store/settings";
import {
  PANEL_WIDTH_DEFAULT,
  clampPanelWidth,
  getReviewPanelMax,
  getReviewPanelWidth,
  readPanelReviewPreference,
  writePanelReviewPreference,
} from "@/lib/panelWidth";
import { resolveInheritedEnv } from "@/lib/resolveInheritedConfig";
import { useWorkspaceScopedLayoutField } from "@/lib/useWorkspaceScopedLayoutField";
import { WorkspaceConfigPanel } from "@/components/organisms/WorkspaceConfigPanel";
import { AccountPicker } from "@/components/molecules/AccountPicker";
import { AddLogPaneField } from "@/components/molecules/AddLogPaneField";
import type { PaneCommandSpec } from "@/lib/workspaceTypes";
import { PaneTabRail, shouldCollapseTabRail, type PaneTab } from "@/components/molecules/PaneTabRail";
import { PanelHeader } from "@/components/molecules/PanelHeader";
import { RootSwitcher } from "@/components/molecules/RootSwitcher";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export type SectionState<T> = {
  status: "idle" | "loading" | "done" | "error";
  data: T | null;
  error: string | null;
};

const idle = <T,>(): SectionState<T> => ({ status: "idle", data: null, error: null });

type Tab = "run" | "config" | "files" | "git" | "skills" | "diff" | "preview";
// "tools" was split into "run" + "config" (#525); a persisted "tools" lands
// on "run", where its scripts used to live.
const LEGACY_TAB_IDS: Record<string, Tab> = { tools: "run" };
/** Attrs wiring a tab section's wrapper to its PaneTabRail tab as a
 * role="tabpanel", per the `pane-tab-${id}` / `pane-tabpanel-${id}`
 * convention PaneTabRail expects. */
function tabPanelProps(id: Tab) {
  return {
    role: "tabpanel" as const,
    id: `pane-tabpanel-${id}`,
    "aria-labelledby": `pane-tab-${id}`,
  };
}

const TABS: PaneTab[] = [
  { id: "run", label: "Run", icon: Play },
  { id: "config", label: "Config", icon: SlidersHorizontal },
  { id: "files", label: "Files", icon: FolderTree },
  { id: "git", label: "Git", icon: GitBranch },
  { id: "skills", label: "Skills", icon: Sparkles },
  { id: "diff", label: "Diff", icon: GitCompare },
  // Labelled "Browser" (#336): the tab is an honest remote control for an
  // external CDP-driven browser window, not an in-app preview — the internal "preview"
  // id stays put so it doesn't cascade through every Tab/store/event usage below.
  { id: "preview", label: "Browser", icon: Globe },
];

type Props = {
  workspaceId: string;
  folder: string;
  folders?: string[];
  remoteHost?: string;
  width: number;
  onRunScript: (spec: PaneCommandSpec) => void;
  onRunLog: (spec: PaneCommandSpec) => void;
};

export function WorkspacePanel({
  workspaceId,
  folder,
  folders,
  remoteHost,
  width,
  onRunScript,
  onRunLog,
}: Props) {
  // All roots of the workspace, primary first — Files/git status/git diff/
  // npm scripts below are scoped to whichever one is selected in the
  // RootSwitcher, not just the primary `folder` (#288).
  const roots = useMemo(
    () => (folders && folders.length > 0 ? [...new Set([folder, ...folders])] : [folder]),
    [folder, folders],
  );
  const [storedRoot, setStoredRoot] = useWorkspaceScopedLayoutField("panelActiveRootByWorkspace", workspaceId, folder);
  const activeRoot = roots.includes(storedRoot) ? storedRoot : folder;
  // Scoped per workspace (#274) — this component isn't remounted when
  // switching workspaces, so a plain useState would leak the previous
  // workspace's tab into the new one. Validated against TABS rather than
  // trusted blindly — a stored value that isn't a known tab id (a renamed
  // tab, or a hand-edited settings.json) would otherwise render every tab
  // section `hidden` with no way back except clicking a tab.
  const [storedTab, setActiveTab] = useWorkspaceScopedLayoutField("panelActiveTabByWorkspace", workspaceId, "run");
  const normalizedTab = LEGACY_TAB_IDS[storedTab] ?? storedTab;
  const activeTab = TABS.some((t) => t.id === normalizedTab) ? (normalizedTab as Tab) : "run";
  const activeTabRef = useRef(activeTab);
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);
  const updateLayout = useSettings((s) => s.updateLayout);
  const [reviewMode, setReviewModeState] = useState(false);
  const reviewModeRef = useRef(false);
  const reviewRestoreWidthRef = useRef<number | null>(null);
  const reviewWidthPersistedRef = useRef<number | null>(null);
  const reviewWorkspaceRef = useRef(workspaceId);

  const setReviewMode = useCallback((next: boolean) => {
    reviewModeRef.current = next;
    setReviewModeState(next);
  }, []);

  const enterReview = useCallback(() => {
    const current = useSettings.getState().layout.panelWidth;
    const layoutSettings = useSettings.getState().layout;
    const maxWidth = getReviewPanelMax(window.innerWidth, layoutSettings.sidebarWidth, layoutSettings.sidebarCollapsed);
    const preference = readPanelReviewPreference(workspaceId);
    // When the app relaunches with the Diff tab already active, the persisted
    // panelWidth is the review width from last session — use the saved
    // pre-review width instead of treating the wide width as "previous".
    const restoreWidth =
      preference.reviewWidth === current && preference.restoreWidth !== null
        ? preference.restoreWidth
        : current;
    reviewRestoreWidthRef.current = restoreWidth;
    reviewWidthPersistedRef.current = null;
    writePanelReviewPreference(workspaceId, { autoEnter: true, restoreWidth });
    const nextWidth = clampPanelWidth(
      preference.reviewWidth ?? getReviewPanelWidth(window.innerWidth, maxWidth),
      maxWidth,
    );
    setReviewMode(true);
    if (nextWidth !== current) void updateLayout({ panelWidth: nextWidth });
  }, [workspaceId, updateLayout, setReviewMode]);

  const exitReview = useCallback(
    (rememberExit: boolean) => {
      const inReview = reviewModeRef.current;
      if (inReview) {
        writePanelReviewPreference(workspaceId, {
          reviewWidth: useSettings.getState().layout.panelWidth,
          ...(rememberExit ? { autoEnter: false } : {}),
        });
      }
      const fallback = readPanelReviewPreference(workspaceId).restoreWidth ?? PANEL_WIDTH_DEFAULT;
      const restoredWidth = clampPanelWidth(reviewRestoreWidthRef.current ?? fallback);
      reviewRestoreWidthRef.current = null;
      reviewWidthPersistedRef.current = null;
      setReviewMode(false);
      if (useSettings.getState().layout.panelWidth !== restoredWidth) {
        void updateLayout({ panelWidth: restoredWidth });
      }
    },
    [workspaceId, updateLayout, setReviewMode],
  );

  useEffect(() => {
    if (reviewWorkspaceRef.current !== workspaceId) {
      const previousWorkspace = reviewWorkspaceRef.current;
      reviewWorkspaceRef.current = workspaceId;
      if (reviewModeRef.current) {
        writePanelReviewPreference(previousWorkspace, {
          reviewWidth: useSettings.getState().layout.panelWidth,
        });
        const restoredWidth = clampPanelWidth(
          reviewRestoreWidthRef.current
            ?? readPanelReviewPreference(previousWorkspace).restoreWidth
            ?? PANEL_WIDTH_DEFAULT,
        );
        reviewRestoreWidthRef.current = null;
        reviewWidthPersistedRef.current = null;
        setReviewMode(false);
        if (useSettings.getState().layout.panelWidth !== restoredWidth) {
          void updateLayout({ panelWidth: restoredWidth });
        }
      }
    }
    if (activeTab === "diff") {
      if (!reviewModeRef.current && readPanelReviewPreference(workspaceId).autoEnter) enterReview();
      return;
    }
    if (reviewModeRef.current) exitReview(false);
  }, [activeTab, workspaceId, enterReview, exitReview, setReviewMode, updateLayout]);

  useEffect(() => {
    if (reviewMode) {
      if (reviewWidthPersistedRef.current === null) {
        reviewWidthPersistedRef.current = width;
        return;
      }
      if (reviewWidthPersistedRef.current === width) return;
      reviewWidthPersistedRef.current = width;
      writePanelReviewPreference(workspaceId, { reviewWidth: width });
      return;
    }
    reviewWidthPersistedRef.current = null;
    const timer = setTimeout(() => writePanelReviewPreference(workspaceId, { restoreWidth: width }), 250);
    return () => clearTimeout(timer);
  }, [reviewMode, width, workspaceId]);

  const toggleReview = useCallback(() => {
    if (reviewModeRef.current) exitReview(true);
    else enterReview();
  }, [enterReview, exitReview]);
  const [filter, setFilter] = useState("");
  const [jbError, setJbError] = useState<string | null>(null);
  const [jbHint, setJbHint] = useState(false);
  // This component isn't remounted on workspace switch — a stale launch
  // error/hint from a previously viewed workspace must not linger onto this
  // one, nor must an in-flight launch's result land on a workspace switched
  // to after it was kicked off. A layout effect (not a passive one) updates
  // the ref synchronously within the same commit, so an already-settled
  // launch promise can't read the pre-switch workspace id first.
  const jbWorkspaceRef = useRef(workspaceId);
  const jbHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(() => {
    jbWorkspaceRef.current = workspaceId;
    setJbError(null);
    setJbHint(false);
    if (jbHintTimerRef.current) clearTimeout(jbHintTimerRef.current);
  }, [workspaceId]);
  const [selectedSkill, setSelectedSkill] = useState<string | null>(null);
  const skillRows = useSkills((s) => s.rows);
  const skillStatus = useSkills((s) => s.status);
  const viewSkills = useSkills((s) => s.view);
  const refreshSkills = useSkills((s) => s.refresh);
  const loadSkillContent = useSkills((s) => s.loadContent);
  const skillContent = useSkills((s) => s.content);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set(["make"]));

  const recentFiles = useRecentFiles((s) => s.files[workspaceId]) ?? [];
  const addRecentFile = useRecentFiles((s) => s.add);
  const invalidateWorkspaceFiles = useWorkspaceFileIndex((s) => s.invalidate);

  const openFile = useWorkspaces((s) => s.openFile);
  const launchDefaults = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.launchDefaults);
  const updateLaunchDefaults = useWorkspaces((s) => s.updateLaunchDefaults);
  const workspaceEnv = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.env);
  const projectId = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.projectId);
  const projectEnv = useProjects((s) => s.projects.find((p) => p.id === projectId)?.env);
  // Forwarded into remote script invocations (Setup/Run, log panes) so
  // env vars actually reach the remote session — ssh doesn't carry the
  // local client's environment across by default (#416).
  const effectiveEnv = useMemo(() => resolveInheritedEnv(projectEnv, workspaceEnv), [projectEnv, workspaceEnv]);
  const openFilePath = useWorkspaces((s) => {
    const root = s.layouts[workspaceId]?.root;
    if (!root) return undefined;
    const leaves = collectLeaves(root);
    return leaves.find((l) => l.session.kind === "file")?.session.filePath;
  });
  const previewUrl = useWorkspaces((s) => s.previewUrls[workspaceId] ?? null);
  const previewDetectedUrl = useWorkspaces((s) => s.previewDetections[workspaceId] ?? null);
  const openPreviewPane = useWorkspaces((s) => s.openPreviewPane);
  // Switching to the preview tab on reveal (Globe button, dev-server-detected
  // toast, command palette) is handled by the caller writing
  // panelActiveTabByWorkspace directly (see revealWorkspacePanelTab) rather
  // than by a counter this component watches — activeTab above already
  // derives reactively from that same settings field, so no separate
  // focus-request effect is needed here (#403).

  // The workspace context menu's "Environment…" item bumps this to jump to
  // the config tab, where WorkspaceConfigPanel itself expands and enters edit
  // mode (#334).
  const envEditRequest = useWorkspaces((s) => s.envEditRequest[workspaceId] ?? 0);
  const envEditRequestRef = useRef({ workspaceId, value: envEditRequest });
  useEffect(() => {
    const prev = envEditRequestRef.current;
    if (prev.workspaceId === workspaceId && envEditRequest !== prev.value) {
      setActiveTab("config");
    }
    envEditRequestRef.current = { workspaceId, value: envEditRequest };
  }, [workspaceId, envEditRequest, setActiveTab]);

  const [runConfig, setRunConfig] = useState<RunConfig | null>(null);
  const [npmSection, setNpmSection] = useState<SectionState<NpmScriptsData>>(idle);
  const [makeSection, setMakeSection] = useState<SectionState<string[]>>(idle);
  const [gitStatus, setGitStatus] = useState<Record<string, string>>({});
  const [diffSection, setDiffSection] = useState<SectionState<FileDiff[]>>(idle);
  const [diffScope, setDiffScope] = useState<DiffScope>("all");
  const [diffUpdatedAt, setDiffUpdatedAt] = useState<number | null>(null);
  const [diffSelectRequest, setDiffSelectRequest] = useState<{ path: string; token: number } | null>(null);
  const [hasStagedChanges, setHasStagedChanges] = useState(false);
  const [gitPanelRefreshToken, setGitPanelRefreshToken] = useState(0);
  // Diff paths and status keys are repo-root relative; mapping them waits for
  // this root's prefix (and `load`), and is dropped if the root changes first.
  const repoPrefixRef = useRef<Promise<string>>(Promise.resolve(""));
  useEffect(() => {
    repoPrefixRef.current = readGitRepoInfo(activeRoot, remoteHost)
      .then((info) => info.repoPrefix)
      .catch((e) => {
        console.warn("Could not read the repo prefix; treating diff paths as folder-relative", e);
        return "";
      });
  }, [activeRoot, remoteHost]);
  const withRepoPrefix = useCallback(
    <T,>(load: Promise<T>, apply: (prefix: string, value: T) => void, onError?: () => void) => {
      const pending = repoPrefixRef.current;
      const isCurrent = () => repoPrefixRef.current === pending;
      void Promise.all([pending, load]).then(
        ([prefix, value]) => {
          if (isCurrent()) apply(prefix, value);
        },
        () => {
          if (isCurrent()) onError?.();
        },
      );
    },
    [],
  );

  const jumpToDiff = useCallback((path: string) => {
    // Reset to "all" so the requested file — which may only be staged,
    // only unstaged, or untracked — is guaranteed to be in the list DiffPanel
    // is about to search; a scope left over from a previous visit could
    // otherwise exclude it and silently strand the request.
    setDiffScope("all");
    setActiveTab("diff");
    withRepoPrefix(Promise.resolve(), (prefix) =>
      setDiffSelectRequest((prev) => ({ path: `${prefix}${path}`, token: (prev?.token ?? 0) + 1 })),
    );
  }, [setActiveTab, withRepoPrefix]);

  const openFileFromDiff = useCallback((path: string) => {
    const name = path.split("/").pop()!;
    withRepoPrefix(Promise.resolve(), (prefix) => {
      const file = { name, path: diffPathToFilePath(activeRoot, path, prefix) };
      openFile(workspaceId, file);
      addRecentFile(workspaceId, file);
      setActiveTab("files");
    });
  }, [workspaceId, activeRoot, withRepoPrefix, openFile, addRecentFile, setActiveTab]);

  // Fetch OS run-config once — it's a pure constant on the Rust side
  useEffect(() => {
    fetchRunConfig().then(setRunConfig);
  }, []);

  const fetchNpm = useCallback(() => {
    setNpmSection({ status: "loading", data: null, error: null });
    fetchNpmScripts(activeRoot, remoteHost)
      .then((data) => setNpmSection({ status: "done", data, error: null }))
      .catch((e) => setNpmSection({ status: "error", data: null, error: parseError(e) }));
  }, [activeRoot, remoteHost]);

  const fetchMake = useCallback(() => {
    setMakeSection({ status: "loading", data: null, error: null });
    fetchMakeTargets(activeRoot, remoteHost)
      .then((data) => setMakeSection({ status: "done", data, error: null }))
      .catch((e) => setMakeSection({ status: "error", data: null, error: parseError(e) }));
  }, [activeRoot, remoteHost]);

  const fetchGitStatus = useCallback(() => {
    withRepoPrefix(
      readGitStatus(activeRoot, remoteHost),
      (prefix, status) => setGitStatus(folderRelativeStatus(status, prefix)),
      () => setGitStatus({}),
    );
  }, [activeRoot, remoteHost, withRepoPrefix]);

  // Guards against an in-flight fetch from a since-superseded folder/scope
  // (e.g. rapid scope toggling, or a workspace switch mid-request) landing
  // after a newer one and clobbering its result.
  const diffRequestIdRef = useRef(0);
  const fetchGitDiff = useCallback(() => {
    const requestId = ++diffRequestIdRef.current;
    const applyIfCurrent = (files: FileDiff[]) => {
      if (diffRequestIdRef.current === requestId) {
        setDiffSection({ status: "done", data: files, error: null });
        setDiffUpdatedAt(Date.now());
        useWorkspaceGitSummary.getState().setSummary(workspaceId, files);
        // The "unstaged" scope forces every entry's `staged` flag to false, so
        // it can't tell "nothing staged" apart from "staged files exist but
        // aren't shown here" — only trust "all"/"staged" fetches to update this.
        if (diffScope !== "unstaged") setHasStagedChanges(files.some((f) => f.staged));
      }
    };
    const applyErrorIfCurrent = (e: unknown) => {
      if (diffRequestIdRef.current === requestId) setDiffSection({ status: "error", data: null, error: parseError(e) });
    };
    // Carry the previous error forward into "loading" (rather than clearing it) so
    // DiffPanel can keep showing the error through a repeat fetch — a
    // persistently unreachable remote host would otherwise flicker skeleton <-> error
    // every 5s — while still marking the fetch in flight (button disabled).
    // `data: prev.data` also reuses the same array reference while a fetch is merely
    // in flight (only `applyIfCurrent` below ever produces a new one) — DiffPanel's
    // selectRequest effect relies on that identity to tell "no new list has landed
    // yet" apart from "a genuinely new list arrived with no match".
    setDiffSection((prev) => ({ status: "loading", data: prev.data, error: prev.error }));
    const fetcher = remoteHost
      ? readRemoteGitDiff(remoteHost, activeRoot, diffScope)
      : readGitDiff(activeRoot, diffScope);
    return fetcher.then(applyIfCurrent).catch(applyErrorIfCurrent);
  }, [activeRoot, remoteHost, diffScope, workspaceId]);
  // Scope toggling changes fetchGitDiff's identity on every click; keep the
  // git-watch effect below off that churn (it would otherwise tear down and
  // recreate the OS file watcher on each scope switch) by reading the latest
  // fetcher through a ref instead of depending on it directly.
  const fetchGitDiffRef = useRef(fetchGitDiff);
  useEffect(() => {
    fetchGitDiffRef.current = fetchGitDiff;
  }, [fetchGitDiff]);

  // `diffSection.status` also goes through "loading" for the background
  // remote poll and the local file-watcher refetch (see below) — disabling
  // DiffPanel's refresh button on that shared status greys it out, swallows
  // clicks, and blurs keyboard focus off it every ~5s on a remote workspace
  // even though the user never touched it (#408). Track only a manually-
  // triggered fetch instead.
  const [manualDiffRefreshing, setManualDiffRefreshing] = useState(false);
  const handleManualDiffRefresh = useCallback(() => {
    setManualDiffRefreshing(true);
    void fetchGitDiff().finally(() => setManualDiffRefreshing(false));
  }, [fetchGitDiff]);

  const runWorkingTreeAction = useCallback(
    (action: Promise<void>, onSuccess?: () => void) => {
      action
        .then(() => {
          onSuccess?.();
          fetchGitStatus();
          void fetchGitDiff();
        })
        .catch((e) => toast.error(parseError(e)));
    },
    [fetchGitStatus, fetchGitDiff],
  );

  // Staging always means something is now staged, even in the "unstaged"
  // view (whose own fetch can't report it — see the scope guard in
  // applyIfCurrent above) — without this, staging from that view left the
  // commit box stuck disabled until the user switched scope by hand.
  const stagedRequestIdRef = useRef(0);
  const markStaged = useCallback(() => {
    stagedRequestIdRef.current++;
    setHasStagedChanges(true);
  }, []);

  // Unstaging or discarding may leave nothing staged; the follow-up fetch
  // settles that for "all"/"staged", but the "unstaged" view needs its own
  // look at the index.
  const refreshStagedState = useCallback(() => {
    if (diffScope !== "unstaged") return;
    const requestId = ++stagedRequestIdRef.current;
    const fetcher = remoteHost ? readRemoteGitDiff(remoteHost, activeRoot, "staged") : readGitDiff(activeRoot, "staged");
    fetcher
      .then((files) => {
        if (stagedRequestIdRef.current === requestId) setHasStagedChanges(files.length > 0);
      })
      .catch(() => {});
  }, [activeRoot, remoteHost, diffScope]);

  const handleToggleStage = useCallback(
    (file: FileDiff) => {
      const action = file.staged
        ? remoteHost
          ? unstageRemoteGitFile(remoteHost, activeRoot, file.path)
          : unstageGitFile(activeRoot, file.path)
        : remoteHost
          ? stageRemoteGitFile(remoteHost, activeRoot, file.path)
          : stageGitFile(activeRoot, file.path);
      runWorkingTreeAction(action, file.staged ? refreshStagedState : markStaged);
    },
    [activeRoot, remoteHost, runWorkingTreeAction, markStaged, refreshStagedState],
  );

  const handleStageAll = useCallback(
    () => runWorkingTreeAction(stageAllGitChanges(activeRoot, remoteHost), markStaged),
    [activeRoot, remoteHost, runWorkingTreeAction, markStaged],
  );

  const handleUnstageAll = useCallback(
    () => runWorkingTreeAction(unstageAllGitChanges(activeRoot, remoteHost), () => setHasStagedChanges(false)),
    [activeRoot, remoteHost, runWorkingTreeAction],
  );

  const handleDiscard = useCallback(
    (file: FileDiff) => runWorkingTreeAction(discardGitFile(activeRoot, file.path, remoteHost), refreshStagedState),
    [activeRoot, remoteHost, runWorkingTreeAction, refreshStagedState],
  );

  const handleCommit = useCallback(
    (summary: string, body?: string) => {
      const action = remoteHost
        ? commitRemoteGitChanges(remoteHost, activeRoot, summary, body)
        : commitGitChanges(activeRoot, summary, body);
      return action
        .then(() => {
          setHasStagedChanges(false);
          setGitPanelRefreshToken((t) => t + 1);
          fetchGitStatus();
          void fetchGitDiff();
        })
        .catch((e) => {
          toast.error(parseError(e));
          throw e;
        });
    },
    [activeRoot, remoteHost, fetchGitStatus, fetchGitDiff],
  );

  // On workspace change: reset everything and auto-fetch npm (it starts expanded)
  useEffect(() => {
    setFilter("");
    setSelectedSkill(null);
    setCollapsedGroups(new Set(["make"]));
    setMakeSection(idle());
    setGitStatus({});
    setDiffSection(idle());
    setDiffScope("all");
    setDiffUpdatedAt(null);
    setDiffSelectRequest(null);
    setHasStagedChanges(false);
    setManualDiffRefreshing(false);
    // Invalidate any in-flight diff fetch from the previous workspace so it
    // can't repopulate diffSection after this reset.
    diffRequestIdRef.current++;
    stagedRequestIdRef.current++;
    fetchNpm();
    // Defer git status so it doesn't compete with the initial render
    const t = setTimeout(fetchGitStatus, 300);
    return () => clearTimeout(t);
  }, [fetchNpm, fetchGitStatus]);

  useEffect(() => {
    if (activeTab === "skills") {
      viewSkills(workspaceId, folder, remoteHost ?? null);
    }
    if (activeTab === "diff") {
      fetchGitDiff();
    }
  }, [activeTab, viewSkills, workspaceId, folder, remoteHost, fetchGitDiff]);

  useEffect(() => {
    if (!selectedSkill) return;
    const skill = skillRows.find((r) => r.name === selectedSkill);
    if (!skill) return;
    const scope = skillScope(skill);
    loadSkillContent(skill.name, scope, folder, remoteHost ?? null);
  }, [selectedSkill, skillRows, folder, remoteHost, loadSkillContent]);

  // Watch local filesystem for changes and refresh git data automatically
  useEffect(() => {
    if (remoteHost) return;
    startGitWatch(activeRoot).catch(() => {});
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const unlistenPromise = listen<string>("git-changed", (event) => {
      if (event.payload !== activeRoot) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        fetchGitStatus();
        invalidateWorkspaceFiles(workspaceId);
        if (activeTabRef.current === "diff") fetchGitDiffRef.current();
      }, 500);
    });
    return () => {
      if (debounce) clearTimeout(debounce);
      stopGitWatch(activeRoot).catch(() => {});
      unlistenPromise.then((fn) => fn());
    };
  }, [activeRoot, remoteHost, fetchGitStatus, workspaceId, invalidateWorkspaceFiles]);

  // Remote workspaces have no filesystem watcher (SSH can't push change
  // events), so poll the diff instead — only while the diff tab is the one
  // actually visible, to keep the SSH round-trip cost bounded. Re-arms only
  // after the previous fetch settles (rather than a fixed-tick setInterval)
  // so a slow/hung SSH round-trip can't stack up overlapping requests.
  useEffect(() => {
    if (!remoteHost) return;
    if (activeTab !== "diff") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const scheduleNext = () => {
      timer = setTimeout(async () => {
        await fetchGitDiffRef.current();
        if (!cancelled) scheduleNext();
      }, 5000);
    };
    scheduleNext();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [remoteHost, activeTab]);

  const handleToggleSection = (section: "npm" | "make") => {
    const wasCollapsed = collapsedGroups.has(section);
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      next.has(section) ? next.delete(section) : next.add(section);
      return next;
    });
    if (wasCollapsed) {
      if (section === "npm" && npmSection.status === "idle") fetchNpm();
      if (section === "make" && makeSection.status === "idle") fetchMake();
    }
  };

  const handleOpenJetBrains = async (path: string = folder) => {
    const launchedFor = workspaceId;
    setJbError(null);
    try {
      await openInJetBrains(path, remoteHost ?? null);
      if (jbWorkspaceRef.current !== launchedFor) return;
      if (remoteHost) {
        if (jbHintTimerRef.current) clearTimeout(jbHintTimerRef.current);
        setJbHint(true);
        jbHintTimerRef.current = setTimeout(() => setJbHint(false), 6000);
      }
    } catch (e) {
      if (jbWorkspaceRef.current !== launchedFor) return;
      setJbError(parseError(e));
    }
  };

  // Named equivalent of dragging a file onto a terminal pane (FileExplorer's
  // drag-to-terminal, quoted the same way by `quotePathForShell`) — reaches
  // the target pane through the same session-scoped window event Terminal.tsx
  // already listens for, since this component has no direct reference to
  // that pane's xterm instance.
  const dispatchInsertText = (text: string) => {
    const state = useWorkspaces.getState();
    const layout = state.layouts[workspaceId];
    // `activeSessionId` tracks whichever pane is focused, including a file or
    // log viewer with no PTY at all — `lastFocusedTerminalPane` is the store's
    // own answer to "which pane would actually receive typed input" (grab
    // mode uses it for the same reason), but it's in-memory only and isn't
    // re-seeded for a terminal pane restored alongside a non-terminal active
    // one — so a workspace just reopened with, say, a file pane focused
    // falls back to whichever terminal-kind leaf the layout still has.
    const ptyId = state.lastFocusedTerminalPane[workspaceId];
    const sessionId =
      (ptyId && layout ? findLeafByPtyId({ [workspaceId]: layout }, ptyId)?.sessionId : undefined) ??
      (layout?.root ? collectLeaves(layout.root).find((l) => TERMINAL_PANE_KINDS.has(l.session.kind))?.session.sessionId : undefined);
    if (!sessionId) {
      toast.error("No terminal to insert into");
      return false;
    }
    window.dispatchEvent(new CustomEvent(`insert-text:${sessionId}`, { detail: text }));
    return true;
  };

  const handleInsertIntoTerminal = (path: string) => dispatchInsertText(quotePathForShell(path));

  // The skill name (and plugin name) come from a directory name inside the
  // opened workspace or plugin cache — attacker-controlled if the repo itself
  // is untrusted — so both are stripped of control characters the same way a
  // dropped file path is before it reaches the PTY (an embedded newline would
  // otherwise auto-submit as a command). A plugin skill invokes as
  // /<plugin>:<name>, not /<name> — Claude Code namespaces plugin commands.
  const handleInsertSkillIntoTerminal = (skill: MergedSkill) => {
    const name = stripControlChars(skill.name);
    const scope = skillScope(skill);
    const command = scope === "plugin" && skill.plugin?.plugin ? `${stripControlChars(skill.plugin.plugin)}:${name}` : name;
    dispatchInsertText(`/${command}`);
  };

  const resolveSkillDir = (scope: "user" | "project" | "plugin", name: string) =>
    resolveSkillPath(folder, scope, name);

  const handleOpenSkillInEditor = (scope: "user" | "project" | "plugin", name: string) => {
    resolveSkillDir(scope, name)
      .then((dir) => openPath(`${dir}/SKILL.md`))
      .catch(() => toast.error("Couldn't open skill"));
  };

  const handleRevealSkillInFolder = (scope: "user" | "project" | "plugin", name: string) => {
    resolveSkillDir(scope, name)
      .then((dir) => revealItemInDir(dir))
      .catch(() => toast.error("Couldn't reveal skill"));
  };

  const runInvocation = (
    name: string,
    invocation: string,
    target: (spec: PaneCommandSpec) => void = onRunScript,
    root: string = activeRoot,
  ) => {
    const spec = buildScriptInvocation(name, invocation, { remoteHost, folder: root, runConfig, env: effectiveEnv });
    if (spec) target(spec);
  };

  const handleRun = (type: "npm" | "make", name: string) => {
    const pm = npmSection.data?.package_manager ?? "npm";
    const invocation = type === "make" ? `make ${name}` : `${pm} run ${name}`;
    runInvocation(name, invocation);
  };

  const handleAddLog = (command: string) => runInvocation(command, command, onRunLog);

  const q = filter.toLowerCase();
  const filteredScripts = npmSection.data?.scripts.filter((s) => s.name.toLowerCase().includes(q)) ?? [];
  const filteredTargets = makeSection.data?.filter((t) => t.toLowerCase().includes(q)) ?? [];

  const changedFileCount = Object.keys(gitStatus ?? {}).length;
  const tabs = useMemo(
    () => TABS.map((t) => (t.id === "diff" ? { ...t, badge: changedFileCount } : t)),
    [changedFileCount],
  );

  const bothDoneEmpty =
    npmSection.status === "done" &&
    makeSection.status === "done" &&
    filteredScripts.length === 0 &&
    filteredTargets.length === 0;

  return (
    <aside aria-label="Workspace tools" className="flex h-full shrink-0 flex-col overflow-hidden bg-card/40" style={{ width }}>
      <PaneTabRail
        tabs={tabs}
        activeTab={activeTab}
        onSelect={(tab) => setActiveTab(tab as Tab)}
        collapsed={shouldCollapseTabRail(width)}
        utility={
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => handleOpenJetBrains()}
                aria-label="Open in JetBrains"
                className="flex shrink-0 items-center rounded-md p-1.5 text-subtle-foreground transition-colors hover:bg-surface-1 hover:text-foreground"
              >
                <JetBrainsIcon className="size-3.5 shrink-0" />
              </button>
            </TooltipTrigger>
            <TooltipContent>
              {remoteHost ? `Open in JetBrains Gateway (${remoteHost})` : "Open in JetBrains"}
            </TooltipContent>
          </Tooltip>
        }
      />
      {roots.length > 1 && (
        <RootSwitcher roots={roots} activeRoot={activeRoot} onSelect={setStoredRoot} />
      )}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      {jbError && <ErrorBanner message={jbError} onDismiss={() => setJbError(null)} wrap />}
      {jbHint && (
        <div className="mx-3 mb-1 mt-2 shrink-0 rounded-md border border-border bg-muted/20 px-2 py-1.5">
          <p className="font-mono text-xs leading-relaxed text-muted-foreground">
            Gateway opened. New Connection → SSH:<br />
            <span className="text-foreground">{remoteHost}</span>
            <br />
            <span className="text-foreground">{folder}</span>
          </p>
        </div>
      )}

      {/* Run tab — scripts, make targets and ad-hoc log panes */}
      <div
        {...tabPanelProps("run")}
        className={cn("flex min-h-0 flex-col overflow-hidden", activeTab === "run" ? "flex-1" : "hidden")}
      >
        <PanelHeader title="Scripts" />
        <div className="shrink-0 px-3 pb-1 pt-2">
          <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/20 px-2 py-1 focus-ring">
            <Search className="size-2.5 shrink-0 text-subtle-foreground" />
            <input
              id="tools-filter"
              aria-label="Filter scripts"
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter…"
              className="min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-subtle-foreground"
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          <div className="flex flex-col gap-2 px-2 py-2">
            {bothDoneEmpty ? (
              filter ? (
                <EmptyState icon={Search} title="No matches." description="Try a different filter." />
              ) : (
                <EmptyState
                  icon={Play}
                  title="No scripts or make targets found."
                  description="Add a package.json script or a Makefile target, then refresh."
                  action={{ label: "Refresh", onClick: () => { fetchNpm(); fetchMake(); } }}
                />
              )
            ) : (
              <>
                <ToolSection
                  label={`${npmSection.data?.package_manager ?? "npm"} scripts`}
                  status={npmSection.status}
                  error={npmSection.error}
                  collapsed={collapsedGroups.has("npm") && !filter}
                  isEmpty={filteredScripts.length === 0}
                  emptyLabel={filter ? "No matches." : "No scripts."}
                  onToggle={() => handleToggleSection("npm")}
                  onRetry={fetchNpm}
                >
                  {filteredScripts.map((script) => (
                    <ToolItem
                      key={script.name}
                      label={script.name}
                      title={script.command}
                      onClick={() => handleRun("npm", script.name)}
                    />
                  ))}
                </ToolSection>

                <ToolSection
                  label="make targets"
                  status={makeSection.status}
                  error={makeSection.error}
                  collapsed={collapsedGroups.has("make") && !filter}
                  isEmpty={filteredTargets.length === 0}
                  emptyLabel={filter ? "No matches." : "No targets."}
                  onToggle={() => handleToggleSection("make")}
                  onRetry={fetchMake}
                >
                  {filteredTargets.map((target) => (
                    <ToolItem
                      key={target}
                      label={target}
                      onClick={() => handleRun("make", target)}
                    />
                  ))}
                </ToolSection>
              </>
            )}
            <AddLogPaneField onAdd={handleAddLog} />
          </div>
        </div>
      </div>

      {/* Config tab — account, workspace env, setup/run commands */}
      <div
        {...tabPanelProps("config")}
        className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto", activeTab !== "config" && "hidden")}
      >
        <PanelHeader title="Configuration" />
        <div className="flex flex-col gap-2 px-2 py-2">
          <AccountPicker
            remoteHost={remoteHost}
            value={launchDefaults?.accountId}
            onChange={(id) => void updateLaunchDefaults(workspaceId, { ...launchDefaults, accountId: id || undefined })}
          />
          <WorkspaceConfigPanel
            workspaceId={workspaceId}
            folder={folder}
            remoteHost={remoteHost}
            onRun={(name, invocation) => runInvocation(name, invocation, onRunScript, folder)}
          />
        </div>
      </div>

      {/* Files tab — kept mounted so navigation state survives tab switches */}
      <div
        {...tabPanelProps("files")}
        className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "files" && "hidden")}
      >
        <PanelHeader title="Explorer" />
        <ErrorBoundary label="Explorer error">
          <FileExplorer
            key={`${activeRoot}:${remoteHost ?? ""}`}
            folder={activeRoot}
            remoteHost={remoteHost}
            onFileSelect={(f) => {
              openFile(workspaceId, f);
              addRecentFile(workspaceId, f);
            }}
            selectedPath={openFilePath}
            gitStatus={gitStatus}
            recentFiles={recentFiles}
            onShowDiff={jumpToDiff}
            onOpenInJetBrains={handleOpenJetBrains}
            onInsertIntoTerminal={handleInsertIntoTerminal}
          />
        </ErrorBoundary>
      </div>
      {/* Git tab — branches, commits, and worktrees for the selected root */}
      <div
        {...tabPanelProps("git")}
        className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "git" && "hidden")}
      >
        <ErrorBoundary label="Git panel error">
          <GitPanel
            key={`${activeRoot}:${remoteHost ?? ""}`}
            folder={activeRoot}
            remoteHost={remoteHost}
            workspaceId={workspaceId}
            refreshToken={gitPanelRefreshToken}
          />
        </ErrorBoundary>
      </div>
      {/* Skills tab */}
      <div
        {...tabPanelProps("skills")}
        className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "skills" && "hidden")}
      >
        <PanelHeader title="Skill library" />
        {selectedSkill ? (
          (() => {
            const skill = skillRows.find((r) => r.name === selectedSkill);
            if (!skill) return null;
            const scope = skillScope(skill);
            const key = skillContentKey(skill.name, scope, folder, remoteHost ?? null);
            const entry = skillContent[key];
            return (
              <SkillDetail
                skill={skill}
                scope={scope}
                content={entry?.markdown ?? ""}
                contentStatus={entry?.status ?? "loading"}
                canOpenLocally={!remoteHost}
                onBack={() => setSelectedSkill(null)}
                onOpenInEditor={() => handleOpenSkillInEditor(scope, skill.name)}
                onRevealInFolder={() => handleRevealSkillInFolder(scope, skill.name)}
                onInsertIntoTerminal={() => handleInsertSkillIntoTerminal(skill)}
              />
            );
          })()
        ) : (
          <SkillList
            rows={skillRows}
            status={skillStatus}
            onSelect={setSelectedSkill}
            onRefresh={() => refreshSkills(workspaceId, folder, remoteHost ?? null)}
          />
        )}
      </div>
      {/* Diff tab — uncommitted working-tree changes for the selected root */}
      <div
        {...tabPanelProps("diff")}
        className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "diff" && "hidden")}
      >
        <DiffPanel
          files={diffSection.data}
          status={diffSection.status}
          error={diffSection.error}
          scope={diffScope}
          onScopeChange={setDiffScope}
          updatedAt={diffUpdatedAt}
          onRefresh={handleManualDiffRefresh}
          refreshing={manualDiffRefreshing}
          onOpenFile={openFileFromDiff}
          selectRequest={diffSelectRequest}
          onToggleStage={handleToggleStage}
          onStageAll={handleStageAll}
          onUnstageAll={handleUnstageAll}
          onDiscard={handleDiscard}
          hasStagedChanges={hasStagedChanges}
          onCommit={handleCommit}
          commitBoxKey={`${activeRoot}:${remoteHost ?? ""}`}
          onSendReview={(brief) => dispatchInsertText(brief)}
          reviewMode={reviewMode}
          onToggleReview={toggleReview}
        />
      </div>
      {/* Preview tab — floating-browser controls only; the rendered page itself
          lives in a separate OS window (#224), not inside this panel. Always
          mounted (CSS-hidden only) so switching tabs doesn't tear down the
          preview window via usePreviewIpc's unmount cleanup. */}
      <div
        {...tabPanelProps("preview")}
        className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "preview" && "hidden")}
      >
        <PanelHeader title="Web preview" />
        <PreviewPaneBody
          paneId={workspaceId}
          workspaceId={workspaceId}
          folder={folder}
          url={previewUrl}
          detectedUrl={previewDetectedUrl}
          remoteHost={remoteHost}
          isActive={activeTab === "preview"}
          onOpenUrl={(url) => openPreviewPane(workspaceId, url)}
        />
      </div>
      </div>
    </aside>
  );
}
