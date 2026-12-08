import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AgentSyncRequest, ConnectorSyncRequest } from "@/lib/profileDrift";

export type AgentSyncOutcome = { command: string; exitCode: number | null; timedOut: boolean; output: string };

const OUTPUT_EVENT = "agent-sync-output";

// The listener is in place before the command starts, so no early output
// line is lost.
async function withSyncOutput<T>(runId: string, onLine: (line: string) => void, run: () => Promise<T>): Promise<T> {
  const off = await listen<{ id: string; line: string }>(OUTPUT_EVENT, (e) => {
    if (e.payload.id === runId) onLine(e.payload.line);
  });
  try {
    return await run();
  } finally {
    off();
  }
}

// undefined host = this machine.
export function runAgentSyncStep(
  runId: string,
  host: string | undefined,
  step: AgentSyncRequest,
  onLine: (line: string) => void,
): Promise<AgentSyncOutcome> {
  return withSyncOutput(runId, onLine, () =>
    invoke<AgentSyncOutcome>("run_agent_sync_step", { runId, host: host ?? null, step }),
  );
}

// The secrets never pass through here: Rust reads them from the keychain.
export function runConnectorSyncStep(
  runId: string,
  host: string | undefined,
  step: ConnectorSyncRequest,
  onLine: (line: string) => void,
): Promise<AgentSyncOutcome> {
  return withSyncOutput(runId, onLine, () =>
    invoke<AgentSyncOutcome>("run_connector_sync_step", { runId, host: host ?? null, step }),
  );
}

// configDir "" = the default ~/.claude account.
export function setClaudeAutoUpdater(host: string | undefined, configDir: string, disabled: boolean): Promise<boolean> {
  return invoke<boolean>("set_claude_auto_updater", { host: host ?? null, configDir: configDir || null, disabled });
}
