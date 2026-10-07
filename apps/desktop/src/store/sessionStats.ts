import { create } from "zustand";
import { readSessionStats, type SessionStats } from "@/lib/sessionStats";

// Keyed by claudeSessionId so a pane's header chip and the status bar (for the
// focused pane) read one shared fetch instead of each invoking their own.
// `null` means the transcript doesn't exist yet (no turn submitted).
type State = {
  byId: Record<string, SessionStats | null>;
  refresh: (claudeSessionId: string, remoteHost?: string) => Promise<void>;
};

const inFlight = new Set<string>();

export const useSessionStats = create<State>((set) => ({
  byId: {},

  refresh: async (claudeSessionId, remoteHost) => {
    if (inFlight.has(claudeSessionId)) return;
    inFlight.add(claudeSessionId);
    try {
      const stats = await readSessionStats(claudeSessionId, remoteHost);
      set((s) => ({ byId: { ...s.byId, [claudeSessionId]: stats } }));
    } catch {
      // A failed read (SSH drop, unreadable file) keeps the last known stats
      // rather than blanking the chip; the next turn end or tick retries.
    } finally {
      inFlight.delete(claudeSessionId);
    }
  },
}));
