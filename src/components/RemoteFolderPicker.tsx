import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Folder, FolderOpen, ChevronRight, Loader2, AlertCircle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Props = {
  host: string;
  value: string;
  onChange: (path: string) => void;
};

type State =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; dirs: string[] }
  | { status: "error"; message: string };

export function RemoteFolderPicker({ host, value, onChange }: Props) {
  const [browsePath, setBrowsePath] = useState(value || "~");
  const [inputDraft, setInputDraft] = useState(value || "~");
  const [state, setState] = useState<State>({ status: "idle" });
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setBrowsePath(value || "~");
    setInputDraft(value || "~");
  }, [host]);

  useEffect(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setState({ status: "loading" });
    invoke<string[]>("remote_ls", { host, path: browsePath })
      .then((dirs) => {
        if (controller.signal.aborted) return;
        setState({ status: "ok", dirs });
        onChange(browsePath);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: String(err) });
      });

    return () => controller.abort();
  }, [browsePath, host]);

  function navigate(dir: string) {
    const next =
      dir === ".."
        ? browsePath.replace(/\/[^/]+$/, "") || "/"
        : `${browsePath.replace(/\/$/, "")}/${dir}`;
    setBrowsePath(next);
    setInputDraft(next);
  }

  function commitInput() {
    setBrowsePath(inputDraft);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-1.5">
        <Input
          value={inputDraft}
          onChange={(e) => setInputDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && commitInput()}
          placeholder="Remote path (e.g. ~/projects)"
          className="font-mono text-xs"
        />
        <Button variant="outline" size="sm" onClick={commitInput}>
          Go
        </Button>
      </div>

      <div className="h-48 overflow-y-auto rounded-md border border-border bg-muted/20">
        {state.status === "loading" && (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            Listing {browsePath}…
          </div>
        )}

        {state.status === "error" && (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center">
            <AlertCircle className="size-4 text-destructive" />
            <p className="text-xs text-destructive">{state.message}</p>
            <p className="text-xs text-muted-foreground">
              Check SSH access or type the path manually above.
            </p>
          </div>
        )}

        {state.status === "ok" && (
          <ul className="p-1">
            {browsePath !== "/" && browsePath !== "~" && (
              <DirEntry name=".." onNavigate={() => navigate("..")} />
            )}
            {state.dirs.length === 0 && (
              <li className="px-2 py-1.5 text-xs text-muted-foreground">
                No subdirectories
              </li>
            )}
            {state.dirs.map((dir) => (
              <DirEntry key={dir} name={dir} onNavigate={() => navigate(dir)} />
            ))}
          </ul>
        )}
      </div>

      {value && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <FolderOpen className="size-3.5 shrink-0 text-emerald-500" />
          <span className="truncate font-mono">{value}</span>
        </div>
      )}
    </div>
  );
}

function DirEntry({ name, onNavigate }: { name: string; onNavigate: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onNavigate}
        className={cn(
          "group flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-accent",
          name === ".." && "text-muted-foreground",
        )}
      >
        <Folder className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
        <span className="flex-1 truncate font-mono">{name}</span>
        {name !== ".." && <ChevronRight className="size-3 shrink-0 text-muted-foreground/50" />}
      </button>
    </li>
  );
}
