import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { useBackend } from "@/store/backend";
import { mergeSkills, type MergedSkill, type LocalSkill } from "@/lib/mergeSkills";
import type { SkillFile } from "@atelier/shared";

type Scope = "user" | "project";

type State = {
  rows: MergedSkill[];
  status: "idle" | "loading" | "done" | "error";
  error: string | null;
  loadedKey: string | null;
  serverAvailable: boolean;
  refresh: (workspaceId: string, folder: string, remoteHost: string | null) => Promise<void>;
  install: (name: string, scope: Scope, folder: string, remoteHost: string | null) => Promise<void>;
  update: (name: string, scope: Scope, folder: string, remoteHost: string | null) => Promise<void>;
  upload: (name: string, scope: Scope, folder: string, description: string, remoteHost: string | null) => Promise<void>;
};

function readLocal(folder: string, remoteHost: string | null): Promise<LocalSkill[]> {
  return remoteHost
    ? invoke<LocalSkill[]>("read_remote_skills", { host: remoteHost, folder })
    : invoke<LocalSkill[]>("read_local_skills", { folder });
}

function writeTree(name: string, scope: Scope, folder: string, files: SkillFile[], remoteHost: string | null): Promise<void> {
  return remoteHost
    ? invoke("write_remote_skill_tree", { host: remoteHost, folder, scope, name, files })
    : invoke("write_local_skill_tree", { folder, scope, name, files });
}

function readTree(name: string, scope: Scope, folder: string, remoteHost: string | null): Promise<SkillFile[]> {
  return remoteHost
    ? invoke<SkillFile[]>("read_remote_skill_tree", { host: remoteHost, folder, scope, name })
    : invoke<SkillFile[]>("read_local_skill_tree", { folder, scope, name });
}

export const useSkills = create<State>((set, get) => ({
  rows: [],
  status: "idle",
  error: null,
  loadedKey: null,
  serverAvailable: true,

  refresh: async (_workspaceId, folder, remoteHost) => {
    const key = `${folder}|${remoteHost ?? ""}`;
    set({ status: "loading", error: null });
    try {
      // Local enumeration targets the workspace's own machine (remote host over
      // SSH when remoteHost is set, otherwise this machine) and is the essential
      // source — a failure here is a real error. The backend store is optional:
      // when it isn't reachable (e.g. not deployed) we still show local skills,
      // and serverAvailable=false hides the server-only affordances in the UI.
      let serverAvailable = true;
      const serverP = useBackend
        .getState()
        .client.getSkills()
        .catch(() => {
          serverAvailable = false;
          return [];
        });
      const [local, server] = await Promise.all([readLocal(folder, remoteHost), serverP]);
      set({ rows: mergeSkills(server, local), status: "done", loadedKey: key, serverAvailable });
    } catch (e) {
      set({ status: "error", error: e instanceof Error ? e.message : String(e) });
    }
  },

  install: async (name, scope, folder, remoteHost) => {
    const client = useBackend.getState().client;
    const tree = await client.getSkill(name);
    await writeTree(name, scope, folder, tree.files, remoteHost);
    await get().refresh("", folder, remoteHost);
  },

  update: async (name, scope, folder, remoteHost) => {
    await get().install(name, scope, folder, remoteHost);
  },

  upload: async (name, scope, folder, description, remoteHost) => {
    const client = useBackend.getState().client;
    const files = await readTree(name, scope, folder, remoteHost);
    await client.createSkill({ name, description, files });
    await get().refresh("", folder, remoteHost);
  },
}));
