import type { StoreApi } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { omitKey } from "@/lib/omitKey";
import { parseError } from "@/lib/error";
import { getPersisted } from "@/lib/lazyStorePersist";
import { addAndPersist } from "@/lib/addAndPersist";
import { useDiffReviews } from "../diffReviews";
import { useRecentFiles } from "../recentFiles";
import { useClosedPanes } from "../closedPanes";
import { useSettings } from "../settings";
import { collectLeaves, findLeaf, replaceSession } from "@/lib/paneTree";
import { rehydrate, migrateBlueprint, assignPaneAgents, scrollbackIdsOf, type RestorableLayout } from "@/lib/sessionRestore";
import { ptyIdFor } from "@/lib/workspaceTypes";
import { teardownPtySession } from "@/lib/ptySessionTeardown";
import type { Workspace, WorkspaceLayout, WorkspaceSnapshot, State } from "./state";
import {
  store,
  CACHE_KEY,
  HISTORY_KEY,
  LAYOUTS_KEY,
  SAVED_KEY,
  ACTIVE_KEY,
  migrateWorkspace,
  migrateToProjects,
  deriveLegacyBlueprints,
  upsertHistory,
  persistCache,
  persistHistory,
  persistSessions,
  persistActiveId,
  trackTerminalFocus,
  clearScrollback,
} from "./state";
import { useProjects } from "../projects";

// Shared by togglePin/toggleMute — same read/flip/persist shape, only the
// flipped field differs.
async function toggleFlag(
  get: StoreApi<State>["getState"],
  set: StoreApi<State>["setState"],
  id: string,
  field: "pinned" | "muted",
) {
  const next = get().workspaces.map((w) =>
    w.id === id ? { ...w, [field]: !w[field] } : w,
  );
  set({ workspaces: next });
  await persistCache(next);
}

export function createWorkspaceSlice(
  set: StoreApi<State>["setState"],
  get: StoreApi<State>["getState"],
): Pick<
  State,
  | "workspaces"
  | "history"
  | "activeId"
  | "openRequest"
  | "loaded"
  | "loadError"
  | "load"
  | "create"
  | "rename"
  | "updateLaunchDefaults"
  | "updateAgent"
  | "togglePin"
  | "toggleMute"
  | "setProject"
  | "keepFolders"
  | "remove"
  | "removeHistoryEntry"
  | "clearHistory"
  | "open"
