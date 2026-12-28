import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { LazyStore } from "@tauri-apps/plugin-store";
import { parseError } from "@/lib/error";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { omitKey } from "@/lib/omitKey";
import {
  checkKey,
  findCheckRun,
  parseCheckResults,
  readWorkState,
  savedCheckResults,
  type CheckFolder,
  type CheckOutcome,
  type CheckRequest,
  type CheckResult,
  type CheckRun,
} from "@/lib/projectCheck";

const KEY = "results";
const STOP_RETRY_MS = 1_000;
const store = new LazyStore("project-checks.json");

type State = {
  /** In order of request. The first of each machine runs, the others wait. */
  runs: CheckRun[];
  results: Record<string, CheckResult>;
  /** The last work state read of a folder with a result. */
  workStates: Record<string, string>;
  loaded: boolean;
  load: () => Promise<void>;
  /** Joins the check that the folder already has. Settles once it is over, without a result when it was dropped. */
  request: (request: CheckRequest, automatic: boolean) => Promise<CheckResult | undefined>;
  stop: (key: string) => void;
  stopAutomatic: (matches: (run: CheckRequest) => boolean, reason: "agent" | "dropped") => void;
  /** Reads if the files changed since the result, when the folder has one. */
  refreshWorkState: (folder: CheckFolder) => Promise<void>;
  forget: (isGone: (key: string) => boolean) => void;
};

