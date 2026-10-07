import { create } from "zustand";
import { readSessionStats, type SessionStats } from "@/lib/sessionStats";

// Keyed by claudeSessionId so a pane's header chip and the status bar (for the
// focused pane) read one shared fetch instead of each invoking their own.
// `null` means the transcript doesn't exist yet (no turn submitted).
type State = {
  byId: Record<string, SessionStats | null>;
  refresh: (claudeSessionId: string, remoteHost?: string) => Promise<void>;
  forget: (claudeSessionId: string) => void;
};

const inFlight = new Set<string>();
// A refresh requested mid-read (e.g. the turn-end settle read) must not be
// dropped — the in-flight read may predate the change it is meant to catch.
const pending = new Set<string>();
const versions = new Map<string, string>();

export const useSessionStats = create<State>((set) => {
  const readOnce = async (id: string, remoteHost?: string) => {
    try {
      const result = await readSessionStats(id, remoteHost, versions.get(id));
      if (result.kind === "unchanged") return;
      if (result.kind === "fresh") versions.set(id, result.version);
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

    refresh: async (claudeSessionId, remoteHost) => {
      if (inFlight.has(claudeSessionId)) {
        pending.add(claudeSessionId);
        return;
      }
      inFlight.add(claudeSessionId);
      try {
        do {
          pending.delete(claudeSessionId);
          await readOnce(claudeSessionId, remoteHost);
        } while (pending.has(claudeSessionId));
      } finally {
        inFlight.delete(claudeSessionId);
      }
    },

    forget: (claudeSessionId) => {
      versions.delete(claudeSessionId);
      pending.delete(claudeSessionId);
      set((s) => {
        if (!(claudeSessionId in s.byId)) return s;
        const { [claudeSessionId]: _removed, ...byId } = s.byId;
        return { byId };
      });
    },
  };
});
