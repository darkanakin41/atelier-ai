import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Play, Search } from "lucide-react";
import { JetBrainsIcon } from "@/components/atoms/JetBrainsIcon";
import { FileExplorer } from "@/components/organisms/FileExplorer";

type NpmScript = { name: string; command: string };

export type WorkspaceTools = {
  package_manager: string;
  npm_scripts: NpmScript[];
  make_targets: string[];
  run_command: string;
  run_args_prefix: string[];
};

type Props = {
  folder: string;
  remoteHost?: string;
  width: number;
  onRunScript: (spec: { name: string; command: string; args: string[]; cwd: string | undefined }) => void;
};

export function WorkspacePanel({ folder, remoteHost, width, onRunScript }: Props) {
  const [tools, setTools] = useState<WorkspaceTools | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [jbError, setJbError] = useState<string | null>(null);
  const [jbHint, setJbHint] = useState(false);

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
    const invocation = type === "make"
      ? `make ${name}`
      : `${tools.package_manager} run ${name}`;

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
  const filteredScripts = tools?.npm_scripts.filter((s) => s.name.toLowerCase().includes(q)) ?? [];
  const filteredTargets = tools?.make_targets.filter((t) => t.toLowerCase().includes(q)) ?? [];
  const hasTools = !!tools && (tools.npm_scripts.length > 0 || tools.make_targets.length > 0);
  const hasMatches = filteredScripts.length > 0 || filteredTargets.length > 0;

  return (
    <aside className="flex h-full shrink-0 flex-col overflow-hidden bg-card/40" style={{ width }}>
      <div className="flex items-center justify-between px-4 pb-3 pt-4">
        <span className="font-mono text-[9px] font-medium tracking-[0.2em] text-muted-foreground/50 uppercase">
          Tools
        </span>
        <button
          type="button"
          onClick={handleOpenJetBrains}
          title={remoteHost ? `Open in JetBrains Gateway (${remoteHost})` : "Open in JetBrains"}
          className="rounded p-0.5 text-muted-foreground/40 transition-colors hover:bg-muted/60 hover:text-foreground"
        >
          <JetBrainsIcon className="size-3.5" />
        </button>
      </div>
      {jbError && (
        <p className="px-4 pb-2 font-mono text-[10px] text-destructive/60" title={jbError}>
          JetBrains not found.
        </p>
      )}
      {jbHint && (
        <div className="mx-3 mb-2 rounded border border-border bg-muted/20 px-2 py-1.5">
          <p className="font-mono text-[9px] text-muted-foreground/60 leading-relaxed">
            Gateway opened. New Connection → SSH:<br />
            <span className="text-foreground/70">{remoteHost}</span>
            <br />
            <span className="text-foreground/70">{folder}</span>
          </p>
        </div>
      )}

      <div className="mx-3 h-px bg-border" />

      {hasTools && (
        <div className="px-3 pt-2">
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
          <p className="px-4 py-3 font-mono text-[10px] text-destructive/60" title={error}>SSH error.</p>
        ) : !hasTools ? (
          <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/30">No tools found.</p>
        ) : !hasMatches ? (
          <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/30">No matches.</p>
        ) : (
          <div className="flex flex-col gap-3 px-2 pt-3">
            {filteredScripts.length > 0 && (
              <div>
                <div className="px-2 pb-1">
                  <span className="text-[9px] font-medium tracking-[0.2em] text-muted-foreground/50 uppercase">
                    {tools?.package_manager} scripts
                  </span>
                </div>
                <ul className="flex flex-col gap-0.5">
                  {filteredScripts.map((script) => (
                    <li key={script.name}>
                      <button
                        type="button"
                        onClick={() => handleRun("npm", script.name)}
                        title={script.command}
                        className="group flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                      >
                        <Play className="size-2.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" style={{ color: "var(--amber)" }} />
                        <span className="flex-1 truncate font-mono">{script.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {filteredTargets.length > 0 && (
              <div>
                <div className="px-2 pb-1">
                  <span className="text-[9px] font-medium tracking-[0.2em] text-muted-foreground/50 uppercase">
                    make targets
                  </span>
                </div>
                <ul className="flex flex-col gap-0.5">
                  {filteredTargets.map((target) => (
                    <li key={target}>
                      <button
                        type="button"
                        onClick={() => handleRun("make", target)}
                        className="group flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                      >
                        <Play className="size-2.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" style={{ color: "var(--amber)" }} />
                        <span className="flex-1 truncate font-mono">{target}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <div className="mx-3 h-px bg-border" />
        <FileExplorer
          key={`${folder}:${remoteHost ?? ""}`}
          folder={folder}
          remoteHost={remoteHost}
        />
      </div>
    </aside>
  );
}
