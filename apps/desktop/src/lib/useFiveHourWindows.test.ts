import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useFiveHourWindows, WINDOW_POLL_MS } from "./useFiveHourWindows";
import type { AccountTarget } from "./liveSessions";

const LOCAL: AccountTarget = { key: "local|", host: undefined, configDir: undefined };
const FORGE_WORK: AccountTarget = { key: "forge|/cfg/work", host: "forge", configDir: "/cfg/work" };

beforeEach(() => {
  invoke.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useFiveHourWindows", () => {
  it("reads each login's 5-hour window on the right machine", async () => {
    invoke.mockImplementation((cmd: string) =>
      Promise.resolve(
        cmd === "read_local_rate_limits"
          ? { status: "available", fiveHour: { percent: 41, resetsAt: null }, sevenDay: null }
          : { status: "available", fiveHour: null, sevenDay: { percent: 10, resetsAt: null } },
      ),
    );

    const { result } = renderHook(() => useFiveHourWindows([LOCAL, FORGE_WORK]));

    await waitFor(() => expect(result.current).toEqual({ "local|": 41, "forge|/cfg/work": null }));
    expect(invoke).toHaveBeenCalledWith("read_local_rate_limits", { configDir: null });
    expect(invoke).toHaveBeenCalledWith("read_remote_rate_limits", { host: "forge", configDir: "/cfg/work" });
  });

  it("maps an unavailable or failed read to null", async () => {
    invoke.mockResolvedValueOnce({ status: "unavailable", reason: "api key" }).mockRejectedValueOnce(new Error("ssh"));

    const { result } = renderHook(() => useFiveHourWindows([LOCAL, FORGE_WORK]));

    await waitFor(() => expect(result.current).toEqual({ "local|": null, "forge|/cfg/work": null }));
  });

  it("reads nothing without accounts", () => {
    const { result } = renderHook(() => useFiveHourWindows([]));
    expect(result.current).toEqual({});
    expect(invoke).not.toHaveBeenCalled();
  });

  it("polls again, and does not re-read when only the array identity changes", async () => {
    vi.useFakeTimers();
    invoke.mockResolvedValue({ status: "available", fiveHour: { percent: 5, resetsAt: null }, sevenDay: null });

    const { rerender } = renderHook(({ accounts }) => useFiveHourWindows(accounts), { initialProps: { accounts: [LOCAL] } });
    expect(invoke).toHaveBeenCalledTimes(1);

    rerender({ accounts: [{ ...LOCAL }] });
    expect(invoke).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(WINDOW_POLL_MS);
    });
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
