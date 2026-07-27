import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { parseError } from "@/lib/error";
import { localOrRemote } from "@/lib/workspaceIpc";
import { readGitDiff, readRemoteGitDiff, type FileDiff } from "@/lib/gitDiff";
import { DiffPanel } from "@/components/organisms/DiffPanel";
import { collectLeaves } from "@/lib/paneTree";
import { JetBrainsIcon } from "@/components/atoms/JetBrainsIcon";
import { ToolItem } from "@/components/atoms/ToolItem";
import { ToolSection } from "@/components/molecules/ToolSection";
import { FileExplorer } from "@/components/organisms/FileExplorer";
import { ClaudeMdEditor } from "@/components/organisms/ClaudeMdEditor";
import { ErrorBoundary } from "@/components/atoms/ErrorBoundary";
import { useRecentFiles } from "@/store/recentFiles";
import { SkillList } from "@/components/organisms/SkillList";
import { SkillDetail } from "@/components/organisms/SkillDetail";
import { SubagentTree } from "@/components/organisms/SubagentTree";
import { ContextInspector } from "@/components/organisms/ContextInspector";
import { PreviewPaneBody } from "@/components/organisms/PreviewPaneBody";
import { useSkills } from "@/store/skills";
import { useSubagents } from "@/store/subagents";
import { useWorkspaces } from "@/store/workspaces";
import { WorkspaceConfigPanel } from "@/components/organisms/WorkspaceConfigPanel";
import { AccountPicker } from "@/components/molecules/AccountPicker";
import type { SubagentNode } from "@/lib/subagentTree";
import { AddLogPaneField } from "@/components/molecules/AddLogPaneField";
import { buildSshWrapArgs } from "@/lib/agents";
import type { PaneCommandSpec } from "@/lib/workspaceTypes";
import { PaneTabRail, type PaneTab } from "@/components/molecules/PaneTabRail";

type NpmScript = { name: string; command: string };
type NpmScriptsData = { package_manager: string; scripts: NpmScript[] };
type RunConfig = { run_command: string; run_args_prefix: string[] };

type SectionState<T> = {
  status: "idle" | "loading" | "done" | "error";
  data: T | null;
  error: string | null;
};

const idle = <T,>(): SectionState<T> => ({ status: "idle", data: null, error: null });

type Tab = "tools" | "files" | "skills" | "agents" | "claude.md" | "context" | "diff" | "preview";
const TABS: PaneTab[] = [
  { id: "tools", glyph: ">" },
  { id: "files", glyph: "/" },
  { id: "skills", glyph: "*" },
  { id: "agents", glyph: "◆" },
  { id: "claude.md", glyph: "§" },
  { id: "context", glyph: "≡" },
  { id: "diff", glyph: "±" },
  { id: "preview", glyph: "◎" },
];

const NO_SUBAGENTS: SubagentNode[] = [];

type Props = {
  workspaceId: string;
  folder: string;
  remoteHost?: string;
  width: number;
  /** The pane currently focused in this workspace — subagents are tracked
   * per session (each pane runs its own Claude Code conversation), so the
   * "agents" tab reflects whichever pane is active, not the workspace as a
   * whole. */
  activeSessionId?: string;
  onRunScript: (spec: PaneCommandSpec) => void;
  onRunLog: (spec: PaneCommandSpec) => void;
};

