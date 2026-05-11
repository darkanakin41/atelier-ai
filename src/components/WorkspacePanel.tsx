import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Play } from "lucide-react";

type NpmScript = { name: string; command: string };

export type WorkspaceTools = {
  package_manager: string;
  npm_scripts: NpmScript[];
  run_command: string;
  run_args_prefix: string[];
};

type Props = {
  folder: string;
  isRemote: boolean;
  onRunScript: (spec: { name: string; command: string; args: string[]; cwd: string }) => void;
};

export function WorkspacePanel({ folder, isRemote, onRunScript }: Props) {
  const [tools, setTools] = useState<WorkspaceTools | null>(null);

  useEffect(() => {
    if (isRemote) {
      setTools(null);
      return;
    }
    invoke<WorkspaceTools>("read_workspace_tools", { folder })
      .then(setTools)
      .catch(() => setTools(null));
  }, [folder, isRemote]);

  const handleRun = (scriptName: string) => {
    if (!tools) return;
    onRunScript({
      name: scriptName,
      command: tools.run_command,
      args: [...tools.run_args_prefix, `${tools.package_manager} run ${scriptName}`],
      cwd: folder,
    });
  };

  return (
    <aside className="flex h-full w-44 shrink-0 flex-col overflow-hidden border-r border-border bg-card/40">
      <div className="px-4 pb-3 pt-4">
        <span className="font-mono text-[9px] font-medium tracking-[0.2em] text-muted-foreground/50 uppercase">
          Tools
        </span>
      </div>

      <div className="mx-3 h-px bg-border" />

      <div className="flex-1 overflow-y-auto">
        {isRemote ? (
          <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/30">
            Not available for remote workspaces.
          </p>
        ) : !tools || tools.npm_scripts.length === 0 ? (
          <p className="px-4 py-3 font-mono text-[10px] text-muted-foreground/30">
            No scripts found.
          </p>
        ) : (
          <div className="px-2 pt-3">
            <div className="px-2 pb-1">
              <span className="text-[9px] font-medium tracking-[0.2em] text-muted-foreground/50 uppercase">
                {tools.package_manager} scripts
              </span>
            </div>
            <ul className="flex flex-col gap-0.5">
              {tools.npm_scripts.map((script) => (
                <li key={script.name}>
                  <button
                    type="button"
                    onClick={() => handleRun(script.name)}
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
          </div>
        )}
      </div>
    </aside>
  );
}
