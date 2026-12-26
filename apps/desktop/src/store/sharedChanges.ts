import { create } from "zustand";
import { readSharedChanges, sharedFileId, type FolderPair, type SharedChanges, type SharedFile } from "@/lib/sharedChanges";
import { omitKey } from "@/lib/omitKey";

const MAX_PARALLEL_CHECKS = 2;

type State = {
  byPair: Record<string, SharedChanges>;
  /** For each pair, the ids of its files that the user does not want to hear about. */
  ignored: Record<string, string[]>;
  /** For each pair, the ids of the files it shared when its line on Home was dismissed. */
  dismissed: Record<string, string[]>;
  check: (pairs: FolderPair[]) => void;
  ignoreFile: (key: string, file: SharedFile) => void;
  dismiss: (key: string) => void;
};

const waiting = new Map<string, FolderPair>();
const running = new Set<string>();

export const useSharedChanges = create<State>((set) => {
  async function run(pair: FolderPair) {
    try {
      const changes = await readSharedChanges(pair);
      set((s) => ({ byPair: changes ? { ...s.byPair, [pair.key]: changes } : omitKey(s.byPair, pair.key) }));
    } catch (e) {
      console.warn("Could not check for shared files; keeping the last result", e);
    }
    running.delete(pair.key);
    startNext();
  }

  // A pair asked for again during its own check stays in line: that check may
  // have read the files before the change behind the second request.
  function startNext() {
    for (const [key, pair] of waiting) {
      if (running.size >= MAX_PARALLEL_CHECKS) return;
      if (running.has(key)) continue;
      waiting.delete(key);
      running.add(key);
      void run(pair);
    }
  }

  return {
    byPair: {},
    ignored: {},
    dismissed: {},

    check: (pairs) => {
      for (const pair of pairs) waiting.set(pair.key, pair);
      startNext();
    },

    ignoreFile: (key, file) =>
      set((s) => ({ ignored: { ...s.ignored, [key]: [...(s.ignored[key] ?? []), sharedFileId(file)] } })),

    dismiss: (key) =>
      set((s) => ({ dismissed: { ...s.dismissed, [key]: (s.byPair[key]?.files ?? []).map(sharedFileId) } })),
  };
});
