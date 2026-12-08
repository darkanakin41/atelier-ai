import { create } from "zustand";
import {
  runAgentSyncStep,
  runConnectorSyncStep,
  setClaudeAutoUpdater,
  type AgentSyncOutcome,
  type ConnectorSyncOutcome,
} from "@/lib/agentSyncIpc";
import { parseError } from "@/lib/error";
import { omitKey } from "@/lib/omitKey";
import { connectorStepRequest, stepRequest, type ConnectorAccountTarget, type SyncStep } from "@/lib/profileDrift";
import { useMachineProfiles } from "@/store/machineProfiles";

type StepStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export type SyncStepRun = {
  step: SyncStep;
  status: StepStatus;
  lastLine?: string;
  command?: string;
  output?: string;
  error?: string;
  // A connector step's accounts to run again, when only some failed.
  failedAccounts?: ConnectorAccountTarget[];
};

export type SyncRun = { profileName: string; startedAt: number; finishedAt?: number; steps: SyncStepRun[] };

type StepResult = Pick<SyncStepRun, "status" | "command" | "output" | "error" | "failedAccounts">;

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

// Mirrors SYNC_TIMEOUT in agent_sync.rs and CONNECTOR_TIMEOUT in connectors.rs.
const TIMEOUT_MINUTES: Record<RunnerStep["kind"], number> = { agent: 15, connector: 2 };

function runOnMachine(
  step: RunnerStep,
  host: string | undefined,
  onLine: (line: string) => void,
): Promise<AgentSyncOutcome & Partial<ConnectorSyncOutcome>> {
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
      failedAccounts: outcome.failedAccounts,
      error:
        outcome.error ??
        (outcome.timedOut
          ? `Stopped after ${TIMEOUT_MINUTES[step.kind]} minutes without finishing`
          : `Exited with status ${outcome.exitCode ?? "unknown"}`),
    };
  } catch (err) {
    return { status: "failed", command: step.command, error: parseError(err) };
  }
}

// A connector step planned for a Claude Code that a pin step of this sync
// installs must not run when that step was left out or failed: an older
// Claude Code could not put back an entry the step replaces.
function missingPin(step: SyncStep, steps: SyncStepRun[]): StepResult | null {
  if (step.kind !== "connector" || step.claudePin === undefined) return null;
  const pinned = steps.some(
    ({ step: s, status }) =>
      s.kind === "agent" && s.agentId === "claude" && s.rule.kind === "pinned" && s.rule.version === step.claudePin && status === "done",
  );
  if (pinned) return null;
  return {
    status: "failed",
    command: step.command,
    error: `Claude Code ${step.claudePin} was not installed in this sync, so ${step.connector.name} was not changed`,
  };
}

function retryStep({ step, failedAccounts }: SyncStepRun): SyncStep {
  return step.kind === "connector" && failedAccounts ? { ...step, accounts: failedAccounts } : step;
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
  // hostKey → the identity of its current run. A loop holding an older one
  // was dismissed or replaced, and must not write into the newer run.
  const tokens = new Map<string, symbol>();
  const looping = new Set<symbol>();

  const tokenFor = (hostKey: string) => {
    const token = tokens.get(hostKey) ?? Symbol(hostKey);
    tokens.set(hostKey, token);
    return token;
  };

  const liveRun = (hostKey: string, token: symbol) => (tokens.get(hostKey) === token ? get().runs[hostKey] : undefined);

  const updateRun = (hostKey: string, token: symbol, patch: (run: SyncRun) => Partial<SyncRun>) => {
    const run = liveRun(hostKey, token);
    if (run) set({ runs: { ...get().runs, [hostKey]: { ...run, ...patch(run) } } });
  };

  const updateStep = (hostKey: string, token: symbol, index: number, patch: Partial<SyncStepRun>) =>
    updateRun(hostKey, token, (run) => ({ steps: run.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)) }));

  // One loop per run: a retry while it runs only queues steps, and the loop
  // picks them up. Ending the loop and setting finishedAt happen in the same
  // tick, so a retry never queues a step after the loop's last look.
  const runQueued = async (hostKey: string, host: string | undefined, token: symbol) => {
    if (looping.has(token)) return;
    looping.add(token);
    try {
      for (;;) {
        const run = liveRun(hostKey, token);
        if (!run) return;
        const index = run.steps.findIndex((s) => s.status === "queued");
        if (index < 0) {
          updateRun(hostKey, token, () => ({ finishedAt: Date.now() }));
          return;
        }
        const { step } = run.steps[index];
        updateStep(hostKey, token, index, { status: "running", lastLine: undefined, error: undefined, output: undefined });
        const result =
          missingPin(step, run.steps) ??
          (step.kind === "auto-updater"
            ? await runAutoUpdater(step, hostKey, host)
            : await runCommand(step, host, (line) => updateStep(hostKey, token, index, { lastLine: line })));
        updateStep(hostKey, token, index, result);
      }
    } finally {
      looping.delete(token);
    }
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
      const token = Symbol(hostKey);
      tokens.set(hostKey, token);
      set({ runs: { ...get().runs, [hostKey]: run } });
      await runQueued(hostKey, host, token);
    },

    retryFailed: async (hostKey, host, stepId) => {
      const run = get().runs[hostKey];
      if (!run) return;
      const retried = (s: SyncStepRun) => s.status === "failed" && (stepId === undefined || s.step.id === stepId);
      const steps = run.steps.map((s): SyncStepRun => (retried(s) ? { step: retryStep(s), status: "queued" } : s));
      set({ runs: { ...get().runs, [hostKey]: { ...run, steps, startedAt: Date.now(), finishedAt: undefined } } });
      await runQueued(hostKey, host, tokenFor(hostKey));
    },

    cancelRemaining: (hostKey) => {
      const run = get().runs[hostKey];
      if (!run) return;
      const steps = run.steps.map((s): SyncStepRun => (s.status === "queued" ? { ...s, status: "cancelled" } : s));
      set({ runs: { ...get().runs, [hostKey]: { ...run, steps } } });
    },

    dismiss: (hostKey) => {
      tokens.delete(hostKey);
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
