import { create } from "zustand";
import { queueHostRead } from "@/lib/hostReads";
import { readSharedChanges, sharedFileId, type FolderPair, type SharedChanges, type SharedFile } from "@/lib/sharedChanges";
import { omitKey } from "@/lib/omitKey";

const MAX_PARALLEL_LOCAL_CHECKS = 2;

type State = {
  byPair: Record<string, SharedChanges>;
  /** For each pair, the ids of its files that the user does not want to hear about. See `isSilenced`. */
  ignored: Record<string, string[]>;
  /** For each pair, the ids of the files it shared when its line on Home was dismissed. */
  dismissed: Record<string, string[]>;
  check: (pairs: FolderPair[]) => void;
  ignoreFile: (key: string, file: SharedFile) => void;
  dismiss: (key: string) => void;
};

// Asked for, and not read since.
const waiting = new Map<string, FolderPair>();
// Being read, or in line behind the other reads of its host.
const started = new Map<string, FolderPair>();

export const useSharedChanges = create<State>((set) => {
  async function run(pair: FolderPair) {
    const read = () => {
      waiting.delete(pair.key);
      return readSharedChanges(pair);
    };
    try {
      const changes = await (pair.host ? queueHostRead(pair.host, read) : read());
      set((s) => ({ byPair: changes ? { ...s.byPair, [pair.key]: changes } : omitKey(s.byPair, pair.key) }));
    } catch (e) {
      console.warn("Could not check for shared files; keeping the last result", e);
    }
    started.delete(pair.key);
    startNext();
  }

  // A pair asked for again during its own check stays in line: that check may
  // have read the files before the change behind the second request.
  function startNext() {
    for (const [key, pair] of waiting) {
      if (started.has(key)) continue;
      if (!pair.host && [...started.values()].filter(({ host }) => !host).length >= MAX_PARALLEL_LOCAL_CHECKS) continue;
      started.set(key, pair);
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
