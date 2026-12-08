import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

type Module = typeof import("./useMachineReachability");
let useMachineReachability: Module["useMachineReachability"];
let unreachableReason: Module["unreachableReason"];

// A fresh module per test: the probe registry is module state shared by
// every mounted hook, and a probe left pending must not leak into the next test.
beforeEach(async () => {
  invoke.mockReset();
  vi.resetModules();
  ({ useMachineReachability, unreachableReason } = await import("./useMachineReachability"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("unreachableReason", () => {
  it("keeps the first line of an SSH error", () => {
    expect(unreachableReason(new Error("ssh: connect to host nas port 22: Connection refused\nmore"))).toBe(
      "ssh: connect to host nas port 22: Connection refused",
    );
    expect(unreachableReason("plain string")).toBe("plain string");
  });

  it("names a timeout and an empty error", () => {
    expect(unreachableReason(new Error("timeout"))).toBe("SSH timed out");
    expect(unreachableReason("")).toBe("SSH failed");
  });
});

describe("useMachineReachability", () => {
  it("probes each host and reports the ones that fail", async () => {
    invoke.mockImplementation((_cmd: string, args: { host: string }) =>
      args.host === "nas" ? Promise.reject("Connection timed out") : Promise.resolve({ status: "ok" }),
    );

    const { result } = renderHook(() => useMachineReachability(["forge", "nas"]));

    await waitFor(() => expect(result.current.unreachable).toEqual([{ host: "nas", reason: "Connection timed out" }]));
    expect(invoke).toHaveBeenCalledWith("read_remote_claude_account", { host: "forge", configDir: null });
  });

  it("clears a host once a retry succeeds", async () => {
    invoke.mockRejectedValueOnce("down");
    const { result } = renderHook(() => useMachineReachability(["nas"]));
    await waitFor(() => expect(result.current.unreachable).toHaveLength(1));

    invoke.mockResolvedValueOnce({ status: "ok" });
    act(() => result.current.retry("nas"));

    await waitFor(() => expect(result.current.unreachable).toEqual([]));
  });

  it("records when each host last answered", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    invoke.mockImplementation((_cmd: string, args: { host: string }) =>
      args.host === "nas" ? Promise.reject("down") : Promise.resolve({ status: "ok" }),
    );
    const { result } = renderHook(() => useMachineReachability(["forge", "nas"]));
    await waitFor(() => expect(result.current.lastSeenAt).toEqual({ forge: 1_000 }));
  });

  it("lists the hosts whose probe is in flight", async () => {
    let resolve: (value: unknown) => void = () => {};
    invoke.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const { result } = renderHook(() => useMachineReachability(["nas"]));
    await waitFor(() => expect(result.current.probing).toEqual(["nas"]));

    act(() => resolve({ status: "ok" }));
    await waitFor(() => expect(result.current.probing).toEqual([]));
  });

  it("ignores a probe that settles after unmount", async () => {
    let reject: (reason: string) => void = () => {};
    invoke.mockReturnValueOnce(new Promise((_, r) => (reject = r)));
    const { unmount } = renderHook(() => useMachineReachability(["nas"]));
    unmount();
    reject("late");
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("probes only the hosts added to the list", async () => {
    invoke.mockResolvedValue({ status: "ok" });
    const { result, rerender } = renderHook(({ hosts }) => useMachineReachability(hosts), {
      initialProps: { hosts: ["forge"] },
    });
    await waitFor(() => expect(result.current.lastSeenAt).toHaveProperty("forge"));

    rerender({ hosts: ["forge", "nas"] });
    await waitFor(() => expect(result.current.lastSeenAt).toHaveProperty("nas"));

    expect(invoke.mock.calls.map(([, args]) => args.host)).toEqual(["forge", "nas"]);
  });

  it("keeps a host probing past the timeout and accepts its late success", async () => {
    vi.useFakeTimers();
    let resolve: (value: unknown) => void = () => {};
    invoke.mockResolvedValue({ status: "ok" });
    invoke.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const { result, rerender } = renderHook(({ hosts }) => useMachineReachability(hosts), {
      initialProps: { hosts: ["nas"] },
    });

    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(result.current.unreachable).toEqual([{ host: "nas", reason: "SSH timed out" }]);
    expect(result.current.probing).toEqual(["nas"]);

    rerender({ hosts: ["nas", "forge"] });
    act(() => result.current.retry("nas"));
    expect(invoke.mock.calls.filter(([, args]) => args.host === "nas")).toHaveLength(1);

    await act(async () => resolve({ status: "ok" }));
    expect(result.current.unreachable).toEqual([]);
    expect(result.current.probing).toEqual([]);

    await act(async () => result.current.retry("nas"));
    expect(invoke.mock.calls.filter(([, args]) => args.host === "nas")).toHaveLength(2);
  });

  it("accepts a late failure with its own reason", async () => {
    vi.useFakeTimers();
    let reject: (reason: string) => void = () => {};
    invoke.mockReturnValueOnce(new Promise((_, r) => (reject = r)));
    const { result } = renderHook(() => useMachineReachability(["nas"]));

    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(result.current.unreachable).toEqual([{ host: "nas", reason: "SSH timed out" }]);

    await act(async () => reject("Connection refused"));
    expect(result.current.unreachable).toEqual([{ host: "nas", reason: "Connection refused" }]);
    expect(result.current.probing).toEqual([]);
  });

  it("gives up a probe that never answers, so a retry starts a new one", async () => {
    vi.useFakeTimers();
    invoke.mockReturnValueOnce(new Promise(() => {}));
    const { result } = renderHook(() => useMachineReachability(["nas"]));

    await act(() => vi.advanceTimersByTimeAsync(119_000));
    expect(result.current.probing).toEqual(["nas"]);

    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(result.current.unreachable).toEqual([{ host: "nas", reason: "SSH did not answer" }]);
    expect(result.current.probing).toEqual([]);

    invoke.mockResolvedValueOnce({ status: "ok" });
    await act(async () => result.current.retry("nas"));
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(result.current.unreachable).toEqual([]);
  });

  it("drops an SSH result that settles after the ceiling", async () => {
    vi.useFakeTimers();
    let resolve: (value: unknown) => void = () => {};
    invoke.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const { result } = renderHook(() => useMachineReachability(["nas"]));

    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(result.current.unreachable).toEqual([{ host: "nas", reason: "SSH did not answer" }]);

    await act(async () => resolve({ status: "ok" }));
    expect(result.current.unreachable).toEqual([{ host: "nas", reason: "SSH did not answer" }]);
    expect(result.current.lastSeenAt).toEqual({});
    expect(result.current.probing).toEqual([]);

    let retried: (value: unknown) => void = () => {};
    invoke.mockReturnValueOnce(new Promise((r) => (retried = r)));
    await act(async () => result.current.retry("nas"));
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(result.current.probing).toEqual(["nas"]);
    await act(async () => retried({ status: "ok" }));
    expect(result.current.unreachable).toEqual([]);
  });

  it("shares one probe per host across mounted instances and remounts", async () => {
    let resolve: (value: unknown) => void = () => {};
    invoke.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const first = renderHook(() => useMachineReachability(["nas"]));
    const second = renderHook(() => useMachineReachability(["nas"]));
    first.unmount();
    const remounted = renderHook(() => useMachineReachability(["nas"]));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(second.result.current.probing).toEqual(["nas"]);

    act(() => resolve({ status: "ok" }));
    await waitFor(() => expect(remounted.result.current.lastSeenAt).toHaveProperty("nas"));
    expect(second.result.current.lastSeenAt).toHaveProperty("nas");
  });
});
