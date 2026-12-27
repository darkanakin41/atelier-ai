import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { toast } from "sonner";
import { FolderTree, GitBranch, GitCompare, Globe } from "lucide-react";
import { cn } from "@/lib/utils";
import { parseError } from "@/lib/error";
import { workspaceRootLabel } from "@/lib/workspaceRootLabel";
import { workspaceRoots } from "@/lib/workspaceRoots";
import { quotePathForShell } from "@/lib/terminalInput";
import { pasteIntoSession } from "@/lib/sendToSession";
import { focusActivePane } from "@/lib/paneFocusRegistry";
import { hasCommittedWork, type BranchReview } from "@/lib/branchReview";
import { useBranchBase } from "@/lib/useBranchBase";
import { PANEL_REVEAL_EVENT, type PanelRevealDetail } from "@/lib/workspacePanelTab";
import { readCurrentGitBranch } from "@/lib/gitBranches";
import { pushGitBranch } from "@/lib/gitSync";
import { runGitSyncAction } from "@/lib/gitSyncAction";
import { useSharedFiles } from "@/lib/useSharedFiles";
import { useGitSyncStatus } from "@/lib/useGitSyncStatus";
import { useReviewMode, type FullWindowReview } from "@/lib/useReviewMode";
import { startGitWatch, stopGitWatch } from "@/lib/gitWatch";
import { readGitRepoInfo, readGitStatus, diffPathToFilePath, folderRelativeStatus } from "@/lib/gitRepoInfo";
import {
  readGitDiff,
  readRemoteGitDiff,
  reuseUnchangedFiles,
  stageGitFile,
  unstageGitFile,
  stageRemoteGitFile,
  unstageRemoteGitFile,
  commitGitChanges,
  commitRemoteGitChanges,
  stageAllGitChanges,
  unstageAllGitChanges,
  discardGitFile,
  stageActionOf,
  type ReviewScope,
  type DiffScope,
  type FileDiff,
  type GitDiff,
} from "@/lib/gitDiff";
import { DiffPanel } from "@/components/organisms/DiffPanel";
import { collectLeaves, findInputTarget } from "@/lib/paneTree";
import { FileExplorer } from "@/components/organisms/FileExplorer";
import { GitPanel } from "@/components/organisms/GitPanel";
import { ErrorBoundary } from "@/components/atoms/ErrorBoundary";
import { useRecentFiles } from "@/store/recentFiles";
import { useWorkspaceFileIndex } from "@/store/workspaceFileIndex";
import { useWorkspaceGitSummary } from "@/store/workspaceGitSummary";
import { PreviewPaneBody } from "@/components/organisms/PreviewPaneBody";
import { useAgentTarget, useWorkspaces, TERMINAL_PANE_KINDS } from "@/store/workspaces";
import { useWorkspaceScopedLayoutField } from "@/lib/useWorkspaceScopedLayoutField";
import { PaneTabRail, shouldCollapseTabRail, type PaneTab } from "@/components/molecules/PaneTabRail";
import { PanelHeader } from "@/components/molecules/PanelHeader";
import { RootSwitcher } from "@/components/molecules/RootSwitcher";

export type SectionState<T> = {
  status: "idle" | "loading" | "done" | "error";
  data: T | null;
  error: string | null;
};

/** `base` is the commit that the diff was read from, in the Branch scope only. */
type DiffSection = SectionState<GitDiff> & { base?: string };

const DIFF_NOT_READ: SectionState<GitDiff> = { status: "loading", data: null, error: null };

const idle = <T,>(): SectionState<T> => ({ status: "idle", data: null, error: null });

type Tab = "files" | "git" | "diff" | "preview";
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
  { id: "files", label: "Files", icon: FolderTree },
  { id: "git", label: "Git", icon: GitBranch },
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
  /** The window is too small for a review beside the panes, so a review covers them. */
  fullWindowReview?: boolean;
  /** The panel is a temporary layer over the panes rather than docked beside them. */
  overlay?: boolean;
  onFullWindowReviewChange?: (review: FullWindowReview | null) => void;
  onHide?: () => void;
};

