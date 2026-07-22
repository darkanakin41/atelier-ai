import { useEffect, useState } from "react";
import { buildMultiRootContext, isMultiRoot } from "@/lib/multiRootContext";

// Fetches the synthesized multi-root context for a workspace whenever it has
// 2+ secondary folders, re-running if the folder set changes. Returns
// undefined for single-folder workspaces (no fetch is made).
export function useMultiRootContext(folder: string, folders: string[] | undefined): string | undefined {
  const key = isMultiRoot(folders) ? `${folder}|${folders!.join("|")}` : undefined;
  const [context, setContext] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!key) {
      setContext(undefined);
      return;
    }
    let cancelled = false;
    buildMultiRootContext(folder, folders)
      .then((c) => {
        if (!cancelled) setContext(c);
      })
      .catch(() => {
        // Best-effort, same as ticket-instruction composition — a read failure
        // (e.g. a non-UTF8 CLAUDE.md) just means launch falls back to no
        // synthesized context rather than leaving it stuck loading forever.
        if (!cancelled) setContext(undefined);
      });
    return () => {
      cancelled = true;
    };
    // key already encodes folder + folders; re-running on either alone would
    // just be a redundant refetch for the same result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return context;
}
