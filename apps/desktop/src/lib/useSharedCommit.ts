import { useEffect, useMemo, useState } from "react";
import { folderPair, readSharedChanges, renamedPaths, type SharedChanges } from "@/lib/sharedChanges";
import { useCheckPairs } from "@/lib/useCheckPairs";
import { useSharedChanges } from "@/store/sharedChanges";
import type { Workspace } from "@/store/workspaces";

/** `changes` is null when the two folders share no commit. */
type Answer = { key: string; reloadToken: number; changes: SharedChanges | null; error: unknown };

/**
 * The commit to compare two workspaces from, and the files that one side renamed.
 * Without `base` it is read, and `isMissing` tells that there is none. With `enabled` off, nothing is.
 * `base` may be old, as it is kept across a restart, so the pair is checked once.
 * Checks after the first answer do not move the commit: the page would load again under the user.
 */
export function useSharedCommit(
  left: Workspace | undefined,
  right: Workspace | undefined,
  base: string | undefined,
  { enabled, reloadToken }: { enabled: boolean; reloadToken: number },
) {
  const isOneMachine = left?.remoteHost === right?.remoteHost;
  const pair = useMemo(
    () => (enabled && isOneMachine && left && right ? folderPair(left.folder, right.folder, left.remoteHost) : null),
    [enabled, isOneMachine, left, right],
  );
  const key = pair?.key;
  const known = useSharedChanges((s) => (key ? s.byPair[key] : undefined));
  const [checked, setChecked] = useState<{ key: string; base: string } | null>(null);

  const [answer, setAnswer] = useState<Answer | null>(null);
  useEffect(() => {
    if (!pair || base) return;
    let cancelled = false;
    const settle = (changes: SharedChanges | null, error: unknown) => {
      if (!cancelled) setAnswer({ key: pair.key, reloadToken, changes, error });
    };
    readSharedChanges(pair).then(
      (changes) => settle(changes, null),
      (error: unknown) => settle(null, error),
    );
    return () => {
      cancelled = true;
    };
  }, [pair, base, reloadToken]);
  const read = !base && answer?.key === key && answer?.reloadToken === reloadToken ? answer : null;

  // Before the check below, so that its answer is not missed.
  useEffect(() => {
    if (!key || !base) return;
    const before = useSharedChanges.getState().byPair[key];
    const unsubscribe = useSharedChanges.subscribe((s) => {
      const answer = s.byPair[key];
      if (answer === before) return;
      unsubscribe();
      if (answer) setChecked({ key, base: answer.base });
    });
    return unsubscribe;
  }, [key, base]);
  useCheckPairs(pair && base ? [pair] : []);

  const changes = base ? known : read?.changes ?? undefined;
  const folder = left?.folder;
  const renamed = useMemo(
    () => (pair && folder ? renamedPaths(folder, pair, changes) : new Map<string, string>()),
    [pair, folder, changes],
  );
  const given = key && checked?.key === key ? checked.base : base;
  return {
    base: enabled ? given ?? read?.changes?.base : undefined,
    renamed,
    isMissing: (enabled && !isOneMachine && !!left && !!right) || (!!read && !read.error && !read.changes),
    error: read?.error ?? null,
  };
}