> {
  return {
    workspaces: [],
    history: [],
    activeId: undefined,
    openRequest: 0,
    loaded: false,
    loadError: null,

    load: async () => {
      set({ loadError: null });
      try {
        await useProjects.getState().load();
        // Legacy persisted "board" workspaces (the removed ticketing feature) predate
        // the `type` field being narrowed to "workbench" only — drop them rather than
        // let migrateWorkspace's `?? "workbench"` fallback (a no-op on a truthy
        // "board") coerce them into a broken, folder-less workbench.
        const migratedFrom = (await getPersisted<Workspace[]>(store, CACHE_KEY, []))
          .map(migrateWorkspace)
          .filter((w) => w.type === "workbench");
        // A failure here (e.g. a disk write erroring mid-migration) must not
        // leave `loaded` stuck false forever — fail soft to the un-migrated list
        // (workspaces without a projectId fall into an "Unknown project" bucket
        // in the sidebar rather than bricking the app on the loading screen).
        let cached = migratedFrom;
        try {
          cached = await migrateToProjects(migratedFrom);
          if (cached !== migratedFrom) await persistCache(cached);
        } catch (err) {
          console.error("workspace-project migration failed, continuing un-migrated", err);
        }
        type RawSnapshot = Omit<WorkspaceSnapshot, "type"> & { type?: WorkspaceSnapshot["type"] };
        const history = (await getPersisted<RawSnapshot[]>(store, HISTORY_KEY, []))
          .filter((h) => (h.type ?? "workbench") === "workbench")
          .map((h): WorkspaceSnapshot => ({ ...h, type: "workbench" }));
        const savedActiveId = await getPersisted<string | undefined>(store, ACTIVE_KEY, undefined);

        const savedSessions =
          (await store.get<Record<string, RestorableLayout>>(SAVED_KEY)) ??
          deriveLegacyBlueprints(await store.get<Record<string, WorkspaceLayout>>(LAYOUTS_KEY));

        const layouts: Record<string, WorkspaceLayout> = {};
        const restorable: Record<string, RestorableLayout> = {};
        for (const [id, raw] of Object.entries(savedSessions)) {
          const ws = cached.find((w) => w.id === id);
          if (ws) {
            const bp = assignPaneAgents(migrateBlueprint(raw as RestorableLayout), ws.agentId);
            restorable[id] = bp;
            layouts[id] = { root: null, activeSessionId: "" };
          }
        }

        // Closed panes keep their output for a reopen, but no list of them outlives a quit or a crash.
        // An empty list can also be a damaged store file, whose output must stay recoverable.
        const keep = Object.values(restorable).flatMap(scrollbackIdsOf);
        if (keep.length > 0) void invoke("scrollback_prune", { keep }).catch(() => {});

        set({ workspaces: cached, history, layouts, restorable, loaded: true });
        if (savedActiveId && cached.some((w) => w.id === savedActiveId)) get().open(savedActiveId);
      } catch (err) {
        console.error("Failed to load workspaces", err);
        set({ loadError: parseError(err), loaded: false });
      }
    },

    create: async ({ name, folder, folders, agentId, remoteHost, projectId, env, setup, run, launchDefaults }) => {
      const id = crypto.randomUUID();
      const ws: Workspace = {
        id,
        type: "workbench",
        name,
        folder,
        folders,
        agentId,
        remoteHost,
        projectId,
        env,
        setup,
        run,
        launchDefaults,
        createdAt: Date.now(),
        sessionCount: 0,
      };
      await addAndPersist(store, CACHE_KEY, ws, () => get().workspaces, (workspaces) => set({ workspaces }));
      return id;
    },

    rename: async (id, name) => {
      const next = get().workspaces.map((w) => (w.id === id ? { ...w, name } : w));
      const history = get().history.map((h) => (h.id === id ? { ...h, name } : h));
      set({ workspaces: next, history });
      await persistCache(next);
      await persistHistory(history);
    },

    updateLaunchDefaults: async (workspaceId, launchDefaults) => {
      const next = get().workspaces.map((w) =>
        w.id === workspaceId ? { ...w, launchDefaults } : w,
      );
      set({ workspaces: next });
      await persistCache(next);
    },

    updateAgent: async (workspaceId, agentId) => {
      const next = get().workspaces.map((w) =>
        w.id === workspaceId ? { ...w, agentId } : w,
      );
      const history = get().history.map((h) =>
        h.id === workspaceId ? { ...h, agentId } : h,
      );
      set({ workspaces: next, history });
      await persistCache(next);
      await persistHistory(history);
    },

    togglePin: (id) => toggleFlag(get, set, id, "pinned"),

    toggleMute: (id) => toggleFlag(get, set, id, "muted"),

    setProject: async (id, projectId) => {
      const next = get().workspaces.map((w) => (w.id === id ? { ...w, projectId } : w));
      set({ workspaces: next });
      await persistCache(next);
    },

    keepFolders: async (id, folders) => {
      const next = get().workspaces.map((w) =>
        w.id === id ? { ...w, folder: folders[0], folders: folders.length > 1 ? folders : undefined } : w,
      );
      set({ workspaces: next });
      await persistCache(next);
    },

    remove: async (id) => {
      const { [id]: removedLayout, ...remainingLayouts } = get().layouts;
      const remainingRestorable = omitKey(get().restorable, id);
      const remainingLastFocused = omitKey(get().lastFocusedTerminalPane, id);
      const remainingPreviewDetections = omitKey(get().previewDetections, id);
      const remainingPreviewUrls = omitKey(get().previewUrls, id);
      // A removed workspace's id is never reused, so a stale entry would
      // otherwise sit in recentFiles (and its persisted store) for the rest of
      // the app's lifetime, re-copied on every add() for any other live workspace.
      useRecentFiles.getState().clear(id);
      useDiffReviews.getState().clear(id);
      useClosedPanes.getState().dropWorkspace(id);
      void useSettings.getState().clearWorkspaceLayout(id);
      // A removed workspace may not be mounted — App.tsx only mounts the pane
      // trees of recent workspaces. Then no Terminal exists for its sessions and usePtySession's unmount-cleanup teardown never
      // fires for them. Tear each one down here instead. See #455. Kill the
      // pty before clearing its scrollback file: for a still-live pane (an
      // active workspace being removed) the pty's reader thread keeps
      // appending until it's killed, so clearing first can let it recreate
      // the file after this loop deletes it.
      for (const leaf of collectLeaves(removedLayout?.root ?? null)) {
        teardownPtySession(ptyIdFor(leaf.session));
        clearScrollback(leaf.session.scrollbackId);
      }
      const wasActive = get().activeId === id;
      const next = get().workspaces.filter((w) => w.id !== id);
      const activeId = wasActive ? undefined : get().activeId;
      set({
        workspaces: next,
        layouts: remainingLayouts,
        restorable: remainingRestorable,
        lastFocusedTerminalPane: remainingLastFocused,
        previewDetections: remainingPreviewDetections,
        previewUrls: remainingPreviewUrls,
        activeId,
      });
      await persistCache(next);
      await persistSessions(remainingLayouts, remainingRestorable);
      if (wasActive) await persistActiveId(undefined);
    },

    removeHistoryEntry: async (id) => {
      const history = get().history.filter((h) => h.id !== id);
      set({ history });
      await persistHistory(history);
    },

    clearHistory: async () => {
      set({ history: [] });
      await persistHistory([]);
    },

    open: (id) => {
      const s = get();
      const ws = s.workspaces.find((w) => w.id === id);
      if (!ws) return;
      const now = Date.now();
      const history = upsertHistory(s.history, { ...ws, lastOpenedAt: now });
      let workspaces = s.workspaces.map((w) => (w.id === id ? { ...w, lastOpenedAt: now } : w));

      let layout: WorkspaceLayout = s.layouts[id] ?? { root: null, activeSessionId: "" };
      let restorable = s.restorable;

      if (s.restorable[id] && !layout.root) {
        const bp = s.restorable[id];
        const { root, activeSessionId } = rehydrate(bp);
        layout = { root, activeSessionId };
        const { [id]: _consumed, ...rest } = s.restorable;
        restorable = rest;
        workspaces = workspaces.map((w) => (w.id === id ? { ...w, sessionCount: collectLeaves(root).length } : w));
      }

      if (layout.root) {
        const unreadLeaves = collectLeaves(layout.root).filter((l) => l.session.unread);
        let root = layout.root;
        for (const leaf of unreadLeaves) {
          root = replaceSession(root, leaf.session.sessionId, (sess) => ({ ...sess, unread: false })) ?? root;
        }
        if (root !== layout.root) layout = { ...layout, root };
      }

      // Seed the terminal-pane tracker from the rehydrated/active layout, so
      // grab-mode Attach (#205) has a target right after a restart — before the
      // user explicitly focuses any pane. No-ops if the active pane isn't
      // terminal-kind (see trackTerminalFocus).
      let lastFocusedTerminalPane = s.lastFocusedTerminalPane;
      if (layout.root && layout.activeSessionId) {
        const activeLeaf = findLeaf(layout.root, layout.activeSessionId);
        if (activeLeaf) {
          lastFocusedTerminalPane = trackTerminalFocus(s.lastFocusedTerminalPane, id, activeLeaf.session);
        }
      }

      const layouts = { ...s.layouts, [id]: layout };
      set({ activeId: id, openRequest: s.openRequest + 1, workspaces, history, layouts, restorable, lastFocusedTerminalPane });
      if (history !== s.history) void persistHistory(history);
      void persistCache(workspaces);
      void persistSessions(layouts, restorable);
      void persistActiveId(id);
    },
  };
}
