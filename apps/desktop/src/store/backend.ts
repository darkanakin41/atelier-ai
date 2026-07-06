import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { makeBackendClient, type BackendClient } from "@/lib/backendClient";

const configStore = new LazyStore("config.json");
export const DEFAULT_URL = "http://localhost:3000";

type State = {
  url: string;
  online: boolean;
  client: BackendClient;

  load: () => Promise<void>;
  setUrl: (url: string) => Promise<void>;
  markOnline: () => void;
  markOffline: () => void;
};

export const useBackend = create<State>((set) => ({
  url: DEFAULT_URL,
  online: false,
  client: makeBackendClient(DEFAULT_URL),

  load: async () => {
    let url = DEFAULT_URL;
    try {
      url = (await configStore.get<string>("backendUrl")) ?? DEFAULT_URL;
    } catch {
      // Disk read failed — fall back to the default URL rather than stranding
      // callers (e.g. App's loadBackend().then(() => load())) on a rejected promise.
    }
    set({ url, client: makeBackendClient(url) });
  },

  setUrl: async (url) => {
    await configStore.set("backendUrl", url);
    await configStore.save();
    set({ url, client: makeBackendClient(url) });
  },

  markOnline: () => set({ online: true }),
  markOffline: () => set({ online: false }),
}));
