import { create } from "zustand";
import type { ActivityDigestEntry } from "@atelier/shared";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { useBackend, DEFAULT_URL } from "@/store/backend";
import { configStore } from "@/lib/configStore";

// No prior last-seen timestamp exists on a machine's very first digest check —
// fall back to this lookback rather than querying "since the epoch", which
// would return nothing useful anyway once pty_events retention (24h default,
// see apps/backend/src/db/ptyEvents.ts) has pruned older rows.
const DEFAULT_LOOKBACK_MS = 24 * 60 * 60 * 1000;

type State = {
  entries: ActivityDigestEntry[];
  dismissed: boolean;

  fetch: () => Promise<void>;
  dismiss: () => void;
};

export const useActivityDigest = create<State>((set) => ({
  entries: [],
  dismissed: false,

  fetch: async () => {
    const { url, client } = useBackend.getState();
    // Unconfigured (still the local default) means there's no cross-machine
    // backend to ask — nothing to fetch.
    if (url === DEFAULT_URL) return;

    let lastSeenAt: string | null = null;
    try {
      lastSeenAt = await getPersisted<string | null>(configStore, "activityLastSeenAt", null);
    } catch {
      lastSeenAt = null;
    }
    const since = lastSeenAt ?? new Date(Date.now() - DEFAULT_LOOKBACK_MS).toISOString();

    try {
      const entries = await client.getActivityDigest(since);
      set({ entries, dismissed: false });
      await setPersisted(configStore, "activityLastSeenAt", new Date().toISOString());
    } catch {
      // Backend unreachable — leave the persisted last-seen timestamp
      // untouched so the next successful check still covers this window.
    }
  },

  dismiss: () => set({ dismissed: true }),
}));
