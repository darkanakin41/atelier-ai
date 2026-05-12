import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronDown, ChevronRight, Play, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { JetBrainsIcon } from "@/components/atoms/JetBrainsIcon";
import { FileExplorer } from "@/components/organisms/FileExplorer";
import { CodeViewer } from "@/components/organisms/CodeViewer";

type NpmScript = { name: string; command: string };

export type WorkspaceTools = {
  package_manager: string;
  npm_scripts: NpmScript[];
  make_targets: string[];
  run_command: string;
  run_args_prefix: string[];
};

type Tab = "tools" | "files";

const TABS: Tab[] = ["tools", "files"];

type Props = {
  folder: string;
  remoteHost?: string;
  width: number;
  onRunScript: (spec: { name: string; command: string; args: string[]; cwd: string | undefined }) => void;
};

export function WorkspacePanel({ folder, remoteHost, width, onRunScript }: Props) {
  const [activeTab, setActiveTab] = useState<Tab>("tools");
  const [tools, setTools] = useState<WorkspaceTools | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [jbError, setJbError] = useState<string | null>(null);
  const [jbHint, setJbHint] = useState(false);
  const [selectedFile, setSelectedFile] = useState<{ name: string; path: string } | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  useEffect(() => {
    setSelectedFile(null);
  }, [folder, remoteHost]);

  useEffect(() => {
    if (!tools) return;
    const hasScripts = tools.npm_scripts.length > 0;
    const hasTargets = tools.make_targets.length > 0;
    setCollapsedGroups(hasScripts && hasTargets ? new Set(["make"]) : new Set());
  }, [tools]);

  useEffect(() => {
    setTools(null);
    setError(null);
    setFilter("");

    if (remoteHost) {
      setLoading(true);
      invoke<WorkspaceTools>("read_remote_workspace_tools", { host: remoteHost, folder })
        .then((t) => { setTools(t); setLoading(false); })
        .catch((e) => { setError(String(e)); setLoading(false); });
    } else {
      invoke<WorkspaceTools>("read_workspace_tools", { folder })
        .then(setTools)
        .catch(() => setTools(null));
    }
  }, [folder, remoteHost]);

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
    if (!tools) return;
    const invocation =
      type === "make" ? `make ${name}` : `${tools.package_manager} run ${name}`;

    if (remoteHost) {
      const safeFolder = folder.replace(/'/g, "'\\''");
      onRunScript({
        name,
        command: "ssh",
        args: ["-t", remoteHost, `bash -il -c "cd '${safeFolder}' && ${invocation}"`],
        cwd: undefined,
      });
    } else {
      onRunScript({
        name,
        command: tools.run_command,
        args: [...tools.run_args_prefix, invocation],
        cwd: folder,
      });
    }
  };

  const q = filter.toLowerCase();
  const filteredScripts =
    tools?.npm_scripts.filter((s) => s.name.toLowerCase().includes(q)) ?? [];
  const filteredTargets =
    tools?.make_targets.filter((t) => t.toLowerCase().includes(q)) ?? [];
  const hasTools =
    !!tools && (tools.npm_scripts.length > 0 || tools.make_targets.length > 0);
  const hasMatches = filteredScripts.length > 0 || filteredTargets.length > 0;

  return (
    <aside className="flex h-full shrink-0 flex-col overflow-hidden bg-card/40" style={{ width }}>
      {/* Tab bar */}
      <div className="flex shrink-0 items-center border-b border-border">
        {TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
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
            title={
              remoteHost
                ? `Open in JetBrains Gateway (${remoteHost})`
                : "Open in JetBrains"
            }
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
        {hasTools && (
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
          {loading ? (
            <div className="flex flex-col items-center gap-2 px-4 py-6 text-muted-foreground/40">
              <svg className="size-4 animate-spin" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
              <span className="font-mono text-[10px]">Connecting…</span>
            </div>
          ) : error ? (
            <p className="px-4 py-3 font-mono text-[10px] text-destructive/60" title={error}>
              SSH error.
            </p>
          ) : !hasTools ? (
            <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/30">
              No tools found.
            </p>
          ) : !hasMatches ? (
            <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/30">
              No matches.
            </p>
          ) : (
            <div className="flex flex-col px-2 pt-2">
              {filteredScripts.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={() => setCollapsedGroups((prev) => {
                      const next = new Set(prev);
                      next.has("npm") ? next.delete("npm") : next.add("npm");
                      return next;
                    })}
                    className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left hover:bg-muted/40"
                  >
                    {collapsedGroups.has("npm") && !filter
                      ? <ChevronRight className="size-2.5 shrink-0 text-muted-foreground/40" />
                      : <ChevronDown className="size-2.5 shrink-0 text-muted-foreground/40" />
                    }
                    <span className="text-[9px] font-medium uppercase tracking-[0.2em] text-muted-foreground/50">
                      {tools?.package_manager} scripts
                    </span>
                  </button>
                  {(!collapsedGroups.has("npm") || !!filter) && (
                    <ul className="mb-1 flex flex-col gap-0.5">
                      {filteredScripts.map((script) => (
                        <li key={script.name}>
                          <button
                            type="button"
                            onClick={() => handleRun("npm", script.name)}
                            title={script.command}
                            className="group flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                          >
                            <Play
                              className="size-2.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
                              style={{ color: "var(--amber)" }}
                            />
                            <span className="flex-1 truncate font-mono">{script.name}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {filteredTargets.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={() => setCollapsedGroups((prev) => {
                      const next = new Set(prev);
                      next.has("make") ? next.delete("make") : next.add("make");
                      return next;
                    })}
                    className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left hover:bg-muted/40"
                  >
                    {collapsedGroups.has("make") && !filter
                      ? <ChevronRight className="size-2.5 shrink-0 text-muted-foreground/40" />
                      : <ChevronDown className="size-2.5 shrink-0 text-muted-foreground/40" />
                    }
                    <span className="text-[9px] font-medium uppercase tracking-[0.2em] text-muted-foreground/50">
                      make targets
                    </span>
                  </button>
                  {(!collapsedGroups.has("make") || !!filter) && (
                    <ul className="mb-1 flex flex-col gap-0.5">
                      {filteredTargets.map((target) => (
                        <li key={target}>
                          <button
                            type="button"
                            onClick={() => handleRun("make", target)}
                            className="group flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                          >
                            <Play
                              className="size-2.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
                              style={{ color: "var(--amber)" }}
                            />
                            <span className="flex-1 truncate font-mono">{target}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Files tab — kept mounted so navigation state survives tab switches */}
      <div className={cn("flex min-h-0 flex-1 overflow-hidden", activeTab !== "files" && "hidden")}>
        <div className={cn("overflow-hidden", selectedFile ? "w-36 shrink-0 border-r border-border" : "flex-1")}>
          <FileExplorer
            key={`${folder}:${remoteHost ?? ""}`}
            folder={folder}
            remoteHost={remoteHost}
            onFileSelect={setSelectedFile}
            selectedPath={selectedFile?.path}
          />
        </div>
        {selectedFile && (
          <div className="flex min-w-0 flex-1 overflow-hidden">
            <CodeViewer
              filename={selectedFile.name}
              path={selectedFile.path}
              remoteHost={remoteHost}
              onClose={() => setSelectedFile(null)}
            />
          </div>
        )}
      </div>
    </aside>
  );
}
