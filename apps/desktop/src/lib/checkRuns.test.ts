import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeCheckOutcome, makeCheckRequest, makeCheckResult } from "@/test/checkFixtures";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn(async () => undefined);
    set = vi.fn(async () => {});
    save = vi.fn(async () => {});
  },
}));

import { cancelAutomaticChecks, checkAfterTurn, runCheckByHand } from "@/lib/checkRuns";
import { checkKey } from "@/lib/projectCheck";
import { useAnnouncer } from "@/store/announcer";
import { useProjectChecks } from "@/store/projectChecks";
import { useProjects } from "@/store/projects";
import type { Workspace } from "@/store/workspaces";

const workspace = (id: string): Workspace =>
  ({ id, name: id, folder: "/a", projectId: "p1", type: "workbench", agentId: "claude", createdAt: 0, sessionCount: 1 });
const key = checkKey({ folder: "/a" });

let files: string | null | Error;
let running: { end: (outcome?: Parameters<typeof makeCheckOutcome>[0]) => Promise<void> }[];
const flush = () => vi.advanceTimersByTimeAsync(0);
/** Ends a turn and collects the text that its notification gets. */
const endTurn = async (id = "a") => {
  const held = { settled: false, text: undefined as string | undefined };
  void checkAfterTurn(workspace(id))!.then((text) => Object.assign(held, { settled: true, text }));
  await flush();
  return held;
};

beforeEach(() => {
  vi.useFakeTimers();
  files = "s1";
  running = [];
  mocks.invoke.mockReset().mockImplementation((cmd: string) => {
    if (cmd === "read_work_state") return files instanceof Error ? Promise.reject(files) : Promise.resolve(files);
    if (cmd === "read_git_status") return Promise.resolve({});
    if (cmd !== "run_project_check") return Promise.resolve();
    const workState = typeof files === "string" ? files : null;
    return new Promise((resolve) => running.push({ end: async (outcome) => { resolve(makeCheckOutcome({ workState, ...outcome })); await flush(); } }));
  });
  useProjectChecks.setState({ runs: [], results: {}, workStates: {}, loaded: true });
  useProjects.setState({
    projects: [{ id: "p1", name: "p", folders: [], defaultAgentId: "claude", createdAt: 0, check: { command: "pnpm check", automatic: true, timeoutMinutes: 10 } }],
  });
});
afterEach(() => {
  cancelAutomaticChecks(() => true, "dropped");
  vi.useRealTimers();
});

describe("checkAfterTurn", () => {
  it("tells a fresh failure", async () => {
    const held = await endTurn();
    expect(held.settled).toBe(false);
    await running[0].end({ result: "failed", exitCode: 1 });
    expect(held.text).toBe("Check failed: pnpm check");
  });

  it("repeats the last verdict for the same files, without another run", async () => {
    useProjectChecks.setState({ results: { [key]: makeCheckResult() } });
    expect(await endTurn()).toEqual({ settled: true, text: "Check passed: pnpm check" });
    expect(running).toHaveLength(0);
  });

  it.each([["null", null], ["rejected", new Error("host is down")]])("never repeats a verdict after a %s read", async (_name, read) => {
    files = read;
    useProjectChecks.setState({ results: { [key]: makeCheckResult() } });
    expect(await endTurn()).toEqual({ settled: true, text: undefined });
  });

  it("tells when the files changed during the run", async () => {
    const held = await endTurn();
    files = "s2";
    await running[0].end({ workState: "s1" });
    expect(held.text).toBe("Check passed, but files changed since: pnpm check");
    expect(running).toHaveLength(1);
  });

  it("has no text for a run that was cancelled", async () => {
    const held = await endTurn();
    cancelAutomaticChecks(() => true, "agent");
    await running[0].end({ result: "stopped", exitCode: null });
    expect(held).toEqual({ settled: true, text: undefined });
  });

  it("gives two agents that end together one check", async () => {
    const ended = [endTurn("a"), endTurn("b")];
    const [a, b] = await Promise.all(ended);
    expect(running).toHaveLength(1);
    expect(mocks.invoke.mock.calls.filter(([cmd]) => cmd === "read_work_state")).toHaveLength(1);
    await running[0].end();
    expect([a.text, b.text]).toEqual(["Check passed: pnpm check", "Check passed: pnpm check"]);
  });

  describe("for an agent that ends during a run", () => {
    it.each(["automatic", "by hand"])("checks once more when the files changed since a run %s", async (kind) => {
      if (kind === "automatic") await endTurn("a");
      else void runCheckByHand(makeCheckRequest());
      await flush();
      files = "s2";
      const held = await endTurn("b");
      await running[0].end({ workState: "s1" });
      expect(held.settled).toBe(false);
      expect(running).toHaveLength(2);
      files = "s3";
      await running[1].end({ result: "failed", exitCode: 1, workState: "s2" });
      expect(held.text).toBe("Check failed, but files changed since: pnpm check");
      expect(running).toHaveLength(2);
    });

    it("takes the verdict of that run when the files are the same", async () => {
      await endTurn("a");
      const held = await endTurn("b");
      await running[0].end();
      expect(held.text).toBe("Check passed: pnpm check");
      expect(running).toHaveLength(1);
    });

    it("starts none after the user stopped that run", async () => {
      await endTurn("a");
      files = "s2";
      const held = await endTurn("b");
      useProjectChecks.getState().stop(key);
      await running[0].end({ result: "stopped", exitCode: null });
      expect(held).toEqual({ settled: true, text: undefined });
      expect(running).toHaveLength(1);
    });

    it("lets go of the notification when an agent of the folder starts again", async () => {
      void runCheckByHand(makeCheckRequest());
      const held = await endTurn("b");
      cancelAutomaticChecks(() => true, "agent");
      await flush();
      expect(held).toEqual({ settled: true, text: undefined });
      files = "s2";
      await running[0].end({ workState: "s1" });
      expect(running).toHaveLength(1);
    });
  });
});

describe("runCheckByHand", () => {
  it("announces the files that changed during the run", async () => {
    void runCheckByHand(makeCheckRequest());
    files = "s2";
    await running[0].end({ workState: "s1" });
    expect(useAnnouncer.getState().message).toContain("Passed, but files changed since: pnpm check");
  });
});
