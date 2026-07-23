import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { subscribeById } from "@/lib/tauriEventSubscription";

export type GrabSelection = {
  type: "select" | "context";
  selector: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

type GrabSelectedPayload = GrabSelection & { id: string };

// Minimal PoC glue for the grab-mode overlay spike (#199): toggles the JS-side
// armed flag in the preview webview and surfaces the last selection posted
// back from it. The confirmation-sheet UI that turns a selection into
// something actionable is out of scope here — that's #203.
export function usePreviewGrabMode(workspaceId: string) {
  const [armed, setArmed] = useState(false);
  const [lastSelection, setLastSelection] = useState<GrabSelection | null>(null);

  useEffect(() => {
    return subscribeById<GrabSelectedPayload>("preview-grab-selected", workspaceId, ({ id: _id, ...selection }) => {
      setLastSelection(selection);
    });
  }, [workspaceId]);

  const toggle = useCallback(() => {
    const next = !armed;
    setArmed(next);
    invoke("preview_grab_set_armed", { id: workspaceId, armed: next }).catch(() => {});
  }, [armed, workspaceId]);

  return { armed, toggle, lastSelection };
}