export const useProjectChecks = create<State>((set, get) => {
  const settled = new Map<string, { promise: Promise<CheckResult | undefined>; resolve: (result?: CheckResult) => void }>();
  /** The latest read whose answer counts, by folder. */
  const answeredRead = new Map<string, number>();
  let reads = 0;

  const persist = () => {
    if (!get().loaded) return;
    setPersisted(store, KEY, savedCheckResults(get().results)).catch((e) => console.error("Failed to persist check results", e));
  };

  const readState = async ({ host, folder }: CheckFolder, isUrgent: boolean) => {
    const key = checkKey({ host, folder });
    if (get().results[key]?.workState == null) return;
    const read = ++reads;
    const workState = await readWorkState({ host, folder }, isUrgent).catch(() => null);
    // Without an answer, what was known stays.
    if (workState === null || read <= (answeredRead.get(key) ?? 0)) return;
    answeredRead.set(key, read);
    set((s) => ({ workStates: { ...s.workStates, [key]: workState } }));
    const result = get().results[key];
    if (!result?.isUnread) return;
    set((s) => ({ results: { ...s.results, [key]: { ...result, isUnread: undefined } } }));
    persist();
  };

  const settle = (id: string, result?: CheckResult) => {
    settled.get(id)?.resolve(result);
    settled.delete(id);
  };

  const patchRun = (id: string, patch: Partial<CheckRun>) =>
    set((s) => ({ runs: s.runs.map((run) => (run.id === id ? { ...run, ...patch } : run)) }));

  const finish = (id: string, outcome: Omit<CheckOutcome, "message" | "output" | "totalLines"> & Partial<CheckOutcome>) => {
    const run = get().runs.find((r) => r.id === id);
    if (!run) return;
    const { key, command, timeoutMinutes, env, stopReason } = run;
    const runs = get().runs.filter((r) => r.id !== id);
    if (stopReason === "dropped") {
      set({ runs });
      startNext(run.host);
      return settle(id);
    }

    const { message, ...rest } = outcome;
    const result: CheckResult = {
      ...rest,
      message: message ?? undefined,
      command,
      timeoutMinutes,
      env,
      finishedAt: Date.now(),
      stoppedByAgent: outcome.result === "stopped" && stopReason === "agent",
    };
    const isUnconfirmed = result.result === "passed" && result.workState !== null;
    const shown = isUnconfirmed ? { ...result, isUnconfirmed } : result;
    // An earlier read says nothing about the files at the end of the run.
    answeredRead.set(key, reads);
    set((s) => ({ runs, results: { ...s.results, [key]: shown }, workStates: omitKey(s.workStates, key) }));
    persist();
    startNext(run.host);
    // The files may have changed while it ran.
    void readState(run, true).finally(() => {
      const isUnread = isUnconfirmed && get().workStates[key] === undefined;
      const final = isUnread ? { ...result, isUnread } : result;
      if (get().results[key] === shown) {
        set((s) => ({ results: { ...s.results, [key]: final } }));
        persist();
      }
      settle(id, final);
    });
  };

  const start = async ({ id, key, host, folder, command, env, timeoutMinutes }: CheckRun) => {
    patchRun(id, { startedAt: Date.now() });
    // If Atelier closes during the run, the folder counts as not checked.
    set((s) => ({ results: omitKey(s.results, key) }));
    persist();
    try {
      finish(id, await invoke<CheckOutcome>("run_project_check", { id, host, folder, command, env, timeoutSecs: timeoutMinutes * 60 }));
    } catch (e) {
      finish(id, { result: "notStarted", exitCode: null, message: parseError(e), durationMs: 0, workState: null });
    }
  };

  const startNext = (host: string | undefined) => {
    const next = get().runs.find((run) => run.host === host);
    if (next && next.startedAt === undefined) void start(next);
  };

  // Asked again until the run is over: the first one can reach the backend before the run does.
  const sendStop = (id: string) => {
    if (!get().runs.some((run) => run.id === id)) return;
    void invoke("stop_project_check", { id }).catch((e) => console.error("Couldn't stop the check", e));
    setTimeout(() => sendStop(id), STOP_RETRY_MS);
  };

  const stopRun = (run: CheckRun, stopReason: NonNullable<CheckRun["stopReason"]>) => {
    if (run.startedAt === undefined) {
      if (stopReason === "agent") {
        patchRun(run.id, { stopReason });
        return finish(run.id, { result: "stopped", exitCode: null, durationMs: 0, workState: null });
      }
      set((s) => ({ runs: s.runs.filter((r) => r.id !== run.id) }));
      return settle(run.id);
    }
    if (run.stopReason) {
      if (stopReason === "dropped") patchRun(run.id, { stopReason });
      return;
    }
    patchRun(run.id, { stopReason });
    sendStop(run.id);
  };

  return {
    runs: [],
    results: {},
    workStates: {},
    loaded: false,

    load: async () => {
      const saved = parseCheckResults(await getPersisted<unknown>(store, KEY, {}));
      if (get().loaded) return;
      const early = get().results;
      set({ results: { ...saved, ...early }, loaded: true });
      if (Object.keys(early).length > 0) persist();
    },

    request: (request, automatic) => {
      const key = checkKey(request);
      const current = findCheckRun(get().runs, key);
      const joined = current && !current.stopReason && settled.get(current.id);
      if (joined) return joined.promise;

      const id = crypto.randomUUID();
      let resolve!: (result?: CheckResult) => void;
      const promise = new Promise<CheckResult | undefined>((done) => { resolve = done; });
      settled.set(id, { promise, resolve });
      set((s) => ({ runs: [...s.runs, { ...request, id, key, automatic }] }));
      startNext(request.host);
      return promise;
    },

    stop: (key) => {
      const run = findCheckRun(get().runs, key);
      if (run) stopRun(run, "user");
    },

    stopAutomatic: (matches, reason) => {
      // The waiting ones first, or stopping one could start the next.
      const runs = get().runs.filter((run) => run.automatic && matches(run)).reverse();
      for (const run of runs) stopRun(run, reason);
    },

    refreshWorkState: (folder) => readState(folder, false),

    forget: (isGone) => {
      for (const run of get().runs.filter(({ key }) => isGone(key)).reverse()) stopRun(run, "dropped");
      const results = Object.fromEntries(Object.entries(get().results).filter(([key]) => !isGone(key)));
      if (Object.keys(results).length === Object.keys(get().results).length) return;
      set({ results });
      persist();
    },
  };
});
