import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FolderOpen, Loader2, AlertCircle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DirEntry } from "@/components/molecules/DirEntry";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { cn } from "@/lib/utils";

type Props = {
  host: string;
  value: string;
  onChange: (path: string) => void;
};

type State =
  | { status: "idle" }
  | { status: "loading"; dirs: string[] }
  | { status: "ok"; dirs: string[] }
  | { status: "error"; message: string; dirs: string[] };

export function RemoteFolderPicker({ host, value, onChange }: Props) {
  const [browsePath, setBrowsePath] = useState(value || "~");
  const [inputDraft, setInputDraft] = useState(value || "~");
  const [state, setState] = useState<State>({ status: "idle" });
  const abortRef = useRef<AbortController | null>(null);
  const lastOkRef = useRef<{ path: string; dirs: string[]; loaded: boolean }>({
    path: value || "~",
    dirs: [],
    loaded: false,
  });

  // Reset derived state during render rather than in an effect (the React-
  // recommended pattern for "adjust state when a prop changes"): this lands
  // browsePath/inputDraft/lastOkRef in the same render pass as the host
  // change, so the fetch effect below only ever runs once per host switch —
  // no stale-closure race between a separate reset effect and a separate
  // fetch effect, and no risk of the reset's own state update re-triggering
  // (and aborting) the fetch it just kicked off.
  const [prevHost, setPrevHost] = useState(host);
  if (host !== prevHost) {
    setPrevHost(host);
    const resetPath = value || "~";
    setBrowsePath(resetPath);
    setInputDraft(resetPath);
    lastOkRef.current = { path: resetPath, dirs: [], loaded: false };
  }

  useEffect(() => {
    load(browsePath);
    return () => abortRef.current?.abort();
  }, [browsePath, host]);

  function load(path: string) {
    abortRef.current?.abort();

    // Already the last known-good listing (e.g. reverting from a cancelled
    // navigation) — show it instantly instead of paying for another round trip.
    if (lastOkRef.current.loaded && path === lastOkRef.current.path) {
      setState({ status: "ok", dirs: lastOkRef.current.dirs });
      return;
    }

    // Tauri's `invoke` has no cancellation of its own, so this only stops the
    // stale response from being applied — the backend ssh call still runs to
    // completion (cheap now that it's multiplexed against a live control socket).
    const controller = new AbortController();
    abortRef.current = controller;

    setState({ status: "loading", dirs: lastOkRef.current.dirs });
    invoke<string[]>("remote_ls", { host, path })
      .then((dirs) => {
        if (controller.signal.aborted) return;
        lastOkRef.current = { path, dirs, loaded: true };
        setState({ status: "ok", dirs });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: String(err), dirs: lastOkRef.current.dirs });
      });
  }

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

  function cancelLoad() {
    const target = lastOkRef.current.path;
    setBrowsePath(target);
    setInputDraft(target);
    // Reverting to the already-current browsePath (e.g. cancelling the very
    // first load, before anything has succeeded) is a state no-op, so the
    // effect above wouldn't re-run — load directly so Cancel always resolves
    // the loading state instead of leaving it stuck.
    load(target);
  }

  function retry() {
    load(browsePath);
  }

  const dirs = state.status === "idle" ? [] : state.dirs;
  const isTransient = state.status === "loading" || state.status === "error";

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-1.5">
        <Input
          id="remote-folder-path"
          aria-label="Remote folder path"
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

      <div className="h-44 overflow-y-auto rounded border border-border bg-muted/20">
        {state.status === "loading" && (
          <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-surface-1/95 px-2 py-1.5 font-mono text-micro backdrop-blur-sm">
            <Loader2 className="size-3 shrink-0 animate-spin text-subtle-foreground" />
            <TruncatedText value={`listing ${browsePath}…`} className="flex-1 text-subtle-foreground" />
            <Button variant="ghost" size="sm" className="h-5 px-1.5 text-micro" onClick={cancelLoad}>
              Cancel
            </Button>
          </div>
        )}

        {state.status === "error" && (
          <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-surface-1/95 px-2 py-1.5 font-mono text-micro backdrop-blur-sm">
            <AlertCircle className="size-3 shrink-0 text-destructive" />
            <TruncatedText value={state.message} className="flex-1 text-destructive" />
            <Button variant="ghost" size="sm" className="h-5 px-1.5 text-micro" onClick={retry}>
              Retry
            </Button>
          </div>
        )}

        {state.status !== "idle" && (
          <ul className={cn("p-1", isTransient && "pointer-events-none opacity-40")}>
            {browsePath !== "/" && browsePath !== "~" && (
              <DirEntry name=".." onNavigate={() => navigate("..")} />
            )}
            {dirs.length === 0 && (
              <li className="px-2 py-1.5 font-mono text-micro text-subtle-foreground">
                no subdirectories
              </li>
            )}
            {dirs.map((dir) => (
              <DirEntry key={dir} name={dir} onNavigate={() => navigate(dir)} />
            ))}
          </ul>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          disabled={state.status !== "ok"}
          onClick={() => onChange(browsePath)}
        >
          Use this folder
        </Button>
        {value && (
          <div className="flex min-w-0 items-center gap-1.5">
            <FolderOpen className="size-3 shrink-0" style={{ color: "var(--pulse)" }} />
            <TruncatedText value={value} className="font-mono text-micro text-muted-foreground" />
          </div>
        )}
      </div>
    </div>
  );
}
