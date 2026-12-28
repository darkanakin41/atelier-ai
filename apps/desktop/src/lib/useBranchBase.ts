import { useCallback, useEffect, useRef, useState } from "react";
import { readBranchBase, type BranchBase } from "@/lib/branchBase";

export type BranchBaseState = {
  /** Null until it is read, and when the last read failed. */
  data: BranchBase | null;
  error: unknown;
  /** Resolves to what it read, or null when that failed. Reads nothing once another folder is shown. */
  reload: () => Promise<BranchBase | null>;
};

type Answer = { key: string; data: BranchBase | null; error: unknown };

function isSameBase(a: BranchBase | null, b: BranchBase): boolean {
  return a?.branch === b.branch && a.base === b.base && a.commit === b.commit && a.commits === b.commits;
}

/** Where the branch of a folder started. With `auto` off, only `reload` reads it. */
export function useBranchBase(folder: string, remoteHost?: string, { auto = true } = {}): BranchBaseState {
  const key = JSON.stringify([remoteHost, folder]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const requestIdRef = useRef(0);
  const keyRef = useRef(key);
  useEffect(() => {
    keyRef.current = key;
  }, [key]);

  const reload = useCallback(async () => {
    if (keyRef.current !== key) return null;
    const requestId = ++requestIdRef.current;
    const settle = (data: BranchBase | null, error: unknown) => {
      if (requestIdRef.current !== requestId) return;
      setAnswer((prev) => {
        if (prev?.key !== key) return { key, data, error };
        const kept = data && isSameBase(prev.data, data) ? prev.data : data;
        return kept === prev.data && error === prev.error ? prev : { key, data: kept, error };
      });
    };
    try {
      const data = await readBranchBase(folder, remoteHost);
      settle(data, null);
      return data;
    } catch (error) {
      settle(null, error);
      return null;
    }
  }, [folder, remoteHost, key]);

  useEffect(() => {
    if (auto) void reload();
  }, [auto, reload]);

  const current = answer?.key === key ? answer : null;
  return { data: current?.data ?? null, error: current?.error ?? null, reload };
}
