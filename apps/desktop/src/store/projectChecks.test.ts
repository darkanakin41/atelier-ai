import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeCheckOutcome, makeCheckRequest, makeCheckResult } from "@/test/checkFixtures";
import type { CheckOutcome } from "@/lib/projectCheck";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), get: vi.fn(), set: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = mocks.get;
    set = mocks.set;
    save = mocks.save;
  },
}));

let useProjectChecks: typeof import("./projectChecks").useProjectChecks;
let checkKey: typeof import("@/lib/projectCheck").checkKey;
let checkView: typeof import("@/lib/projectCheck").checkView;
let describeCheckResult: typeof import("@/lib/projectCheck").describeCheckResult;
let checkVerdictText: typeof import("@/lib/projectCheck").checkVerdictText;
let savedCheckResults: typeof import("@/lib/projectCheck").savedCheckResults;
type Running = { id: string; folder: string; timeoutSecs: number; end: (outcome?: Partial<CheckOutcome>) => Promise<void>; fail: (e: unknown) => Promise<void> };
let running: Running[];
let workState: string | null;
const flush = () => vi.advanceTimersByTimeAsync(0);
const state = () => useProjectChecks.getState();
const keyOf = (folder: string, host?: string) => checkKey({ folder, host });
const stops = () => mocks.invoke.mock.calls.filter(([cmd]) => cmd === "stop_project_check");

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.resetAllMocks();
  running = [];
  workState = "s1";
  mocks.invoke.mockImplementation((cmd: string, args: { id: string; folder: string; timeoutSecs: number }) => {
    if (cmd === "read_work_state") return Promise.resolve(workState);
    if (cmd !== "run_project_check") return Promise.resolve();
    return new Promise((resolve, reject) => {
      running.push({
        ...args,
        end: async (outcome) => { resolve(makeCheckOutcome(outcome)); await flush(); },
        fail: async (e) => { reject(e); await flush(); },
      });
    });
  });
  ({ useProjectChecks } = await import("./projectChecks"));
  ({ checkKey, checkVerdictText, checkView, describeCheckResult, savedCheckResults } = await import("@/lib/projectCheck"));
  await state().load();
});
afterEach(() => vi.useRealTimers());

describe("the queue", () => {
  it("runs one check at a time on each machine, in order", async () => {
    for (const folder of ["/a", "/b", "/c"]) void state().request(makeCheckRequest({ folder }), false);
    void state().request(makeCheckRequest({ folder: "/a", host: "box" }), false);
    expect(running.map((r) => r.folder)).toEqual(["/a", "/a"]);
    expect(running[0].timeoutSecs).toBe(600);
    await running[0].end();
    expect(running.map((r) => r.folder)).toEqual(["/a", "/a", "/b"]);
    await running[2].end();
    expect(running[3].folder).toBe("/c");
  });

  it("joins the check that the folder already has", async () => {
    const first = state().request(makeCheckRequest(), false);
    const second = state().request(makeCheckRequest(), true);
    expect(running).toHaveLength(1);
    await running[0].end();
    expect((await first)?.result).toBe("passed");
    expect(await second).toBe(await first);
    expect(state().runs).toEqual([]);
  });

  it("goes on after a call that fails", async () => {
    const first = state().request(makeCheckRequest(), false);
    void state().request(makeCheckRequest({ folder: "/b" }), false);
    await running[0].fail("unknown host");
    expect(await first).toMatchObject({ result: "notStarted", message: "unknown host" });
    expect(running[1].folder).toBe("/b");
  });
});

