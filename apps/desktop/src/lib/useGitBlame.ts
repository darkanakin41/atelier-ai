import { useEffect, useState } from "react";
import { readGitBlame, relativeBlamePath, type BlameLine } from "@/lib/gitBlame";
import { parseError } from "@/lib/error";

export type GitBlameState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; byLine: Map<number, BlameLine> };

// Fetches (and caches for the lifetime of the effect) the blame annotations
// for `path`, keyed by 1-indexed line number so CodeViewer's virtualized rows
// (also 1-indexed, `vItem.index + 1`) can look a line's annotation up
// directly. Only fetches while `enabled` — the gutter is opt-in per #439.
export function useGitBlame(
  enabled: boolean,
  folder: string | undefined,
  path: string,
  remoteHost?: string,
): GitBlameState {
  const [state, setState] = useState<GitBlameState>({ status: "idle" });

  useEffect(() => {
    if (!enabled || !folder) {
      setState({ status: "idle" });
      return;
    }
    let cancelled = false;
    setState({ status: "loading" });
    readGitBlame(folder, relativeBlamePath(folder, path), remoteHost)
      .then((lines) => {
        if (cancelled) return;
        setState({ status: "ready", byLine: new Map(lines.map((l) => [l.line, l])) });
      })
      .catch((e) => {
        if (cancelled) return;
        setState({ status: "error", message: parseError(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, folder, path, remoteHost]);

  return state;
}
