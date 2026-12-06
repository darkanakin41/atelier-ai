import { useCallback } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useConfirm } from "@/lib/useConfirm";
import { hasRunningAgents } from "@/lib/runningAgents";
import { RELEASES_URL } from "@/lib/updates";
import { useUpdates } from "@/store/updates";
import { useSettings } from "@/store/settings";
import { useWorkspaces } from "@/store/workspaces";

// The install restarts the app, which ends every session: it always asks
// first. A build that cannot replace itself (a .deb) opens the releases page.
export function useInstallUpdate() {
  const { confirm, confirmDialogJsx } = useConfirm();

  const requestInstall = useCallback(async () => {
    const status = useUpdates.getState().status;
    if (status.kind !== "available") return;
    if (!status.update.installable) {
      void openUrl(RELEASES_URL);
      return;
    }
    const running = hasRunningAgents(useWorkspaces.getState().layouts);
    const ok = await confirm({
      title: `Install Atelier ${status.update.version}?`,
      description: running
        ? "Agents are still running. Atelier restarts to finish the update, which terminates every running session."
        : "Atelier restarts to finish the update.",
      confirmLabel: "Install and restart",
      destructive: running,
    });
    if (!ok) return;
    await useSettings.getState().flushLayoutPersist();
    await useUpdates.getState().install();
  }, [confirm]);

  return { requestInstall, confirmDialogJsx };
}
