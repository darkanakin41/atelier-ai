import { create } from "zustand";
import { forgetSessionStats, readSessionStats, type SessionStats } from "@/lib/sessionStats";

// Keyed by claudeSessionId so a pane's header chip and the status bar (for the
// focused pane) read one shared fetch instead of each invoking their own.
// `null` means the transcript doesn't exist yet (no turn submitted).
type State = {
  byId: Record<string, SessionStats | null>;
  refresh: (claudeSessionId: string, remoteHost?: string, configDir?: string) => Promise<void>;
  forget: (claudeSessionId: string) => void;
};

const inFlight = new Set<string>();
// A refresh requested mid-read (e.g. the turn-end settle read) must not be
// dropped — the in-flight read may predate the change it is meant to catch.
const pending = new Set<string>();
const versions = new Map<string, string>();
// Bumped by `forget`, so a read that was in flight when its pane closed
// can't write the closed session back into the cache.
const generations = new Map<string, number>();

export const useSessionStats = create<State>((set) => {
  const readOnce = async (id: string, remoteHost?: string, configDir?: string) => {
    const generation = generations.get(id) ?? 0;
    try {
      const result = await readSessionStats(id, remoteHost, versions.get(id), configDir);
      if ((generations.get(id) ?? 0) !== generation) {
        // The pane closed mid-read, so this read may have re-cached the
        // parent the backend released in `forget`.
        forgetSessionStats(id).catch(() => {});
        return;
      }
      if (result.kind === "unchanged") return;
      if (result.kind === "fresh" && result.version !== null) versions.set(id, result.version);
      else versions.delete(id);
      const stats = result.kind === "fresh" ? result.stats : null;
      set((s) => ({ byId: { ...s.byId, [id]: stats } }));
    } catch {
      // A failed read (SSH drop, I/O error) keeps the last known stats
      // rather than blanking the chip; the next turn end or tick retries.
    }
  };

  return {
    byId: {},

    refresh: async (claudeSessionId, remoteHost, configDir) => {
      if (inFlight.has(claudeSessionId)) {
        pending.add(claudeSessionId);
        return;
      }
      inFlight.add(claudeSessionId);
      try {
        do {
          pending.delete(claudeSessionId);
          await readOnce(claudeSessionId, remoteHost, configDir);
        } while (pending.has(claudeSessionId));
      } finally {
        inFlight.delete(claudeSessionId);
      }
    },

    forget: (claudeSessionId) => {
      generations.set(claudeSessionId, (generations.get(claudeSessionId) ?? 0) + 1);
      versions.delete(claudeSessionId);
      pending.delete(claudeSessionId);
      forgetSessionStats(claudeSessionId).catch(() => {});
      set((s) => {
        if (!(claudeSessionId in s.byId)) return s;
        const { [claudeSessionId]: _removed, ...byId } = s.byId;
        return { byId };
      });
    },
  };
});
