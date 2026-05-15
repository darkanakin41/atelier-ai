import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { makeBackendClient, type BackendClient } from "@/lib/backendClient";

const configStore = new LazyStore("config.json");
const DEFAULT_URL = "http://localhost:3000";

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
    const saved = await configStore.get<string>("backendUrl");
    const url = saved ?? DEFAULT_URL;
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

export const getBackendClient = () => useBackend.getState().client;
export const isOnline = () => useBackend.getState().online;
