import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, File, Folder } from "lucide-react";

type FsEntry = { name: string; is_dir: boolean };

type Props = {
  folder: string;
  remoteHost?: string;
  currentPath: string[];
  onNavigate: (path: string[]) => void;
  onFileSelect?: (file: { name: string; path: string }) => void;
  selectedPath?: string;
  gitStatus?: Record<string, string>;
};

export function FileExplorer({
  folder,
  remoteHost,
  currentPath,
  onNavigate,
  onFileSelect,
  selectedPath,
  gitStatus,
}: Props) {
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);

    const absPath =
      currentPath.length === 0 ? folder : `${folder}/${currentPath.join("/")}`;

    const [cmd, args] = remoteHost
      ? (["remote_read_dir", { host: remoteHost, folder: absPath }] as const)
      : (["local_read_dir", { folder: absPath }] as const);

    invoke<FsEntry[]>(cmd, args)
      .then((e) => { setEntries(e); setLoading(false); })
      .catch((e) => { setError(String(e)); setLoading(false); });
  }, [folder, remoteHost, currentPath]);

  const navigateUp = () => onNavigate(currentPath.slice(0, -1));
  const navigateInto = (name: string) => onNavigate([...currentPath, name]);

  const handleFileClick = (name: string) => {
    if (!onFileSelect) return;
    const pathParts = currentPath.length === 0 ? [name] : [...currentPath, name];
    onFileSelect({ name, path: `${folder}/${pathParts.join("/")}` });
  };

  const relativePath = currentPath.join("/");

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-3">
        {currentPath.length > 0 ? (
          <>
            <button
              type="button"
              onClick={navigateUp}
              title="Go up"
              className="shrink-0 rounded p-0.5 text-muted-foreground/40 transition-colors hover:bg-muted/60 hover:text-foreground"
            >
              <ArrowLeft className="size-2.5" />
            </button>
            <span
              className="min-w-0 flex-1 truncate font-mono text-[9px] text-muted-foreground/60"
              title={relativePath}
            >
              {currentPath[currentPath.length - 1]}
            </span>
          </>
        ) : (
          <span className="font-mono text-[9px] font-medium tracking-[0.2em] uppercase text-muted-foreground/50">
            Files
          </span>
        )}
      </div>

      {loading ? (
        <div className="flex justify-center px-4 py-3">
          <svg className="size-3 animate-spin text-muted-foreground/30" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
          </svg>
        </div>
      ) : error ? (
        <p className="px-4 py-2 font-mono text-[10px] text-destructive/60" title={error}>
          Error reading directory.
        </p>
      ) : entries.length === 0 ? (
        <p className="px-4 py-2 font-mono text-[10px] text-muted-foreground/30">Empty.</p>
      ) : (
        <ul className="flex-1 overflow-y-auto pb-3">
          {entries.map((entry) =>
            entry.is_dir ? (
              <li key={entry.name}>
                <button
                  type="button"
                  onClick={() => navigateInto(entry.name)}
                  className="flex w-full items-center gap-2 rounded px-4 py-1 text-left text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                >
                  <Folder className="size-3 shrink-0" style={{ color: "var(--amber)" }} />
                  <span className="min-w-0 flex-1 truncate font-mono text-[10px]">{entry.name}</span>
                </button>
              </li>
            ) : (
              <li key={entry.name}>
                <button
                  type="button"
                  onClick={() => handleFileClick(entry.name)}
                  className={`flex w-full items-center gap-2 rounded px-4 py-1 text-left transition-colors hover:bg-muted/60 hover:text-foreground ${
                    selectedPath?.endsWith(`/${entry.name}`) || selectedPath === entry.name
                      ? "bg-muted/40 text-foreground"
                      : "text-muted-foreground/40"
                  }`}
                >
                  <File className="size-3 shrink-0" />
                  {(() => {
                    const relPath = [...currentPath, entry.name].join("/");
                    const fileStatus = gitStatus?.[relPath];
                    return fileStatus ? (
                      <span
                        className="shrink-0 font-mono text-[9px] font-bold leading-none"
                        style={{
                          color:
                            fileStatus === "A" ? "oklch(0.72 0.19 148)" :
                            fileStatus === "D" ? "var(--destructive)" :
                            fileStatus === "?" ? "var(--muted-foreground)" :
                            "var(--amber)",
                        }}
                      >
                        {fileStatus}
                      </span>
                    ) : null;
                  })()}
                  <span className="min-w-0 flex-1 truncate font-mono text-[10px]">{entry.name}</span>
                </button>
              </li>
            )
          )}
        </ul>
      )}
    </div>
  );
}
