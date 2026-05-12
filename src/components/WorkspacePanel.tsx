import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Clock, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { JetBrainsIcon } from "@/components/atoms/JetBrainsIcon";
import { ToolItem } from "@/components/atoms/ToolItem";
import { ToolSection } from "@/components/molecules/ToolSection";
import { FileExplorer } from "@/components/organisms/FileExplorer";
import { CodeViewer } from "@/components/organisms/CodeViewer";
import { ErrorBoundary } from "@/components/atoms/ErrorBoundary";
import { GitDiffViewer } from "@/components/organisms/GitDiffViewer";
import { EnvEditor } from "@/components/organisms/EnvEditor";
import { useRecentFiles } from "@/store/recentFiles";

type NpmScript = { name: string; command: string };
type NpmScriptsData = { package_manager: string; scripts: NpmScript[] };
type RunConfig = { run_command: string; run_args_prefix: string[] };

type SectionState<T> = {
  status: "idle" | "loading" | "done" | "error";
  data: T | null;
  error: string | null;
};

const idle = <T,>(): SectionState<T> => ({ status: "idle", data: null, error: null });

type Tab = "tools" | "files" | "git" | "env";
const TABS: Tab[] = ["tools", "files", "git", "env"];

type Props = {
  workspaceId: string;
  folder: string;
  remoteHost?: string;
  width: number;
  env: Record<string, string>;
  onRunScript: (spec: { name: string; command: string; args: string[]; cwd: string | undefined }) => void;
  onUpdateEnv: (env: Record<string, string>) => void;
};

