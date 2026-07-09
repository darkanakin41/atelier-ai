import { create } from "zustand";
import type { Machine } from "@atelier/shared";
import { useBackend } from "@/store/backend";

type State = {
  machines: Machine[];
  loaded: boolean;
  load: () => Promise<void>;
};

// The list of every paired machine (this one and any others), used to show
// "homed on <name>" / online-offline in the launcher UI. Distinct from
// store/machine.ts, which holds only this machine's own identity.
export const useMachines = create<State>((set) => ({
  machines: [],
  loaded: false,

  load: async () => {
    try {
      const machines = await useBackend.getState().client.getMachines();
      set({ machines, loaded: true });
    } catch {
      set({ loaded: true });
    }
  },
}));