export function WorkspacePanel({
  workspaceId,
  folder,
  remoteHost,
  width,
  activeSessionId,
  onRunScript,
  onRunLog,
}: Props) {
  const [activeTab, setActiveTab] = useState<Tab>("tools");
  const activeTabRef = useRef(activeTab);
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);
  const [filter, setFilter] = useState("");
  const [jbError, setJbError] = useState<string | null>(null);
  const [jbHint, setJbHint] = useState(false);
  const [selectedSkill, setSelectedSkill] = useState<string | null>(null);
  const skillRows = useSkills((s) => s.rows);
  const skillStatus = useSkills((s) => s.status);
  const skillServerAvailable = useSkills((s) => s.serverAvailable);
  const viewSkills = useSkills((s) => s.view);
  const refreshSkills = useSkills((s) => s.refresh);
  const installSkill = useSkills((s) => s.install);
  const updateSkill = useSkills((s) => s.update);
  const uploadSkill = useSkills((s) => s.upload);
  const [filesCurrentPath, setFilesCurrentPath] = useState<string[]>([]);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set(["make"]));

  const recentFiles = useRecentFiles((s) => s.files[workspaceId]) ?? [];
  const addRecentFile = useRecentFiles((s) => s.add);

  const openFile = useWorkspaces((s) => s.openFile);
  const accountId = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.accountId);
  const openFilePath = useWorkspaces((s) => {
    const root = s.layouts[workspaceId]?.root;
    if (!root) return undefined;
    const leaves = collectLeaves(root);
    return leaves.find((l) => l.session.kind === "file")?.session.filePath;
  });
  const focusedSession = useWorkspaces((s) => {
    if (!activeSessionId) return undefined;
    const root = s.layouts[workspaceId]?.root;
    if (!root) return undefined;
    return collectLeaves(root).find((l) => l.session.sessionId === activeSessionId)?.session;
  });
  const subagentNodes =
    useSubagents((s) => (activeSessionId ? s.bySession[activeSessionId] : undefined)) ?? NO_SUBAGENTS;

  const previewUrl = useWorkspaces((s) => s.previewUrls[workspaceId] ?? null);
  const previewDetectedUrl = useWorkspaces((s) => s.previewDetections[workspaceId] ?? null);
  const previewFocusRequest = useWorkspaces((s) => s.previewFocusRequest[workspaceId] ?? 0);
  const openPreviewPane = useWorkspaces((s) => s.openPreviewPane);
  const previewFocusRequestRef = useRef(previewFocusRequest);
  useEffect(() => {
    if (previewFocusRequest !== previewFocusRequestRef.current) {
      previewFocusRequestRef.current = previewFocusRequest;
      setActiveTab("preview");
    }
  }, [previewFocusRequest]);

  const [runConfig, setRunConfig] = useState<RunConfig | null>(null);
  const [npmSection, setNpmSection] = useState<SectionState<NpmScriptsData>>(idle);
  const [makeSection, setMakeSection] = useState<SectionState<string[]>>(idle);
  const [gitStatus, setGitStatus] = useState<Record<string, string>>({});
  const [diffFiles, setDiffFiles] = useState<FileDiff[]>([]);

  // Fetch OS run-config once — it's a pure constant on the Rust side
  useEffect(() => {
    invoke<RunConfig>("read_run_config").then(setRunConfig);
  }, []);

  const fetchNpm = useCallback(() => {
    setNpmSection({ status: "loading", data: null, error: null });
    const [cmd, args] = localOrRemote(remoteHost, "read_npm_scripts", "read_remote_npm_scripts", { folder });
    invoke<NpmScriptsData>(cmd, args)
      .then((data) => setNpmSection({ status: "done", data, error: null }))
      .catch((e) => setNpmSection({ status: "error", data: null, error: parseError(e) }));
  }, [folder, remoteHost]);

  const fetchMake = useCallback(() => {
    setMakeSection({ status: "loading", data: null, error: null });
    const [cmd, args] = localOrRemote(remoteHost, "read_make_targets", "read_remote_make_targets", { folder });
    invoke<string[]>(cmd, args)
      .then((data) => setMakeSection({ status: "done", data, error: null }))
      .catch((e) => setMakeSection({ status: "error", data: null, error: parseError(e) }));
  }, [folder, remoteHost]);

  const fetchGitStatus = useCallback(() => {
    const [cmd, args] = localOrRemote(remoteHost, "read_git_status", "read_remote_git_status", { folder });
    invoke<Record<string, string>>(cmd, args)
      .then(setGitStatus)
      .catch(() => setGitStatus({}));
  }, [folder, remoteHost]);

  const fetchGitDiff = useCallback(() => {
    const fetcher = remoteHost ? readRemoteGitDiff(remoteHost, folder) : readGitDiff(folder);
    fetcher.then(setDiffFiles).catch(() => setDiffFiles([]));
  }, [folder, remoteHost]);

  // On workspace change: reset everything and auto-fetch npm (it starts expanded)
  useEffect(() => {
    setFilter("");
    setSelectedSkill(null);
    setFilesCurrentPath([]);
    setCollapsedGroups(new Set(["make"]));
    setMakeSection(idle());
    setGitStatus({});
    setDiffFiles([]);
    fetchNpm();
    // Defer git status so it doesn't compete with the initial render
    const t = setTimeout(fetchGitStatus, 300);
    return () => clearTimeout(t);
  }, [fetchNpm, fetchGitStatus]);

  useEffect(() => {
    if (activeTab === "skills" || activeTab === "context") {
      viewSkills(workspaceId, folder, remoteHost ?? null);
    }
    if (activeTab === "diff") {
      fetchGitDiff();
    }
  }, [activeTab, viewSkills, workspaceId, folder, remoteHost, fetchGitDiff]);

  // Watch local filesystem for changes and refresh git data automatically
  useEffect(() => {
    if (remoteHost) return;
    invoke("start_git_watch", { folder }).catch(() => {});
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const unlistenPromise = listen<string>("git-changed", (event) => {
      if (event.payload !== folder) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        fetchGitStatus();
        if (activeTabRef.current === "diff") fetchGitDiff();
      }, 500);
    });
    return () => {
      if (debounce) clearTimeout(debounce);
      invoke("stop_git_watch", { folder }).catch(() => {});
      unlistenPromise.then((fn) => fn());
    };
  }, [folder, remoteHost, fetchGitStatus, fetchGitDiff]);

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

  const handleOpenJetBrains = async () => {
    try {
      await invoke("open_in_jetbrains", { folder, remoteHost: remoteHost ?? null });
      if (remoteHost) {
        setJbHint(true);
        setTimeout(() => setJbHint(false), 6000);
      }
    } catch (e) {
      setJbError(parseError(e));
      setTimeout(() => setJbError(null), 4000);
    }
  };

  const runInvocation = (name: string, invocation: string, target: (spec: PaneCommandSpec) => void = onRunScript) => {
    if (remoteHost) {
      const safeFolder = folder.replace(/'/g, "'\\''");
      target({
        name,
        command: "ssh",
        args: buildSshWrapArgs(remoteHost, `bash -il -c "cd '${safeFolder}' && ${invocation}"`, { interactive: true }),
        cwd: undefined,
      });
    } else {
      if (!runConfig) return;
      target({
        name,
        command: runConfig.run_command,
        args: [...runConfig.run_args_prefix, invocation],
        cwd: folder,
      });
    }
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

  const hasAnyItems =
    (npmSection.data?.scripts.length ?? 0) > 0 ||
    (makeSection.data?.length ?? 0) > 0;

  const bothDoneEmpty =
    npmSection.status === "done" &&
    makeSection.status === "done" &&
    filteredScripts.length === 0 &&
    filteredTargets.length === 0;

  return (
    <aside className="flex h-full shrink-0 overflow-hidden bg-card/40" style={{ width }}>
      <PaneTabRail
        tabs={TABS}
        activeTab={activeTab}
        onSelect={(tab) => {
          setActiveTab(tab as Tab);
          if (tab === "files" && filesCurrentPath.length === 0) {
            const firstModified = Object.keys(gitStatus)[0];
            if (firstModified) {
              const parts = firstModified.split("/");
              if (parts.length > 1) setFilesCurrentPath(parts.slice(0, -1));
            }
          }
        }}
        utility={
          <button
            type="button"
            onClick={handleOpenJetBrains}
            title={remoteHost ? `Open in JetBrains Gateway (${remoteHost})` : "Open in JetBrains"}
            className="mx-2 mb-1 flex items-center gap-2 rounded px-1 py-1.5 font-mono text-muted-foreground/40 transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            <JetBrainsIcon className="size-3.5 shrink-0" />
            <span className="truncate text-[9px] tracking-[0.08em] uppercase">Open in IDEA</span>
          </button>
        }
      />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      {jbError && (
        <p className="shrink-0 px-4 pb-2 pt-1 font-mono text-[10px] text-destructive/60" title={jbError}>
          JetBrains not found.
        </p>
      )}
      {jbHint && (
        <div className="mx-3 mb-1 mt-2 shrink-0 rounded border border-border bg-muted/20 px-2 py-1.5">
          <p className="font-mono text-[9px] leading-relaxed text-muted-foreground/60">
            Gateway opened. New Connection → SSH:<br />
            <span className="text-foreground/70">{remoteHost}</span>
            <br />
            <span className="text-foreground/70">{folder}</span>
          </p>
        </div>
      )}

      {/* Tools tab */}
      <div className={cn("flex flex-col overflow-hidden", activeTab === "tools" ? "flex-1" : "hidden")}>
        {hasAnyItems && (
          <div className="shrink-0 px-3 pb-1 pt-2">
            <div className="flex items-center gap-1.5 rounded border border-border bg-muted/20 px-2 py-1">
              <Search className="size-2.5 shrink-0 text-muted-foreground/40" />
              <input
                id="tools-filter"
                aria-label="Filter tools"
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter…"
                className="min-w-0 flex-1 bg-transparent font-mono text-[10px] text-foreground outline-none placeholder:text-muted-foreground/30"
              />
            </div>
          </div>
        )}
        <div className="flex-1 overflow-y-auto">
          <div className="flex flex-col gap-2 px-2 pt-2">
            <AccountPicker workspaceId={workspaceId} remoteHost={remoteHost} accountId={accountId} />
            {!remoteHost && (
              <WorkspaceConfigPanel workspaceId={workspaceId} folder={folder} onRun={runInvocation} />
            )}
            <AddLogPaneField onAdd={handleAddLog} />
          </div>
          {bothDoneEmpty ? (
            <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/30">
              {filter ? "No matches." : "No tools found."}
            </p>
          ) : (
            <div className="flex flex-col gap-2 px-2 pt-2">
              <ToolSection
                label={`${npmSection.data?.package_manager ?? "npm"} scripts`}
                status={npmSection.status}
                error={npmSection.error}
                collapsed={collapsedGroups.has("npm") && !filter}
                isEmpty={filteredScripts.length === 0}
                emptyLabel={filter ? "No matches." : "No scripts."}
                onToggle={() => handleToggleSection("npm")}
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
              >
                {filteredTargets.map((target) => (
                  <ToolItem
                    key={target}
                    label={target}
                    onClick={() => handleRun("make", target)}
                  />
                ))}
              </ToolSection>
            </div>
          )}
        </div>
      </div>

      {/* Files tab — kept mounted so navigation state survives tab switches */}
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "files" && "hidden")}>
        <ErrorBoundary label="Explorer error">
          <FileExplorer
            key={`${folder}:${remoteHost ?? ""}`}
            folder={folder}
            remoteHost={remoteHost}
            currentPath={filesCurrentPath}
            onNavigate={setFilesCurrentPath}
            onFileSelect={(f) => {
              openFile(workspaceId, f);
              addRecentFile(workspaceId, f);
            }}
            selectedPath={openFilePath}
            gitStatus={gitStatus}
            recentFiles={recentFiles}
          />
        </ErrorBoundary>
      </div>
      {/* CLAUDE.md tab — kept mounted so edits survive tab switches */}
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "claude.md" && "hidden")}>
        <ErrorBoundary label="CLAUDE.md editor error">
          <ClaudeMdEditor folder={folder} remoteHost={remoteHost} />
        </ErrorBoundary>
      </div>
      {/* Skills tab */}
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "skills" && "hidden")}>
        {selectedSkill ? (
          (() => {
            const skill = skillRows.find((r) => r.name === selectedSkill);
            if (!skill) return null;
            return (
              <SkillDetail
                skill={skill}
                serverAvailable={skillServerAvailable}
                onBack={() => setSelectedSkill(null)}
                onInstall={(scope) => installSkill(skill.name, scope, folder, remoteHost ?? null)}
                onUpdate={(scope) => updateSkill(skill.name, scope, folder, remoteHost ?? null)}
                onUpload={(scope) => uploadSkill(skill.name, scope, folder, skill.description, remoteHost ?? null)}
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
      {/* Agents tab — per-session subagent (Task tool) status tree */}
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "agents" && "hidden")}>
        <SubagentTree nodes={subagentNodes} parentBlocked={focusedSession?.status === "blocked"} />
      </div>
      {/* Diff tab — uncommitted working-tree changes for this pane's folder */}
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "diff" && "hidden")}>
        <DiffPanel files={diffFiles} />
      </div>
      {/* Preview tab — floating-browser controls only; the rendered page itself
          lives in a separate OS window (#224), not inside this panel. Always
          mounted (CSS-hidden only) so switching tabs doesn't tear down the
          preview window via usePreviewIpc's unmount cleanup. */}
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "preview" && "hidden")}>
        <PreviewPaneBody
          paneId={workspaceId}
          workspaceId={workspaceId}
          folder={folder}
          url={previewUrl}
          detectedUrl={previewDetectedUrl}
          remoteHost={remoteHost}
          onOpenUrl={(url) => openPreviewPane(workspaceId, url)}
        />
      </div>
      {/* Context tab — read-only inspector, mounted only while active since it
          drives a live fs watch tied to the focused session's transcript. */}
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "context" && "hidden")}>
        {activeTab === "context" && (
          remoteHost ? (
            <div className="flex flex-1 items-center justify-center px-4">
              <p className="text-center font-mono text-[10px] text-muted-foreground/30">
                Context inspection isn't available for remote sessions yet.
              </p>
            </div>
          ) : (
            <ContextInspector
              sessionId={focusedSession?.sessionId}
              cwd={folder}
              claudeSessionId={focusedSession?.kind === "agent" ? focusedSession.claudeSessionId : undefined}
              skills={skillRows}
              skillsStatus={skillStatus}
            />
          )
        )}
      </div>
      </div>
    </aside>
  );
}
