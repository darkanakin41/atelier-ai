import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { LazyStore } from "@tauri-apps/plugin-store";
import { useBackend } from "@/store/backend";

const configStore = new LazyStore("config.json");

type State = {
  machineId: string | null;
  loaded: boolean;

  load: () => Promise<void>;
  pair: (name: string) => Promise<void>;
  clearPairing: () => Promise<void>;
};

export const useMachine = create<State>((set) => ({
  machineId: null,
  loaded: false,

  load: async () => {
    try {
      const machineId = (await configStore.get<string>("machineId")) ?? null;
      set({ machineId, loaded: true });
    } catch {
      // Disk read failed — stay unpaired rather than stranding callers on a
      // rejected promise; the pairing dialog will show and re-pair.
      set({ machineId: null, loaded: true });
    }
  },

  pair: async (name) => {
    const hostname = await invoke<string>("get_hostname");
    const machine = await useBackend.getState().client.pairMachine({ name, hostname });
    await configStore.set("machineId", machine.id);
    await configStore.save();
    set({ machineId: machine.id });
  },

  // The backend's record of this machine is gone (e.g. its DB was reset) —
  // drop the stale local pairing so the pairing dialog reappears. Called from
  // MachineControlClient.onNotFound (wired in App.tsx), which fires when the
  // backend closes the control socket with code 1008 (machine not found).
  clearPairing: async () => {
    await configStore.delete("machineId");
    await configStore.save();
    set({ machineId: null });
  },
}));
