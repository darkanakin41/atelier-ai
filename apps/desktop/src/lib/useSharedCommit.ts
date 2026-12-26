import { useEffect, useMemo, useState } from "react";
import { folderPair, renamedPaths } from "@/lib/sharedChanges";
import { useCheckPairs } from "@/lib/useCheckPairs";
import { useSharedChanges } from "@/store/sharedChanges";
import type { Workspace } from "@/store/workspaces";

/**
 * The commit to compare two workspaces from, and the files that one side renamed.
 * `base` may be old, as it is kept across a restart, so the pair is checked once.
 * Checks after the first answer do not move the commit: the page would load again under the user.
 */
export function useSharedCommit(left: Workspace | undefined, right: Workspace | undefined, base: string | undefined) {
  const pair = useMemo(
    () => (base && left && right ? folderPair(left.folder, right.folder, left.remoteHost) : null),
    [base, left, right],
  );
  const key = pair?.key;
  const changes = useSharedChanges((s) => (key ? s.byPair[key] : undefined));
  const [checked, setChecked] = useState<{ key: string; base: string } | null>(null);

  // Before the check below, so that its answer is not missed.
  useEffect(() => {
    if (!key) return;
    const known = useSharedChanges.getState().byPair[key];
    const unsubscribe = useSharedChanges.subscribe((s) => {
      const answer = s.byPair[key];
      if (answer === known) return;
      unsubscribe();
      if (answer) setChecked({ key, base: answer.base });
    });
    return unsubscribe;
  }, [key]);
  useCheckPairs(pair ? [pair] : []);

  const folder = left?.folder;
  const renamed = useMemo(
    () => (pair && folder ? renamedPaths(folder, pair, changes) : new Map<string, string>()),
    [pair, folder, changes],
  );
  return { base: key && checked?.key === key ? checked.base : base, renamed };
}