describe("stopping", () => {
  it("keeps the place of a run until it is really over, asking again meanwhile", async () => {
    void state().request(makeCheckRequest(), false);
    void state().request(makeCheckRequest({ folder: "/b" }), false);
    state().stop(keyOf("/a"));
    state().stop(keyOf("/a"));
    expect(stops()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(stops()).toHaveLength(2);
    expect(running).toHaveLength(1);
    await running[0].end({ result: "stopped", exitCode: null });
    expect(state().results[keyOf("/a")]).toMatchObject({ result: "stopped", stoppedByAgent: false });
    expect(running[1].folder).toBe("/b");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(stops()).toHaveLength(2);
  });

  it("queues a new check behind one that stops", async () => {
    void state().request(makeCheckRequest(), true);
    state().stopAutomatic(() => true, "agent");
    const again = state().request(makeCheckRequest(), true);
    await running[0].end({ result: "stopped" });
    expect(running).toHaveLength(2);
    await running[1].end();
    expect((await again)?.result).toBe("passed");
  });

  it("removes a waiting check at once, and leaves the earlier result", async () => {
    useProjectChecks.setState({ results: { [keyOf("/b")]: makeCheckResult() } });
    void state().request(makeCheckRequest(), false);
    const waiting = state().request(makeCheckRequest({ folder: "/b" }), false);
    state().stop(keyOf("/b"));
    expect(await waiting).toBeUndefined();
    expect(state().results[keyOf("/b")].result).toBe("passed");
    expect(stops()).toHaveLength(0);
  });

  it("stops automatic checks only, waiting ones without starting them", async () => {
    void state().request(makeCheckRequest(), true);
    void state().request(makeCheckRequest({ folder: "/b" }), true);
    void state().request(makeCheckRequest({ folder: "/c" }), false);
    state().stopAutomatic(() => true, "agent");
    expect(state().results[keyOf("/b")]).toMatchObject({ result: "stopped", stoppedByAgent: true });
    await running[0].end({ result: "stopped" });
    expect(running.map((r) => r.folder)).toEqual(["/a", "/c"]);
    expect(state().results[keyOf("/a")].stoppedByAgent).toBe(true);
  });

  it("leaves no result of a check that nobody wants any more", async () => {
    const dropped = state().request(makeCheckRequest(), true);
    state().stopAutomatic(() => true, "dropped");
    await running[0].end({ result: "stopped" });
    expect(await dropped).toBeUndefined();
    expect(state().results).toEqual({});
  });
});

describe("the work state", () => {
  it("is read again when the check ends, since files can change meanwhile", async () => {
    void state().request(makeCheckRequest(), false);
    workState = "s2";
    await running[0].end();
    expect(state().workStates[keyOf("/a")]).toBe("s2");
  });

  it("is not read for a folder without a result, and unknown when the read fails", async () => {
    await state().refreshWorkState({ folder: "/a" });
    expect(mocks.invoke).not.toHaveBeenCalled();
    useProjectChecks.setState({ results: { [keyOf("/a")]: makeCheckResult() } });
    mocks.invoke.mockRejectedValue(new Error("no"));
    await state().refreshWorkState({ folder: "/a" });
    expect(state().workStates[keyOf("/a")]).toBeUndefined();
  });

  it.each([["null", () => Promise.resolve(null)], ["failed", () => Promise.reject(new Error("no"))]])("is still the known one after a %s read", async (_name, read) => {
    useProjectChecks.setState({ results: { [keyOf("/a")]: makeCheckResult() }, workStates: { [keyOf("/a")]: "s2" } });
    mocks.invoke.mockImplementation(read);
    await state().refreshWorkState({ folder: "/a" });
    expect(state().workStates[keyOf("/a")]).toBe("s2");
  });

  it("does not take a read from before the end of the check for the files at its end", async () => {
    let endEarly!: (s: string) => void;
    useProjectChecks.setState({ results: { [keyOf("/a")]: makeCheckResult() } });
    mocks.invoke.mockReturnValueOnce(new Promise((resolve) => { endEarly = resolve; }));
    const early = state().refreshWorkState({ folder: "/a" });
    void state().request(makeCheckRequest(), false);
    const run = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation((cmd: string, args: never) => (cmd === "read_work_state" ? new Promise(() => {}) : run(cmd, args)));
    await running[0].end();
    endEarly("s1");
    await early;
    expect(state().workStates).toEqual({});
  });

  it.each([["the same files", "s1", "Check passed"], ["changed files", "s2", "Passed, but files changed since"], ["no answer", null, "Passed, files not compared"]])(
    "holds back a pass until the files are read: %s",
    async (_name, read, label) => {
      const shown = () => {
        const { runs, results, workStates } = state();
        const view = checkView({ folder: "/a" }, "pnpm check", { runs, result: results[keyOf("/a")], workState: workStates[keyOf("/a")] });
        return view.kind === "result" ? describeCheckResult(view.result, view.outOfDate) : view;
      };
      let endRead!: (s: string | null) => void;
      void state().request(makeCheckRequest(), false);
      const run = mocks.invoke.getMockImplementation()!;
      mocks.invoke.mockImplementation((cmd: string, args: never) =>
        cmd === "read_work_state" ? new Promise((resolve) => { endRead = resolve; }) : run(cmd, args));
      await running[0].end();
      expect(shown()).toMatchObject({ label: "Passed, looking for changed files", tone: "neutral" });
      expect(savedCheckResults(state().results)[keyOf("/a")].isUnread).toBe(true);
      endRead(read);
      await flush();
      expect(shown()).toMatchObject({ label });
    },
  );

  it("shows a pass again once files that could not be read are read, and saves that they were not", async () => {
    const run = mocks.invoke.getMockImplementation()!;
    useProjectChecks.setState({ loaded: true });
    mocks.invoke.mockImplementation((cmd: string, args: never) => (cmd === "read_work_state" ? Promise.reject(new Error("gone")) : run(cmd, args)));
    const asked = state().request(makeCheckRequest(), false);
    await running[0].end();
    expect(checkVerdictText((await asked)!, false)).toBe("Check passed, files not compared: pnpm check");
    expect(savedCheckResults(state().results)[keyOf("/a")].isUnread).toBe(true);
    mocks.invoke.mockResolvedValue("s1");
    await state().refreshWorkState({ folder: "/a" });
    expect(describeCheckResult(state().results[keyOf("/a")], false).label).toBe("Check passed");
  });

  it("reads a remote folder at the end of a check without waiting for the other reads of its host", async () => {
    const { queueHostRead } = await import("@/lib/hostReads");
    void queueHostRead("box", () => new Promise(() => {})).catch(() => {});
    void state().request(makeCheckRequest({ host: "box" }), false);
    workState = "s2";
    await running[0].end();
    expect(state().workStates[keyOf("/a", "box")]).toBe("s2");
  });

  it("keeps the latest of two reads", async () => {
    useProjectChecks.setState({ results: { [keyOf("/a")]: makeCheckResult() } });
    let endFirst!: (s: string) => void;
    mocks.invoke.mockReturnValueOnce(new Promise((resolve) => { endFirst = resolve; })).mockResolvedValueOnce("new");
    const first = state().refreshWorkState({ folder: "/a" });
    await state().refreshWorkState({ folder: "/a" });
    endFirst("old");
    await first;
    expect(state().workStates[keyOf("/a")]).toBe("new");
  });
});

describe("saving", () => {
  const lastSaved = () => mocks.set.mock.lastCall?.[1];

  it("never saves the output, and counts a check that Atelier's end cut short as not done", async () => {
    void state().request(makeCheckRequest({ env: { KEY: "SECRET" } }), false);
    await running[0].end({ output: "SECRET" });
    expect(lastSaved()[keyOf("/a")]).toMatchObject({ result: "passed", command: "pnpm check", workState: "s1" });
    expect(JSON.stringify(mocks.set.mock.calls)).not.toContain("SECRET");
    void state().request(makeCheckRequest(), false);
    expect(lastSaved()).toEqual({});
  });

  it("loads under the results that came first", async () => {
    vi.resetModules();
    const saved = { [keyOf("/a")]: makeCheckResult({ result: "failed" }), [keyOf("/b")]: makeCheckResult({ result: "failed" }) };
    mocks.get.mockResolvedValue(saved);
    ({ useProjectChecks } = await import("./projectChecks"));
    void state().request(makeCheckRequest(), false);
    await running[0].end();
    expect(mocks.set).not.toHaveBeenCalled();
    await state().load();
    expect(state().results[keyOf("/a")].result).toBe("passed");
    expect(state().results[keyOf("/b")].result).toBe("failed");
    expect(Object.keys(lastSaved())).toHaveLength(2);
  });

  it("forgets the folders that are gone, with their runs", async () => {
    useProjectChecks.setState({ results: { [keyOf("/b")]: makeCheckResult(), [keyOf("/c")]: makeCheckResult() } });
    void state().request(makeCheckRequest(), false);
    state().forget((key) => key !== keyOf("/c"));
    expect(Object.keys(state().results)).toEqual([keyOf("/c")]);
    expect(Object.keys(lastSaved())).toEqual([keyOf("/c")]);
    await running[0].end({ result: "stopped" });
    expect(Object.keys(state().results)).toEqual([keyOf("/c")]);
  });
});
