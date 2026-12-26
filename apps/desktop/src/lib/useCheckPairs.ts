import { useEffect } from "react";
import type { FolderPair } from "@/lib/sharedChanges";
import { useSharedChanges } from "@/store/sharedChanges";

/** Checks these pairs for shared files when they change, and each time `enabled` turns true. */
export function useCheckPairs(pairs: FolderPair[], enabled = true) {
  const pairKeys = pairs.map(({ key }) => key).join("\n");

  useEffect(() => {
    if (enabled) useSharedChanges.getState().check(pairs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, pairKeys]);
}
