import { useState, useEffect, useRef, useCallback, type KeyboardEvent } from "react";
import { FolderOpen, Loader2, AlertCircle, TerminalSquare } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/atoms/Chip";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { Breadcrumb } from "@/components/molecules/Breadcrumb";
import { DirEntry } from "@/components/molecules/DirEntry";
import { buildPathSegments, canAscend, ascendPath, descendPath } from "@/lib/remoteBrowsePath";
import { remoteLs } from "@/lib/remoteLs";
import { useRemoteBrowsePaths } from "@/store/remoteBrowsePaths";
import { cn } from "@/lib/utils";

type Props = {
  host: string;
  value: string;
  onChange: (path: string) => void;
  onEditHost?: () => void;
};

type State =
  | { status: "idle" }
  | { status: "loading"; dirs: string[] }
  | { status: "ok"; dirs: string[] }
  | { status: "error"; message: string; dirs: string[] };

const EMPTY_RECENT_PATHS: string[] = [];

export function RemoteFolderPicker({ host, value, onChange, onEditHost }: Props) {
  const [browsePath, setBrowsePath] = useState(value || "~");
  const [inputDraft, setInputDraft] = useState(value || "~");
  const [state, setState] = useState<State>({ status: "idle" });
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [showRawInput, setShowRawInput] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const lastOkRef = useRef<{ path: string; dirs: string[]; loaded: boolean }>({
    path: value || "~",
    dirs: [],
    loaded: false,
  });

  const recentPaths = useRemoteBrowsePaths((s) => s.paths[host]) ?? EMPTY_RECENT_PATHS;
  const recordPath = useRemoteBrowsePaths((s) => s.record);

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
    setSelectedIndex(0);
    lastOkRef.current = { path: resetPath, dirs: [], loaded: false };
  }

  const load = useCallback((path: string) => {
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
    remoteLs(host, path)
      .then((dirs) => {
        if (controller.signal.aborted) return;
        lastOkRef.current = { path, dirs, loaded: true };
        setState({ status: "ok", dirs });
        recordPath(host, path);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: String(err), dirs: lastOkRef.current.dirs });
      });
  }, [host, recordPath]);

  useEffect(() => {
    load(browsePath);
    return () => abortRef.current?.abort();
  }, [browsePath, load]);

  function goTo(path: string) {
    setBrowsePath(path);
    setInputDraft(path);
    setSelectedIndex(0);
  }

  function navigate(dir: string) {
    if (dir === "..") {
      if (canAscend(browsePath)) goTo(ascendPath(browsePath));
    } else {
      goTo(descendPath(browsePath, dir));
    }
  }

  function commitInput() {
    const trimmed = inputDraft.trim();
    if (trimmed) goTo(trimmed);
  }

  function cancelLoad() {
    const target = lastOkRef.current.path;
    goTo(target);
    // Reverting to the already-current browsePath (e.g. cancelling the very
    // first load, before anything has succeeded) is a state no-op, so the
    // effect above wouldn't re-run — load directly so Cancel always resolves
    // the loading state instead of leaving it stuck.
    load(target);
  }

  function retry() {
    setSelectedIndex(0);
    load(browsePath);
  }

  function handleListKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Enter" && e.ctrlKey) {
      e.preventDefault();
      if (state.status === "ok") onChange(browsePath);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((i) => Math.min(i + 1, Math.max(dirs.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "ArrowRight" || e.key === "Enter") {
      e.preventDefault();
      const dir = dirs[selectedIndex];
      if (dir) navigate(dir);
    } else if (e.key === "ArrowLeft" || e.key === "Backspace") {
      e.preventDefault();
      navigate("..");
    }
  }

  const dirs = state.status === "idle" ? [] : state.dirs;
  const isTransient = state.status === "loading" || state.status === "error";
  const pathSegments = buildPathSegments(browsePath);
  const breadcrumbSegments = pathSegments.map((segment, index) => ({
    label: segment.label,
    onClick: index === pathSegments.length - 1 ? undefined : () => goTo(segment.path),
  }));

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <Breadcrumb segments={breadcrumbSegments} className="min-w-0 flex-1 overflow-x-auto" />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setShowRawInput((v) => !v)}
          aria-label={showRawInput ? "Hide path input" : "Type a path"}
          aria-pressed={showRawInput}
        >
          <TerminalSquare className="size-3.5" />
        </Button>
      </div>

      {showRawInput && (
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
      )}

      {recentPaths.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {recentPaths.map((path) => (
            <button key={path} type="button" onClick={() => goTo(path)} className="max-w-full">
              <Chip variant="outline" tone="muted" className="max-w-full">
                <TruncatedText value={path} />
              </Chip>
            </button>
          ))}
        </div>
      )}

      {/*
        TODO: role="group" isn't the right ARIA role for a single-tab-stop
        container with arrow-key navigation among directory entries — should be
        "listbox" with each DirEntry as role="option"/aria-selected. Left as-is
        for now (real semantic fix, not mechanical) — behavior is correct today.
      */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        role="group"
        aria-label="Remote directories"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        onKeyDown={handleListKeyDown}
        className="h-44 overflow-y-auto rounded-md border border-border bg-muted/20 outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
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
          <div className="sticky top-0 z-10 flex flex-col gap-1 border-b border-border bg-surface-1/95 px-2 py-1.5 font-mono text-micro backdrop-blur-sm">
            <div className="flex items-center gap-2">
              <AlertCircle className="size-3 shrink-0 text-destructive" />
              <TruncatedText value={`Can't reach ${host}.`} className="flex-1 text-destructive" />
              <Button variant="ghost" size="sm" className="h-5 px-1.5 text-micro" onClick={retry}>
                Retry
              </Button>
              {onEditHost && (
                <Button variant="ghost" size="sm" className="h-5 px-1.5 text-micro" onClick={onEditHost}>
                  Edit host…
                </Button>
              )}
            </div>
            <details className="text-subtle-foreground">
              <summary className="cursor-pointer">Details</summary>
              <TruncatedText value={state.message} className="mt-1" />
            </details>
          </div>
        )}

        {state.status !== "idle" && (
          <ul className={cn("p-1", isTransient && "pointer-events-none opacity-40")}>
            {canAscend(browsePath) && <DirEntry name=".." onNavigate={() => navigate("..")} />}
            {dirs.length === 0 && (
              <li className="px-2 py-1.5 font-mono text-micro text-subtle-foreground">
                {state.status === "error" && state.message.includes("Permission denied")
                  ? "Permission denied — you can't list this folder as this user."
                  : "This folder is empty."}
              </li>
            )}
            {dirs.map((dir, index) => (
              <DirEntry
                key={dir}
                name={dir}
                onNavigate={() => navigate(dir)}
                selected={index === selectedIndex}
              />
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
