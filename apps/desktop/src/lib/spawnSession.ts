import tauriTransport from "./SessionManager";
import { PtyStreamer } from "./ptyStreaming";

export type SpawnSessionOptions = {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  rows: number;
  cols: number;
  workspaceId: string;
  ownerMachineId: string;
  controllerMachineId: string;
  onExit?: (exitCode: number | null) => void;
};

export type SpawnedSession = {
  ptySessionId: string;
  sessionId: string;
  stop: () => void;
};

// Headless spawn for a relay-launched session: no xterm, no status/title
// watchers, no dev-server detection — those are terminal-view concerns for a
// mounted pane (usePtySession.ts). A relay-launched session on the owning
// machine has no visible pane, so none of that applies; this only needs to
// get bytes from the PTY into the backend stream so the requesting machine
// can watch them via the existing GET /sessions/:id/watch.
export async function spawnSession(options: SpawnSessionOptions): Promise<SpawnedSession> {
  const ptySessionId = crypto.randomUUID();
  const streamer = new PtyStreamer(crypto.randomUUID());

  // Registered before the pty even starts: a fast-exiting child (bad folder,
  // bad agent command) can fire pty-exit while streamer.start()'s network
  // round trip is still pending, and Tauri events aren't buffered for late
  // subscribers — subscribing any later risks missing it and leaving the
  // backend session stuck "running" forever.
  const unlistenExit = tauriTransport.onExit((id, exitCode) => {
    if (id !== ptySessionId) return;
    unlistenExit();
    void streamer.close(exitCode);
    options.onExit?.(exitCode);
  });

  await tauriTransport.start(
    {
      id: ptySessionId,
      command: options.command,
      args: options.args,
      cwd: options.cwd,
      env: options.env,
      rows: options.rows,
      cols: options.cols,
    },
    (bytes) => streamer.forward(bytes),
  );

  await streamer.start(options.workspaceId, options.ownerMachineId, options.controllerMachineId);

  return {
    ptySessionId,
    sessionId: streamer.sessionId,
    stop: () => {
      unlistenExit();
      tauriTransport.kill(ptySessionId);
      void streamer.close(null);
    },
  };
}