export const WorkspacePanel = memo(function WorkspacePanel({
  workspaceId,
  folder,
  folders,
  remoteHost,
  width,
  fullWindowReview = false,
  overlay = false,
  onFullWindowReviewChange,
  onHide,
}: Props) {
  // All roots of the workspace, primary first — Files/git status/git diff
  // below are scoped to whichever one is selected in the
  // RootSwitcher, not just the primary `folder` (#288).
  const roots = useMemo(() => workspaceRoots({ folder, folders }), [folder, folders]);
  const [storedRoot, setStoredRoot] = useWorkspaceScopedLayoutField("panelActiveRootByWorkspace", workspaceId, folder);
  const activeRoot = roots.includes(storedRoot) ? storedRoot : folder;
  // Scoped per workspace (#274) — this component isn't remounted when
  // switching workspaces, so a plain useState would leak the previous
  // workspace's tab into the new one. Validated against TABS rather than
  // trusted blindly — a stored value that isn't a known tab id (a removed tab
  // such as run/config/skills/tools, or a hand-edited settings.json) would
  // otherwise render every tab section `hidden` with no way back except
  // clicking a tab.
  const [storedTab, setActiveTab] = useWorkspaceScopedLayoutField("panelActiveTabByWorkspace", workspaceId, "files");
  const activeTab = TABS.some((t) => t.id === storedTab) ? (storedTab as Tab) : "files";
  const activeTabRef = useRef(activeTab);
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);
  const { reviewMode, coversPanes, toggleReview, panelRef } = useReviewMode({
    workspaceId,
    activeTab,
    width,
    fullWindowReview,
    overlay,
    onFullWindowReviewChange,
    onHide,
  });

  const recentFiles = useRecentFiles((s) => s.files[workspaceId]) ?? [];
  const addRecentFile = useRecentFiles((s) => s.add);
  const invalidateWorkspaceFiles = useWorkspaceFileIndex((s) => s.invalidate);

  const openFile = useWorkspaces((s) => s.openFile);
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

  const [gitStatus, setGitStatus] = useState<Record<string, string>>({});
  const [gitStatusFailed, setGitStatusFailed] = useState(false);
  // Null until the status is read.
  const [statusPrefix, setStatusPrefix] = useState<string | null>(null);
  const [diffSection, setDiffSection] = useState<DiffSection>(idle);
  const [diffScope, setDiffScope] = useState<ReviewScope>("all");
  const branchBase = useBranchBase(activeRoot, remoteHost, { auto: false });
  const branchBaseFailedRef = useRef(false);
  useEffect(() => {
    branchBaseFailedRef.current = branchBase.error !== null;
  }, [branchBase.error]);
  const { reload: reloadBranchBase } = branchBase;
  const diffBase = diffScope === "branch" ? branchBase.data?.commit ?? undefined : undefined;
  const [diffUpdatedAt, setDiffUpdatedAt] = useState<number | null>(null);
  const [diffSelectRequest, setDiffSelectRequest] = useState<{ path: string; token: number } | null>(null);
  const [hasStagedChanges, setHasStagedChanges] = useState(false);
  const [gitPanelRefreshToken, setGitPanelRefreshToken] = useState(0);
  const rootKey = `${activeRoot}:${remoteHost ?? ""}`;
  const rootKeyRef = useRef(rootKey);
  useEffect(() => {
    rootKeyRef.current = rootKey;
  }, [rootKey]);
  const sync = useGitSyncStatus(activeRoot, remoteHost);
  const { reload: reloadSyncStatus, branch: syncBranch } = sync;
  // A branch without an upstream has no count, so only a commit made here tells
  // that there is something to push.
  const [lastCommit, setLastCommit] = useState<{ rootKey: string; branch: string | null; summary: string } | null>(null);
  const shownCommit = lastCommit?.rootKey === rootKey && lastCommit.branch === syncBranch ? lastCommit : null;
  const allPushed = !!sync.status?.hasUpstream && sync.status.ahead === 0;
  useEffect(() => {
    if (allPushed) setLastCommit((commit) => (commit?.rootKey === rootKey ? null : commit));
  }, [allPushed, rootKey]);
  const unpushed = sync.status?.hasUpstream ? sync.status.ahead : shownCommit ? "unknown" : 0;
  // Diff paths and status keys are repo-root relative; mapping them waits for
  // this root's prefix (and `load`), and is dropped if the root changes first.
  const repoPrefixRef = useRef<Promise<string>>(Promise.resolve(""));
  const loadRepoPrefix = useCallback(() => {
    repoPrefixRef.current = readGitRepoInfo(activeRoot, remoteHost)
      .then((info) => info.repoPrefix)
      .catch((e) => {
        console.warn("Could not read the repo prefix; treating diff paths as folder-relative", e);
        return "";
      });
  }, [activeRoot, remoteHost]);
  useEffect(loadRepoPrefix, [loadRepoPrefix]);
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

  // Each opening of the review picks its scope once, from an "all" diff and a
  // branch base both read for it, unless the user picks one first.
  const openingRef = useRef(0);
  const [opening, setOpening] = useState<number | null>(null);
  const [openingBase, setOpeningBase] = useState<{ opening: number; hasWork: boolean } | null>(null);
  const [reviewRequests, setReviewRequests] = useState(0);
  const openedForRef = useRef("");
  const scopePickedRef = useRef(false);

  const pickScope = useCallback((scope: ReviewScope) => {
    scopePickedRef.current = true;
    setOpening(null);
    setDiffScope(scope);
    if (scope === "branch") void reloadBranchBase();
  }, [reloadBranchBase]);

  const jumpToDiff = useCallback((path: string) => {
    // Reset to "all" so the requested file — which may only be staged,
    // only unstaged, or untracked — is guaranteed to be in the list DiffPanel
    // is about to search; a scope left over from a previous visit could
    // otherwise exclude it and silently strand the request.
    pickScope("all");
    setActiveTab("diff");
    withRepoPrefix(Promise.resolve(), (prefix) =>
      setDiffSelectRequest((prev) => ({ path: `${prefix}${path}`, token: (prev?.token ?? 0) + 1 })),
    );
  }, [pickScope, setActiveTab, withRepoPrefix]);

  const openFileFromDiff = useCallback((path: string) => {
    const name = path.split("/").pop()!;
    withRepoPrefix(Promise.resolve(), (prefix) => {
      const file = { name, path: diffPathToFilePath(activeRoot, path, prefix) };
      openFile(workspaceId, file);
      addRecentFile(workspaceId, file);
      setActiveTab("files");
    });
  }, [workspaceId, activeRoot, withRepoPrefix, openFile, addRecentFile, setActiveTab]);

  const fetchGitStatus = useCallback(() => {
    withRepoPrefix(
      readGitStatus(activeRoot, remoteHost),
      (prefix, status) => {
        setGitStatus(folderRelativeStatus(status, prefix));
        setStatusPrefix(prefix);
        setGitStatusFailed(false);
      },
      () => {
        setGitStatus((prev) => (Object.keys(prev).length === 0 ? prev : {}));
        setGitStatusFailed(true);
      },
    );
  }, [activeRoot, remoteHost, withRepoPrefix]);

  const gitStatusFailedRef = useRef(gitStatusFailed);
  useEffect(() => {
    gitStatusFailedRef.current = gitStatusFailed;
  }, [gitStatusFailed]);

  // Nothing else re-reads a failed status on a remote workspace, so a diff that
  // loads (the host is back) does. The prefix may have failed along with it.
  const retryFailedStatus = useCallback(() => {
    if (!gitStatusFailedRef.current) return;
    loadRepoPrefix();
    fetchGitStatus();
  }, [loadRepoPrefix, fetchGitStatus]);

  // Guards against an in-flight fetch from a since-superseded folder/scope
  // (e.g. rapid scope toggling, or a workspace switch mid-request) landing
  // after a newer one and clobbering its result.
  const diffRequestIdRef = useRef(0);
  const lastDiffRef = useRef<GitDiff | null>(null);
  const uncommittedReadRef = useRef(0);

  // The summary shown elsewhere is about uncommitted work, which a diff of the branch does not tell apart.
  const readUncommitted = useCallback(async () => {
    const readId = ++uncommittedReadRef.current;
    try {
      const files = await (remoteHost ? readRemoteGitDiff(remoteHost, activeRoot, "all") : readGitDiff(activeRoot, "all"));
      if (uncommittedReadRef.current !== readId) return;
      useWorkspaceGitSummary.getState().setSummary(workspaceId, files);
      setHasStagedChanges(files.some((f) => f.staged));
    } catch {
      if (uncommittedReadRef.current === readId) useWorkspaceGitSummary.getState().clear(workspaceId);
    }
  }, [activeRoot, remoteHost, workspaceId]);
  // A background fetch that finds nothing new renders nothing.
  const fetchGitDiff = useCallback(async ({ background = false } = {}) => {
    const requestId = ++diffRequestIdRef.current;
    if (diffScope === "branch" && !diffBase) {
      // Like a diff that failed, a base that could not be read is tried again by the poll.
      if (background && branchBaseFailedRef.current) await reloadBranchBase();
      return;
    }
    if (diffScope !== "branch") uncommittedReadRef.current++;
    const applyIfCurrent = async (fetched: GitDiff) => {
      if (diffRequestIdRef.current === requestId) {
        const files = reuseUnchangedFiles(lastDiffRef.current, fetched);
        const unchanged = files === lastDiffRef.current;
        // The effect on `diffSection.status` does not see a fetch that leaves it at "done".
        if (background && lastDiffRef.current) retryFailedStatus();
        lastDiffRef.current = files;
        setDiffSection((prev) =>
          prev.status === "done" && prev.data === files && prev.base === diffBase
            ? prev
            : { status: "done", data: files, error: null, base: diffBase },
        );
        // "Updated ..." is only precise to the minute, so it stays right.
        const now = Date.now();
        setDiffUpdatedAt((prev) => (unchanged && prev !== null && now - prev < 30_000 ? prev : now));
        if (diffScope !== "branch") useWorkspaceGitSummary.getState().setSummary(workspaceId, files);
        // The "unstaged" scope forces every entry's `staged` flag to false, so
        // it can't tell "nothing staged" apart from "staged files exist but
        // aren't shown here" — only trust "all"/"staged" fetches to update this.
        if (diffScope !== "unstaged" && diffScope !== "branch") setHasStagedChanges(files.some((f) => f.staged));
        // Nothing watches a remote repository, and reading its counts with every poll would cost SSH calls.
        // Awaited by the poll, so that a slow host is not asked again meanwhile.
        if (background && remoteHost && !unchanged) {
          if (diffScope === "branch") fetchGitStatus();
          await Promise.all([reloadSyncStatus(), ...(diffScope === "branch" ? [reloadBranchBase(), readUncommitted()] : [])]);
        }
      }
    };
    const applyErrorIfCurrent = (e: unknown) => {
      if (diffRequestIdRef.current !== requestId) return;
      lastDiffRef.current = null;
      setDiffSection({ status: "error", data: null, error: parseError(e), base: diffBase });
      if (diffScope !== "branch") useWorkspaceGitSummary.getState().clear(workspaceId);
    };
    // Carry the previous error forward into "loading" (rather than clearing it) so
    // DiffPanel can keep showing the error through a repeat fetch — a
    // persistently unreachable remote host would otherwise flicker skeleton <-> error
    // every 5s — while still marking the fetch in flight (button disabled).
    // `data: prev.data` also reuses the same array reference while a fetch is merely
    // in flight (only `applyIfCurrent` below ever produces a new one) — DiffPanel's
    // selectRequest effect relies on that identity to tell "no new list has landed
    // yet" apart from "a genuinely new list arrived with no match".
    setDiffSection((prev) => (background && prev.status === "done" ? prev : { ...prev, status: "loading" }));
    const diffArgs: [DiffScope, string?] = diffScope === "branch" ? ["all", diffBase] : [diffScope];
    const fetcher = remoteHost
      ? readRemoteGitDiff(remoteHost, activeRoot, ...diffArgs)
      : readGitDiff(activeRoot, ...diffArgs);
    return fetcher.then(applyIfCurrent).catch(applyErrorIfCurrent);
  }, [activeRoot, remoteHost, diffScope, diffBase, workspaceId, retryFailedStatus, reloadSyncStatus, fetchGitStatus, reloadBranchBase, readUncommitted]);
  const readUncommittedRef = useRef(readUncommitted);
  const diffScopeRef = useRef(diffScope);
  useEffect(() => {
    readUncommittedRef.current = readUncommitted;
    diffScopeRef.current = diffScope;
  }, [readUncommitted, diffScope]);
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
    void reloadSyncStatus();
    if (diffScope === "branch") fetchGitStatus();
    const branchReads = diffScope === "branch" ? [reloadBranchBase(), readUncommitted()] : [];
    void Promise.all([fetchGitDiff(), ...branchReads]).finally(() => setManualDiffRefreshing(false));
  }, [diffScope, fetchGitDiff, fetchGitStatus, reloadSyncStatus, reloadBranchBase, readUncommitted]);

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
      if (diffScope === "branch") return;
      const unstages = stageActionOf(file, diffScope) === "unstage";
      const action = unstages
        ? remoteHost
          ? unstageRemoteGitFile(remoteHost, activeRoot, file.path)
          : unstageGitFile(activeRoot, file.path)
        : remoteHost
          ? stageRemoteGitFile(remoteHost, activeRoot, file.path)
          : stageGitFile(activeRoot, file.path);
      // Staging the rest can undo what was staged (a new file, deleted since).
      runWorkingTreeAction(action, unstages || file.partlyStaged ? refreshStagedState : markStaged);
    },
    [activeRoot, remoteHost, diffScope, runWorkingTreeAction, markStaged, refreshStagedState],
  );

  const handleStageAll = useCallback(
    () => runWorkingTreeAction(stageAllGitChanges(activeRoot, remoteHost), () => {
        markStaged();
        refreshStagedState();
      }),
    [activeRoot, remoteHost, runWorkingTreeAction, markStaged, refreshStagedState],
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
        .then(async () => {
          // Before the bar turns into Push, so that it opens with the right count.
          const branch = (await reloadSyncStatus()) ?? syncBranch;
          setLastCommit({ rootKey, branch, summary });
          if (rootKeyRef.current !== rootKey) return;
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
    [activeRoot, remoteHost, rootKey, syncBranch, reloadSyncStatus, fetchGitStatus, fetchGitDiff],
  );

  const handlePush = useCallback(async () => {
    const where = workspaceRootLabel(workspaceId, activeRoot);
    const pushOfferedBranch = async () => {
      const branch = await readCurrentGitBranch(activeRoot, remoteHost);
      if (branch && !syncBranch) {
        throw new Error(`Nothing was pushed: the branch was not known. It is ${branch}: push again to go on.`);
      }
      if (branch !== syncBranch) {
        throw new Error(`Nothing was pushed: ${branch ? `the branch is now ${branch}` : "no branch is checked out"}.`);
      }
      await pushGitBranch(activeRoot, remoteHost);
    };
    if (!(await runGitSyncAction(where, pushOfferedBranch, reloadSyncStatus))) return;
    setLastCommit((commit) => (commit?.rootKey === rootKey ? null : commit));
    setGitPanelRefreshToken((t) => t + 1);
    toast.success("Pushed", { description: where });
    // The base of a branch can be what was just pushed to.
    if (diffScopeRef.current === "branch") void reloadBranchBase();
  }, [workspaceId, activeRoot, remoteHost, rootKey, syncBranch, reloadSyncStatus, reloadBranchBase]);

  // On workspace change: reset everything
  useEffect(() => {
    setGitStatus({});
    setGitStatusFailed(false);
    setStatusPrefix(null);
    setDiffSection(idle());
    lastDiffRef.current = null;
    setDiffUpdatedAt(null);
    setDiffSelectRequest(null);
    setHasStagedChanges(false);
    setManualDiffRefreshing(false);
    // Invalidate any in-flight diff fetch from the previous workspace so it
    // can't repopulate diffSection after this reset.
    diffRequestIdRef.current++;
    stagedRequestIdRef.current++;
    uncommittedReadRef.current++;
    // Defer git status so it doesn't compete with the initial render
    const t = setTimeout(fetchGitStatus, 300);
    return () => clearTimeout(t);
  }, [fetchGitStatus]);

  useEffect(() => {
    const onReveal = (e: Event) => {
      const { workspaceId: revealed, tab } = (e as CustomEvent<PanelRevealDetail>).detail;
      if (revealed !== workspaceId || tab !== "diff") return;
      setDiffScope("all");
      setReviewRequests((n) => n + 1);
    };
    window.addEventListener(PANEL_REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(PANEL_REVEAL_EVENT, onReveal);
  }, [workspaceId]);

  useEffect(() => {
    const openedFor = JSON.stringify([workspaceId, rootKey, reviewRequests]);
    if (openedForRef.current !== openedFor) {
      openedForRef.current = openedFor;
      scopePickedRef.current = false;
      setDiffScope("all");
      setOpening(null);
    } else if (activeTab === "diff" && diffScopeRef.current === "branch") {
      void reloadBranchBase();
      return;
    }
    if (activeTab !== "diff" || scopePickedRef.current) return;
    const id = ++openingRef.current;
    setOpening(id);
    void reloadBranchBase().then((base) => {
      if (openingRef.current === id) setOpeningBase({ opening: id, hasWork: hasCommittedWork(base) });
    });
  }, [activeTab, workspaceId, rootKey, reviewRequests, reloadBranchBase]);

  // Nothing reads the status of a remote folder again by itself, and Branch marks files with it.
  useEffect(() => {
    if (remoteHost && activeTab === "diff" && diffScope === "branch") fetchGitStatus();
  }, [remoteHost, activeTab, diffScope, fetchGitStatus]);

  useEffect(() => {
    if (activeTab === "diff") {
      void fetchGitDiff();
    }
  }, [activeTab, fetchGitDiff, reviewRequests]);

  useEffect(() => {
    // The fetch above makes an older diff "loading" along with the new opening.
    if (opening === null) return;
    if (diffSection.status !== "done" && diffSection.status !== "error") return;
    const isClean = diffSection.data?.length === 0 && !diffSection.data.untrackedError;
    if (isClean && openingBase?.opening !== opening) return;
    if (isClean && openingBase?.hasWork) setDiffScope("branch");
    setOpening(null);
  }, [opening, openingBase, diffSection]);

  // useGitSyncStatus reads a root that has just been shown by itself.
  const syncReadForRef = useRef({ activeTab, reloadSyncStatus });
  useEffect(() => {
    const previous = syncReadForRef.current;
    syncReadForRef.current = { activeTab, reloadSyncStatus };
    if (activeTab === "diff" && previous.activeTab !== "diff" && previous.reloadSyncStatus === reloadSyncStatus) {
      void reloadSyncStatus();
    }
  }, [activeTab, reloadSyncStatus]);

  useEffect(() => {
    if (gitStatusFailed && diffSection.status === "done") retryFailedStatus();
  }, [gitStatusFailed, diffSection.status, retryFailedStatus]);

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
        void reloadSyncStatus();
        invalidateWorkspaceFiles(workspaceId);
        if (activeTabRef.current !== "diff") return;
        void fetchGitDiffRef.current({ background: true });
        if (diffScopeRef.current !== "branch") return;
        void reloadBranchBase();
        void readUncommittedRef.current();
      }, 500);
    });
    return () => {
      if (debounce) clearTimeout(debounce);
      stopGitWatch(activeRoot).catch(() => {});
      unlistenPromise.then((fn) => fn());
    };
  }, [activeRoot, remoteHost, fetchGitStatus, reloadSyncStatus, reloadBranchBase, workspaceId, invalidateWorkspaceFiles]);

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
        await fetchGitDiffRef.current({ background: true });
        if (!cancelled) scheduleNext();
      }, 5000);
    };
    scheduleNext();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [remoteHost, activeTab]);

  // Named equivalent of dragging a file onto a terminal pane (FileExplorer's
  // drag-to-terminal, quoted the same way by `quotePathForShell`) — reaches
  // the target pane through the same session-scoped window event Terminal.tsx
  // already listens for, since this component has no direct reference to
  // that pane's xterm instance.
  const handleInsertIntoTerminal = (path: string) => {
    const state = useWorkspaces.getState();
    // `activeSessionId` tracks whichever pane is focused, including a file or
    // log viewer with no PTY at all — `lastFocusedTerminalPane` is the store's
    // own answer to "which pane would actually receive typed input", but it's
    // in-memory only and isn't re-seeded for a terminal pane restored alongside a non-terminal active
    // one — so a workspace just reopened with, say, a file pane focused
    // falls back to whichever terminal-kind leaf the layout still has.
    const target = findInputTarget(state.layouts[workspaceId], state.lastFocusedTerminalPane[workspaceId], (s) =>
      TERMINAL_PANE_KINDS.has(s.kind),
    );
    if (!target) {
      toast.error("No terminal to insert into");
      return;
    }
    window.dispatchEvent(new CustomEvent(`insert-text:${target.sessionId}`, { detail: quotePathForShell(path) }));
  };

  const uncommitted = useMemo(
    () => (gitStatusFailed || statusPrefix === null ? null : new Set(Object.keys(gitStatus).map((path) => `${statusPrefix}${path}`))),
    [gitStatus, gitStatusFailed, statusPrefix],
  );
  const branchReview: BranchReview = { folder: activeRoot, remoteHost, base: branchBase.data, uncommitted };
  let shownDiff: SectionState<GitDiff> = diffSection;
  if (diffScope === "branch" && branchBase.error) {
    shownDiff = { status: "error", data: null, error: parseError(branchBase.error) };
  } else if (diffSection.base !== diffBase || (diffScope === "branch" && !diffBase)) {
    // It was read from another commit, so it would pass for what this scope shows.
    shownDiff = DIFF_NOT_READ;
  } else if (opening !== null && diffSection.data?.length === 0 && !diffSection.data.untrackedError) {
    // "No changes" may be about to give way to the branch.
    shownDiff = DIFF_NOT_READ;
  }

  const sharedFiles = useSharedFiles(workspaceId, activeRoot, activeTab === "diff");
  const agentTarget = useAgentTarget(workspaceId);
  const sendReview = async (brief: string) => {
    if (!agentTarget) return;
    await pasteIntoSession(agentTarget, brief);
    focusActivePane(agentTarget.sessionId);
  };

  const changedFileCount = gitStatusFailed ? ("unknown" as const) : Object.keys(gitStatus ?? {}).length;
  const tabs = useMemo(
    () => TABS.map((t) => (t.id === "diff" ? { ...t, badge: changedFileCount } : t)),
    [changedFileCount],
  );

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      aria-label="Workspace tools"
      className={cn(
        "flex shrink-0 flex-col overflow-hidden outline-none",
        coversPanes ? "absolute inset-0 z-30 bg-background" : "h-full bg-card/40",
      )}
      style={{ width: coversPanes ? undefined : width }}
    >
      <PaneTabRail
        tabs={tabs}
        activeTab={activeTab}
        onSelect={(tab) => setActiveTab(tab as Tab)}
        collapsed={!coversPanes && shouldCollapseTabRail(width)}
      />
      {roots.length > 1 && (
        <RootSwitcher roots={roots} activeRoot={activeRoot} onSelect={setStoredRoot} />
      )}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      {/* Files tab — kept mounted so navigation state survives tab switches */}
      <div
        {...tabPanelProps("files")}
        className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "files" && "hidden")}
      >
        <PanelHeader title="Explorer" />
        <ErrorBoundary label="Explorer error">
          <FileExplorer
            key={rootKey}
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
            key={rootKey}
            folder={activeRoot}
            remoteHost={remoteHost}
            workspaceId={workspaceId}
            sync={sync}
            refreshToken={gitPanelRefreshToken}
          />
        </ErrorBoundary>
      </div>
      {/* Diff tab — the changes of the selected root, uncommitted or since its branch left its base */}
      <div
        {...tabPanelProps("diff")}
        className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "diff" && "hidden")}
      >
        <DiffPanel
          workspaceId={workspaceId}
          files={shownDiff.data}
          status={shownDiff.status}
          error={shownDiff.error}
          scope={diffScope}
          onScopeChange={pickScope}
          branchReview={branchReview}
          onBaseChosen={reloadBranchBase}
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
          unpushed={unpushed}
          branch={syncBranch}
          committedSummary={shownCommit?.summary}
          onPush={handlePush}
          rootKey={rootKey}
          onSendReview={sendReview}
          reviewTarget={agentTarget?.label ?? null}
          reviewMode={reviewMode}
          coversPanes={coversPanes}
          onToggleReview={toggleReview}
          sharedFiles={sharedFiles}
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
});
