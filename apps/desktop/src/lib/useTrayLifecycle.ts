import { useEffect, useRef } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { collectLeaves } from "@/lib/paneTree";
import type { WorkspaceLayout } from "@/store/workspaces";
import type { ConfirmOptions } from "@/lib/useConfirm";
import { useSettings } from "@/store/settings";

// Closing the window (the Rust side hides it to the tray instead of
// quitting — see src-tauri/src/lib.rs) never terminates anything, so it no
// longer needs a confirm gate. The tray's "Quit" item is the only path that
// actually exits the process, so THIS is where an in-flight-agent warning
// belongs: it asks the frontend (via this event) to confirm, then force-
// closes the window (destroy() bypasses the hide-instead-of-close
// interceptor, so the app actually exits).
export function useTrayLifecycle(
  layouts: Record<string, WorkspaceLayout>,
  confirmQuit: (options: ConfirmOptions) => Promise<boolean>,
) {
  const layoutsRef = useRef(layouts);
  useEffect(() => { layoutsRef.current = layouts; }, [layouts]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    listen("tray://quit-requested", async () => {
      const anyBusy = Object.values(layoutsRef.current).some(
        (l) =>
          l.root &&
          collectLeaves(l.root).some(
            (leaf) => leaf.session.status === "working" || leaf.session.status === "blocked",
          ),
      );
      if (anyBusy) {
        const ok = await confirmQuit({
          title: "Agents are still running",
          description: "Quit anyway? Running sessions will be terminated.",
          confirmLabel: "Quit",
          cancelLabel: "Cancel",
          destructive: true,
        });
        if (!ok) return;
      }
      // A resize right before quitting could still have a debounced layout
      // write pending — flush it now, since destroy() ends the process
      // before the debounce timer would otherwise fire (#274).
      await useSettings.getState().flushLayoutPersist();
      void getCurrentWindow().destroy();
    }).then((fn) => {
      unlisten = fn;
      // Cleanup may run before the registration promise resolves; invoke the
      // freshly-resolved unlisten immediately so no listener leaks.
      if (disposed) fn();
    });
    return () => { disposed = true; unlisten?.(); };
  }, [confirmQuit]);
}
