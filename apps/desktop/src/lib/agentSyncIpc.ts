import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AgentSyncRequest } from "@/lib/profileDrift";

export type AgentSyncOutcome = { command: string; exitCode: number | null; timedOut: boolean; output: string };

const OUTPUT_EVENT = "agent-sync-output";

// undefined host = this machine. The listener is in place before the command
// starts, so no early output line is lost.
export async function runAgentSyncStep(
  runId: string,
  host: string | undefined,
  step: AgentSyncRequest,
  onLine: (line: string) => void,
): Promise<AgentSyncOutcome> {
  const off = await listen<{ id: string; line: string }>(OUTPUT_EVENT, (e) => {
    if (e.payload.id === runId) onLine(e.payload.line);
  });
  try {
    return await invoke<AgentSyncOutcome>("run_agent_sync_step", { runId, host: host ?? null, step });
  } finally {
    off();
  }
}

// configDir "" = the default ~/.claude account.
export function setClaudeAutoUpdater(host: string | undefined, configDir: string, disabled: boolean): Promise<boolean> {
  return invoke<boolean>("set_claude_auto_updater", { host: host ?? null, configDir: configDir || null, disabled });
}
