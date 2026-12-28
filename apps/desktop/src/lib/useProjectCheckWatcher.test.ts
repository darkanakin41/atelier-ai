import { act, renderHook } from "@testing-library/react";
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

import { runCheckByHand } from "@/lib/checkRuns";
import { makeLeaf } from "@/lib/paneTree";
import { checkKey } from "@/lib/projectCheck";
import { useProjectCheckWatcher } from "@/lib/useProjectCheckWatcher";
import type { Session } from "@/lib/workspaceTypes";
import { useAnnouncer } from "@/store/announcer";
import { useProjectChecks } from "@/store/projectChecks";
import { useProjects, type Project } from "@/store/projects";
import { useWorkspaces, type Workspace } from "@/store/workspaces";

const workspace = (id: string, folder: string, extra: Partial<Workspace> = {}): Workspace =>
  ({ id, name: id, folder, projectId: "p1", type: "workbench", agentId: "claude", createdAt: 0, sessionCount: 1, ...extra });
const agent = (id: string, extra: Partial<Session> = {}) => ({
  root: makeLeaf({ sessionId: id, kind: "agent", status: "idle", ...extra }),
  activeSessionId: id,
});
const project = (automatic: boolean, command = "pnpm check"): Project =>
  ({ id: "p1", name: "p", folders: [], defaultAgentId: "claude", createdAt: 0, check: { command, automatic, timeoutMinutes: 10 } });

let status: Record<string, string>;
let running: { id: string; folder: string; end: (o?: Parameters<typeof makeCheckOutcome>[0]) => Promise<void> }[];
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const send = (ws: string, event: "submitted" | "done") =>
  act(() => useWorkspaces.getState().applySessionEvent(ws, `s-${ws}`, event));
const takeTurn = async (ws: string) => {
  send(ws, "submitted");
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  send(ws, "done");
  await flush();
};
const stopped = () => mocks.invoke.mock.calls.some(([cmd]) => cmd === "stop_project_check");

beforeEach(async () => {
  vi.useFakeTimers();
  status = { "x.ts": "M" };
  running = [];
  mocks.invoke.mockReset().mockImplementation((cmd: string, args: { id: string; folder: string }) => {
    if (cmd === "read_work_state") return Promise.resolve("s1");
    if (cmd === "read_git_status") return Promise.resolve(status);
    if (cmd !== "run_project_check") return Promise.resolve();
    return new Promise((resolve) => running.push({ ...args, end: async (o) => { resolve(makeCheckOutcome(o)); await flush(); } }));
  });
  useProjectChecks.setState({ runs: [], results: {}, workStates: {}, loaded: true });
  useProjects.setState({ projects: [project(true)] });
  useWorkspaces.setState({
    loaded: true,
    workspaces: [workspace("a", "/a"), workspace("b", "/a"), workspace("c", "/c")],
    layouts: { a: agent("s-a"), b: agent("s-b"), c: agent("s-c") },
    restorable: {},
  });
});
afterEach(() => vi.useRealTimers());

describe("useProjectCheckWatcher", () => {
  it("checks the folder when a turn ends", async () => {
    renderHook(() => useProjectCheckWatcher());
    await takeTurn("a");
    expect(running.map((r) => r.folder)).toEqual(["/a"]);
  });

  it("does nothing without automatic, or when the same files were already checked", async () => {
    renderHook(() => useProjectCheckWatcher());
    useProjects.setState({ projects: [project(false)] });
    await takeTurn("a");
    useProjects.setState({ projects: [project(true)] });
    useProjectChecks.setState({ results: { [checkKey({ folder: "/a" })]: makeCheckResult() } });
    await takeTurn("a");
    expect(running).toEqual([]);
  });

  it("checks again when the last result is of another command", async () => {
    renderHook(() => useProjectCheckWatcher());
    useProjectChecks.setState({ results: { [checkKey({ folder: "/a" })]: makeCheckResult({ command: "pnpm test" }) } });
    await takeTurn("a");
    expect(running).toHaveLength(1);
  });

  it("checks a clean folder that was never checked, as the agent may have committed", async () => {
    renderHook(() => useProjectCheckWatcher());
    status = {};
    await takeTurn("a");
    expect(running.map((r) => r.folder)).toEqual(["/a"]);
  });

  it("does not check a turn that ended before a restart", async () => {
    renderHook(() => useProjectCheckWatcher());
    act(() => useWorkspaces.setState((s) => ({ layouts: { ...s.layouts, a: { root: null, activeSessionId: "" } } })));
    act(() => useWorkspaces.setState((s) => ({ layouts: { ...s.layouts, a: agent("s-a", { finishedAt: 5 }) } })));
    await flush();
    expect(running).toEqual([]);
  });

  it("stops an automatic check when another agent of the folder starts, and only then", async () => {
    renderHook(() => useProjectCheckWatcher());
    await takeTurn("a");
    send("c", "submitted");
    expect(stopped()).toBe(false);
    send("b", "submitted");
    expect(stopped()).toBe(true);
    await running[0].end({ result: "stopped", exitCode: null });
    expect(useProjectChecks.getState().results[checkKey({ folder: "/a" })].stoppedByAgent).toBe(true);
  });

  it("does not start a check when an agent starts again while the folder is read", async () => {
    renderHook(() => useProjectCheckWatcher());
    send("a", "submitted");
    send("a", "done");
    send("b", "submitted");
    await flush();
    expect(running).toEqual([]);
  });

  it("lets a check that the user started run on, and announces its end", async () => {
    renderHook(() => useProjectCheckWatcher());
    void runCheckByHand(makeCheckRequest());
    send("a", "submitted");
    expect(stopped()).toBe(false);
    await running[0].end();
    expect(useAnnouncer.getState().message).toContain("Check passed: pnpm check");
  });

  it("ends the automatic checks of a project that turns them off", async () => {
    renderHook(() => useProjectCheckWatcher());
    await takeTurn("a");
    await takeTurn("c");
    act(() => useProjects.setState({ projects: [project(false)] }));
    expect(stopped()).toBe(true);
    await running[0].end({ result: "stopped", exitCode: null });
    expect(running).toHaveLength(1);
    expect(useProjectChecks.getState()).toMatchObject({ runs: [], results: {} });
  });

  it("ends the check of a command that changed, and checks the next turn with the new one", async () => {
    renderHook(() => useProjectCheckWatcher());
    await takeTurn("a");
    act(() => useProjects.setState({ projects: [project(true, "make")] }));
    expect(stopped()).toBe(true);
    await running[0].end({ result: "stopped", exitCode: null });
    expect(useProjectChecks.getState().results).toEqual({});
    await takeTurn("a");
    expect(running[1]).toMatchObject({ command: "make" });
  });

  it("forgets the folders that no workspace has, at start and when one is removed", async () => {
    const keys = ["/a", "/c", "/old"].map((folder) => checkKey({ folder }));
    useProjectChecks.setState({ results: Object.fromEntries(keys.map((key) => [key, makeCheckResult()])) });
    renderHook(() => useProjectCheckWatcher());
    expect(Object.keys(useProjectChecks.getState().results)).toEqual([keys[0], keys[1]]);
    act(() => useWorkspaces.setState((s) => ({ workspaces: s.workspaces.filter((w) => w.id !== "a") })));
    expect(Object.keys(useProjectChecks.getState().results)).toEqual([keys[0], keys[1]]);
    act(() => useWorkspaces.setState((s) => ({ workspaces: s.workspaces.filter((w) => w.id !== "b") })));
    expect(Object.keys(useProjectChecks.getState().results)).toEqual([keys[1]]);
  });
});
