import { create } from "zustand";
import { checkForUpdate, installUpdate, type AvailableUpdate } from "@/lib/updates";

export type UpdateStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "upToDate" }
  | { kind: "available"; update: AvailableUpdate }
  | { kind: "downloading"; update: AvailableUpdate; downloaded: number; total: number | null }
  | { kind: "error"; message: string };

type State = {
  status: UpdateStatus;
  // A quiet check (startup, periodic) reports only a new version: "up to date"
  // and failures (offline, a dev build) would be noise nobody asked for.
  check: (opts?: { quiet?: boolean }) => Promise<void>;
  install: () => Promise<void>;
  dismiss: () => void;
};

export const useUpdates = create<State>((set, get) => ({
  status: { kind: "idle" },

  check: async ({ quiet = false } = {}) => {
    const before = get().status.kind;
    if (before === "checking" || before === "downloading") return;
    if (!quiet) set({ status: { kind: "checking" } });
    try {
      const update = await checkForUpdate();
      if (update) set({ status: { kind: "available", update } });
      else if (!quiet) set({ status: { kind: "upToDate" } });
    } catch (e) {
      if (quiet) console.error("Update check failed", e);
      else set({ status: { kind: "error", message: String(e) } });
    }
  },

  install: async () => {
    const status = get().status;
    if (status.kind !== "available") return;
    const { update } = status;
    set({ status: { kind: "downloading", update, downloaded: 0, total: null } });
    try {
      await installUpdate(({ downloaded, total }) =>
        set({ status: { kind: "downloading", update, downloaded, total } }),
      );
    } catch (e) {
      set({ status: { kind: "error", message: String(e) } });
    }
  },

  dismiss: () => set({ status: { kind: "idle" } }),
}));
