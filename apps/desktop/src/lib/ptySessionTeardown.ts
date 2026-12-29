import tauriTransport from "./SessionManager";
import { statusTransport } from "./statusTransport";
import { clearPendingState } from "./statusEventCorrelation";
import { stopTracking } from "./backgroundShellDetector";
import { stopTracking as stopRemoteTracking } from "./remoteBackgroundShellDetector";
import { useChats } from "@/store/chat";

// Fully tears down a genuinely-gone PTY session: the Rust process, its
// local/remote status watcher, any pending debounced correlation state, and
// background-shell tracking (local + remote).
//
// Called from the store actions that can drop a session's ptyId from every
// workspace's layout while its owning workspace is backgrounded (#455):
// closeSession, resetSession (for the pre-reset ptyId), and workspace
// removal — no pane is mounted for those, so usePtySession's own unmount
// cleanup (which duplicates a subset of these calls, gated on `deterministic`
// for the status-watcher stop) never fires for them. Every underlying call
// here is idempotent/self-swallowing for an id that was never started or is
// already gone, so it's safe to also run for a still-mounted pane, ahead of
// that pane's own cleanup.
export function teardownPtySession(ptyId: string): void {
  clearPendingState(ptyId);
  stopTracking(ptyId);
  stopRemoteTracking(ptyId);
  statusTransport.stopLocal(ptyId);
  statusTransport.stopRemote(ptyId);
  tauriTransport.kill(ptyId);
  void useChats.getState().close(ptyId).catch(() => {});
}
