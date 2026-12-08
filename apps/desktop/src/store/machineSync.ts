import { create } from "zustand";
import { runAgentSyncStep, runConnectorSyncStep, setClaudeAutoUpdater, type AgentSyncOutcome } from "@/lib/agentSyncIpc";
import { parseError } from "@/lib/error";
import { omitKey } from "@/lib/omitKey";
import { connectorStepRequest, stepRequest, type SyncStep } from "@/lib/profileDrift";
import { useMachineProfiles } from "@/store/machineProfiles";

export type StepStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export type SyncStepRun = {
  step: SyncStep;
  status: StepStatus;
  lastLine?: string;
  command?: string;
  output?: string;
  error?: string;
};

export type SyncRun = { profileName: string; startedAt: number; finishedAt?: number; steps: SyncStepRun[] };

type StepResult = Pick<SyncStepRun, "status" | "command" | "output" | "error">;

// In memory only: a sync belongs to this session, and other machines stay
// usable while one runs.
type State = {
  // hostKey ("local" or an SSH alias) → its latest sync.
  runs: Record<string, SyncRun>;
  // hostKey → how many items differ from its profile, as last checked.
  driftCounts: Record<string, number>;
  start: (hostKey: string, host: string | undefined, profileName: string, steps: SyncStep[]) => Promise<void>;
  // Without a step id, every failed step runs again.
  retryFailed: (hostKey: string, host: string | undefined, stepId?: string) => Promise<void>;
  cancelRemaining: (hostKey: string) => void;
  dismiss: (hostKey: string) => void;
  // null: the machine has no profile, so nothing to compare.
  setDriftCount: (hostKey: string, count: number | null) => void;
};

type RunnerStep = Extract<SyncStep, { kind: "agent" | "connector" }>;

function runOnMachine(step: RunnerStep, host: string | undefined, onLine: (line: string) => void): Promise<AgentSyncOutcome> {
  const runId = crypto.randomUUID();
  return step.kind === "agent"
    ? runAgentSyncStep(runId, host, stepRequest(step), onLine)
    : runConnectorSyncStep(runId, host, connectorStepRequest(step), onLine);
}

async function runCommand(step: RunnerStep, host: string | undefined, onLine: (line: string) => void): Promise<StepResult> {
  try {
    const outcome = await runOnMachine(step, host, onLine);
    if (outcome.exitCode === 0 && !outcome.timedOut) return { status: "done", command: outcome.command, output: outcome.output };
    return {
      status: "failed",
      command: outcome.command,
      output: outcome.output,
      error: outcome.timedOut ? "Stopped after 15 minutes without finishing" : `Exited with status ${outcome.exitCode ?? "unknown"}`,
    };
  } catch (err) {
    return { status: "failed", command: step.command, error: parseError(err) };
  }
}

async function runAutoUpdater(step: Extract<SyncStep, { kind: "auto-updater" }>, hostKey: string, host: string | undefined): Promise<StepResult> {
  const { setAutoUpdaterOwner } = useMachineProfiles.getState();
  try {
    for (const dir of step.configDirs) {
      const changed = await setClaudeAutoUpdater(host, dir, step.disable);
      await setAutoUpdaterOwner(hostKey, dir, step.disable ? (changed ? "atelier" : "user") : null);
    }
    return { status: "done", command: step.command };
  } catch (err) {
    return { status: "failed", command: step.command, error: parseError(err) };
  }
}

export const useMachineSync = create<State>((set, get) => {
  const updateStep = (hostKey: string, index: number, patch: Partial<SyncStepRun>) => {
    const run = get().runs[hostKey];
    if (!run) return;
    const steps = run.steps.map((s, i) => (i === index ? { ...s, ...patch } : s));
    set({ runs: { ...get().runs, [hostKey]: { ...run, steps } } });
  };

  const runQueued = async (hostKey: string, host: string | undefined) => {
    for (let index = 0; ; index++) {
      const run = get().runs[hostKey];
      if (!run || index >= run.steps.length) break;
      const entry = run.steps[index];
      if (entry.status !== "queued") continue;
      updateStep(hostKey, index, { status: "running", lastLine: undefined, error: undefined, output: undefined });
      const result =
        entry.step.kind === "auto-updater"
          ? await runAutoUpdater(entry.step, hostKey, host)
          : await runCommand(entry.step, host, (line) => updateStep(hostKey, index, { lastLine: line }));
      updateStep(hostKey, index, result);
    }
    const run = get().runs[hostKey];
    if (run) set({ runs: { ...get().runs, [hostKey]: { ...run, finishedAt: Date.now() } } });
  };

  return {
    runs: {},
    driftCounts: {},

    start: async (hostKey, host, profileName, steps) => {
      const run: SyncRun = {
        profileName,
        startedAt: Date.now(),
        steps: steps.map((step) => ({ step, status: "queued" })),
      };
      set({ runs: { ...get().runs, [hostKey]: run } });
      await runQueued(hostKey, host);
    },

    retryFailed: async (hostKey, host, stepId) => {
      const run = get().runs[hostKey];
      if (!run) return;
      const retried = (s: SyncStepRun) => s.status === "failed" && (stepId === undefined || s.step.id === stepId);
      const steps = run.steps.map((s): SyncStepRun => (retried(s) ? { step: s.step, status: "queued" } : s));
      set({ runs: { ...get().runs, [hostKey]: { ...run, steps, startedAt: Date.now(), finishedAt: undefined } } });
      await runQueued(hostKey, host);
    },

    cancelRemaining: (hostKey) => {
      const run = get().runs[hostKey];
      if (!run) return;
      const steps = run.steps.map((s): SyncStepRun => (s.status === "queued" ? { ...s, status: "cancelled" } : s));
      set({ runs: { ...get().runs, [hostKey]: { ...run, steps } } });
    },

    dismiss: (hostKey) => {
      const { [hostKey]: _dismissed, ...runs } = get().runs;
      set({ runs });
    },

    setDriftCount: (hostKey, count) => {
      const counts = get().driftCounts;
      if (count === null ? !(hostKey in counts) : counts[hostKey] === count) return;
      set({ driftCounts: count === null ? omitKey(counts, hostKey) : { ...counts, [hostKey]: count } });
    },
  };
});

export function syncSummary(run: SyncRun): {
  state: "running" | "done" | "failed";
  current: number;
  total: number;
  failed: number;
} {
  const total = run.steps.length;
  const failed = run.steps.filter((s) => s.status === "failed").length;
  if (run.finishedAt === undefined) {
    const running = run.steps.findIndex((s) => s.status === "running");
    const current = running >= 0 ? running + 1 : run.steps.filter((s) => s.status !== "queued").length;
    return { state: "running", current, total, failed };
  }
  return { state: failed > 0 ? "failed" : "done", current: total, total, failed };
}