export function WorkspacePanel({ workspaceId, folder, remoteHost, width, env, onRunScript, onUpdateEnv }: Props) {
  const [activeTab, setActiveTab] = useState<Tab>("tools");
  const activeTabRef = useRef<Tab>("tools");
  useEffect(() => { activeTabRef.current = activeTab; }, [activeTab]);
  const [filter, setFilter] = useState("");
  const [jbError, setJbError] = useState<string | null>(null);
  const [jbHint, setJbHint] = useState(false);
  const [selectedFile, setSelectedFile] = useState<{ name: string; path: string } | null>(null);
  const [filesCurrentPath, setFilesCurrentPath] = useState<string[]>([]);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set(["make"]));

  const recentFiles = useRecentFiles((s) => s.files[workspaceId] ?? []);
  const addRecentFile = useRecentFiles((s) => s.add);

  const [runConfig, setRunConfig] = useState<RunConfig | null>(null);
  const [npmSection, setNpmSection] = useState<SectionState<NpmScriptsData>>(idle);
  const [makeSection, setMakeSection] = useState<SectionState<string[]>>(idle);
  const [gitSection, setGitSection] = useState<SectionState<string>>(idle);
  const [gitStatus, setGitStatus] = useState<Record<string, string>>({});

  // Fetch OS run-config once — it's a pure constant on the Rust side
  useEffect(() => {
    invoke<RunConfig>("read_run_config").then(setRunConfig);
  }, []);

  const fetchNpm = useCallback(() => {
    setNpmSection({ status: "loading", data: null, error: null });
    const [cmd, args] = remoteHost
      ? (["read_remote_npm_scripts", { host: remoteHost, folder }] as const)
      : (["read_npm_scripts", { folder }] as const);
    invoke<NpmScriptsData>(cmd, args)
      .then((data) => setNpmSection({ status: "done", data, error: null }))
      .catch((e) => setNpmSection({ status: "error", data: null, error: String(e) }));
  }, [folder, remoteHost]);

  const fetchMake = useCallback(() => {
    setMakeSection({ status: "loading", data: null, error: null });
    const [cmd, args] = remoteHost
      ? (["read_remote_make_targets", { host: remoteHost, folder }] as const)
      : (["read_make_targets", { folder }] as const);
    invoke<string[]>(cmd, args)
      .then((data) => setMakeSection({ status: "done", data, error: null }))
      .catch((e) => setMakeSection({ status: "error", data: null, error: String(e) }));
  }, [folder, remoteHost]);

  const fetchGit = useCallback(() => {
    setGitSection({ status: "loading", data: null, error: null });
    const [cmd, args] = remoteHost
      ? (["read_remote_git_diff", { host: remoteHost, folder }] as const)
      : (["read_git_diff", { folder }] as const);
    invoke<string>(cmd, args)
      .then((data) => setGitSection({ status: "done", data: data || null, error: null }))
      .catch((e) => setGitSection({ status: "error", data: null, error: String(e) }));
  }, [folder, remoteHost]);

  const fetchGitStatus = useCallback(() => {
    const [cmd, args] = remoteHost
      ? (["read_remote_git_status", { host: remoteHost, folder }] as const)
      : (["read_git_status", { folder }] as const);
    invoke<Record<string, string>>(cmd, args)
      .then(setGitStatus)
      .catch(() => setGitStatus({}));
  }, [folder, remoteHost]);

  // On workspace change: reset everything and auto-fetch npm (it starts expanded)
  useEffect(() => {
    setFilter("");
    setSelectedFile(null);
    setFilesCurrentPath([]);
    setCollapsedGroups(new Set(["make"]));
    setMakeSection(idle());
    setGitSection(idle());
    setGitStatus({});
    fetchNpm();
    // Defer git status so it doesn't compete with the initial render
    const t = setTimeout(fetchGitStatus, 300);
    return () => clearTimeout(t);
  }, [fetchNpm, fetchGitStatus]);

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
        if (activeTabRef.current === "git") fetchGit();
      }, 500);
    });
    return () => {
      if (debounce) clearTimeout(debounce);
      invoke("stop_git_watch", { folder }).catch(() => {});
      unlistenPromise.then((fn) => fn());
    };
  }, [folder, remoteHost, fetchGitStatus, fetchGit]);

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
      setJbError(String(e));
      setTimeout(() => setJbError(null), 4000);
    }
  };

  const handleRun = (type: "npm" | "make", name: string) => {
    const pm = npmSection.data?.package_manager ?? "npm";
    const invocation = type === "make" ? `make ${name}` : `${pm} run ${name}`;
    if (remoteHost) {
      const safeFolder = folder.replace(/'/g, "'\\''");
      onRunScript({
        name,
        command: "ssh",
        args: ["-t", remoteHost, `bash -il -c "cd '${safeFolder}' && ${invocation}"`],
        cwd: undefined,
      });
    } else {
      if (!runConfig) return;
      onRunScript({
        name,
        command: runConfig.run_command,
        args: [...runConfig.run_args_prefix, invocation],
        cwd: folder,
      });
    }
  };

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
    <aside className="flex h-full shrink-0 flex-col overflow-hidden bg-card/40" style={{ width }}>
      {/* Tab bar */}
      <div className="flex shrink-0 items-center border-b border-border">
        {TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => {
              setActiveTab(tab);
              if (tab === "git" && gitSection.status === "idle") fetchGit();
              if (tab === "files" && filesCurrentPath.length === 0) {
                const firstModified = Object.keys(gitStatus)[0];
                if (firstModified) {
                  const parts = firstModified.split("/");
                  if (parts.length > 1) setFilesCurrentPath(parts.slice(0, -1));
                }
              }
            }}
            className={cn(
              "px-3 py-2.5 font-mono text-[9px] font-medium tracking-[0.15em] uppercase transition-colors",
              activeTab !== tab && "text-muted-foreground/40 hover:text-muted-foreground/70",
            )}
            style={activeTab === tab ? { color: "var(--amber)" } : undefined}
          >
            {tab}
          </button>
        ))}
        <div className="ml-auto pr-2">
          <button
            type="button"
            onClick={handleOpenJetBrains}
            title={remoteHost ? `Open in JetBrains Gateway (${remoteHost})` : "Open in JetBrains"}
            className="rounded p-0.5 text-muted-foreground/40 transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            <JetBrainsIcon className="size-3.5" />
          </button>
        </div>
      </div>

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
          {bothDoneEmpty ? (
            <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/30">
              {filter ? "No matches." : "No tools found."}
            </p>
          ) : (
            <div className="flex flex-col px-2 pt-2">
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

      {/* Git tab */}
      <div className={cn("flex min-h-0 flex-1 overflow-hidden", activeTab !== "git" && "hidden")}>
        <GitDiffViewer
          status={gitSection.status}
          diff={gitSection.data}
          error={gitSection.error}
          onRefresh={fetchGit}
        />
      </div>

      {/* Env tab */}
      <div className={cn("flex min-h-0 flex-1 overflow-hidden", activeTab !== "env" && "hidden")}>
        <EnvEditor env={env} onUpdate={onUpdateEnv} />
      </div>

      {/* Files tab — kept mounted so navigation state survives tab switches */}
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "files" && "hidden")}>
        {recentFiles.length > 0 && (
          <div className="shrink-0 border-b border-border px-2 py-1.5">
            <div className="mb-1 flex items-center gap-1 px-1">
              <Clock className="size-2.5 text-muted-foreground/30" />
              <span className="font-mono text-[8px] tracking-[0.15em] text-muted-foreground/30 uppercase">Recent</span>
            </div>
            <div className="flex flex-col gap-0.5">
              {recentFiles.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelectedFile(f)}
                  className={cn(
                    "flex w-full items-center gap-1.5 rounded px-1.5 py-0.5 text-left transition-colors hover:bg-muted/60",
                    selectedFile?.path === f.path ? "bg-muted/40 text-foreground" : "text-muted-foreground/50",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-[10px]">{f.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className={cn("flex min-h-0 flex-1 overflow-hidden")}>
          <div className={cn("overflow-hidden", selectedFile ? "w-36 shrink-0 border-r border-border" : "flex-1")}>
            <ErrorBoundary label="Explorer error">
              <FileExplorer
                key={`${folder}:${remoteHost ?? ""}`}
                folder={folder}
                remoteHost={remoteHost}
                currentPath={filesCurrentPath}
                onNavigate={setFilesCurrentPath}
                onFileSelect={(f) => { setSelectedFile(f); addRecentFile(workspaceId, f); }}
                selectedPath={selectedFile?.path}
                gitStatus={gitStatus}
              />
            </ErrorBoundary>
          </div>
          {selectedFile && (
            <div className="flex min-w-0 flex-1 overflow-hidden">
              <ErrorBoundary label="File error">
                <CodeViewer
                  filename={selectedFile.name}
                  path={selectedFile.path}
                  remoteHost={remoteHost}
                  onClose={() => setSelectedFile(null)}
                />
              </ErrorBoundary>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
