import type { StoreApi } from "zustand";
import { toast } from "sonner";
import { revealWorkspacePanelTab } from "@/lib/workspacePanelTab";
import type { State } from "./state";

export function createUiSlice(
  set: StoreApi<State>["setState"],
  get: StoreApi<State>["getState"],
): Pick<
  State,
  | "windowFocused"
  | "setWindowFocused"
  | "previewDetections"
  | "previewUrls"
  | "panelRevealRequest"
  | "envEditRequest"
  | "setDetectedPreviewUrl"
  | "openPreviewPane"
  | "revealPanel"
  | "requestEnvEdit"
> {
  return {
    windowFocused: true,
    setWindowFocused: (focused) => set({ windowFocused: focused }),
    previewDetections: {},
    previewUrls: {},
    panelRevealRequest: {},
    envEditRequest: {},

    setDetectedPreviewUrl: (workspaceId, url) => {
      if (get().previewDetections[workspaceId] === url) return;
      if (get().previewUrls[workspaceId] === url) return;
      set({ previewDetections: { ...get().previewDetections, [workspaceId]: url } });
      const id = toast(`Dev server detected — ${url.replace(/^https?:\/\//, "")}`, {
        action: {
          label: "Open preview",
          onClick: () => {
            revealWorkspacePanelTab(workspaceId, "preview");
            get().openPreviewPane(workspaceId, url);
            toast.dismiss(id);
          },
        },
      });
    },

    openPreviewPane: (workspaceId, url) => {
      set((s) => {
        if (!s.layouts[workspaceId]) return s;
        const { [workspaceId]: _cleared, ...previewDetections } = s.previewDetections;
        return {
          previewUrls: url !== undefined ? { ...s.previewUrls, [workspaceId]: url } : s.previewUrls,
          previewDetections,
        };
      });
    },

    revealPanel: (workspaceId) => {
      set((s) => ({
        panelRevealRequest: { ...s.panelRevealRequest, [workspaceId]: (s.panelRevealRequest[workspaceId] ?? 0) + 1 },
      }));
    },

    requestEnvEdit: (workspaceId) => {
      set((s) => ({
        envEditRequest: { ...s.envEditRequest, [workspaceId]: (s.envEditRequest[workspaceId] ?? 0) + 1 },
      }));
    },
  };
}
