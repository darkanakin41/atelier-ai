import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

let focusHandler: ((focused: boolean) => void) | undefined;
vi.mock("@/lib/useWindowFocusChanged", () => ({
  useWindowFocusChanged: vi.fn((handler: (focused: boolean) => void) => {
    focusHandler = handler;
  }),
}));

let exitHandler: (() => void) | undefined;
const mockUnlistenExit = vi.fn();
const mockTransport = vi.hoisted(() => ({ onExit: vi.fn() }));
vi.mock("./SessionManager", () => ({ default: mockTransport }));

const activeWorkspaceMock = vi.hoisted(() => ({ current: undefined as { remoteHost?: string } | undefined }));
const activeAccountMock = vi.hoisted(() => ({ current: undefined as string | undefined }));
vi.mock("@/store/workspaces", () => ({
  useActiveWorkspace: () => activeWorkspaceMock.current,
  useActiveSessionAccountId: () => activeAccountMock.current,
}));
const profilesMock = vi.hoisted(() => ({ current: [] as { id: string; label: string; configDir: string }[] }));
vi.mock("@/store/claudeAccounts", () => ({
  useHostProfiles: () => profilesMock.current,
}));

import { useUsageWarning, quotaIndicator } from "./useUsageWarning";
import type { RateLimitStatus } from "./rateLimits";

const day = (date: string, input: number) => ({
  date,
  model: "claude-sonnet-4-6",
  totals: { inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 },
  sessionIds: ["s"],
});

const UNAVAILABLE: RateLimitStatus = { status: "unavailable", reason: "no token" };

function mockInvoke(overrides: { localUsage?: unknown; rateLimits?: RateLimitStatus } = {}) {
  invoke.mockImplementation((cmd: string) => {
    if (cmd === "read_local_usage" || cmd === "read_remote_usage") return Promise.resolve(overrides.localUsage ?? { days: [], files: [] });
    if (cmd === "read_local_rate_limits" || cmd === "read_remote_rate_limits") return Promise.resolve(overrides.rateLimits ?? UNAVAILABLE);
    return Promise.resolve(null);
  });
}

const TODAY = new Date().toISOString().slice(0, 10);
const RECENTLY = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);

beforeEach(() => {
  invoke.mockReset();
  focusHandler = undefined;
  exitHandler = undefined;
  activeWorkspaceMock.current = undefined;
  activeAccountMock.current = undefined;
  profilesMock.current = [];
  mockUnlistenExit.mockReset();
  mockTransport.onExit.mockReset().mockImplementation((handler: () => void) => {
    exitHandler = handler;
    return mockUnlistenExit;
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useUsageWarning — heuristic fallback (no usable quota data)", () => {
  it("starts ok before the fetch resolves", () => {
    invoke.mockImplementation(() => new Promise(() => {}));
    const { result } = renderHook(() => useUsageWarning());
    expect(result.current.level).toBe("ok");
    expect(result.current.source).toBe("heuristic");
  });

  it("is approaching once local usage crosses the approaching threshold", async () => {
    mockInvoke({ localUsage: { days: [day(RECENTLY, 100), day(TODAY, 75)] } });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.level).toBe("approaching"));
    expect(result.current.source).toBe("heuristic");
  });

  it("is exhausted once local usage crosses the exhausted threshold", async () => {
    mockInvoke({ localUsage: { days: [day(RECENTLY, 100), day(TODAY, 96)] } });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.level).toBe("exhausted"));
    expect(result.current.source).toBe("heuristic");
  });

  it("stays ok when usage is well under the threshold", async () => {
    mockInvoke({ localUsage: { days: [day(RECENTLY, 100), day(TODAY, 10)] } });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(result.current.level).toBe("ok");
  });

  it("does not throw and stays ok when both reads fail", async () => {
    invoke.mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(result.current.level).toBe("ok");
    expect(result.current.source).toBe("heuristic");
  });

  it("falls back to the heuristic when the quota endpoint is unavailable", async () => {
    mockInvoke({
      localUsage: { days: [day(RECENTLY, 100), day(TODAY, 90)] },
      rateLimits: { status: "unavailable", reason: "no OAuth token" },
    });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.level).toBe("approaching"));
    expect(result.current.source).toBe("heuristic");
  });
});

describe("useUsageWarning — real quota data", () => {
  it("prefers real quota over the heuristic once it resolves", async () => {
    mockInvoke({
      localUsage: { days: [day(RECENTLY, 100), day(TODAY, 10)] }, // heuristic alone would say "ok"
      rateLimits: {
        status: "available",
        fiveHour: { percent: 96, resetsAt: null },
        sevenDay: null,
      },
    });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.source).toBe("quota"));
    expect(result.current.level).toBe("exhausted");
    if (result.current.source === "quota") {
      expect(result.current.percent).toBe(96);
      expect(result.current.resetsAt).toBeNull();
    }
  });

  it("reports recovering when quota is exhausted but a reset time is known", async () => {
    const future = new Date(Date.now() + 3_600_000).toISOString();
    mockInvoke({
      rateLimits: {
        status: "available",
        fiveHour: { percent: 96, resetsAt: future },
        sevenDay: null,
      },
    });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.source).toBe("quota"));
    expect(result.current.level).toBe("recovering");
  });

  it("reports approaching between 70 and 95 percent", async () => {
    mockInvoke({
      rateLimits: {
        status: "available",
        fiveHour: { percent: 80, resetsAt: null },
        sevenDay: null,
      },
    });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.source).toBe("quota"));
    expect(result.current.level).toBe("approaching");
  });

  it("reports ok when quota is available but under the approaching threshold", async () => {
    mockInvoke({
      rateLimits: {
        status: "available",
        fiveHour: { percent: 15, resetsAt: null },
        sevenDay: { percent: 5, resetsAt: null },
      },
    });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.source).toBe("quota"));
    expect(result.current.level).toBe("ok");
  });
});

describe("useUsageWarning — remote-host resolution", () => {
  it("resolves the local machine when no workspace is focused", async () => {
    mockInvoke({
      rateLimits: { status: "available", fiveHour: { percent: 10, resetsAt: null }, sevenDay: null },
    });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.source).toBe("quota"));
    expect(result.current.machine).toBe("local");
    expect(invoke).toHaveBeenCalledWith("read_local_rate_limits", { configDir: null });
  });

  it("queries the remote variants for the focused workspace's SSH host", async () => {
    activeWorkspaceMock.current = { remoteHost: "chiliz" };
    mockInvoke({
      rateLimits: { status: "available", fiveHour: { percent: 42, resetsAt: null }, sevenDay: null },
    });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.source).toBe("quota"));
    expect(result.current.machine).toBe("chiliz");
    expect(invoke).toHaveBeenCalledWith("read_remote_rate_limits", { host: "chiliz", configDir: null });
    expect(invoke).toHaveBeenCalledWith("read_remote_usage", { host: "chiliz", configDirs: [] });
    expect(invoke).not.toHaveBeenCalledWith("read_local_rate_limits", expect.anything());
    expect(invoke).not.toHaveBeenCalledWith("read_local_usage", expect.anything());
  });

  it("re-resolves against the new host when the focused workspace changes", async () => {
    mockInvoke({
      rateLimits: { status: "available", fiveHour: { percent: 10, resetsAt: null }, sevenDay: null },
    });
    const { result, rerender } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("read_local_rate_limits", { configDir: null }));
    expect(result.current.machine).toBe("local");
    invoke.mockClear();

    activeWorkspaceMock.current = { remoteHost: "chiliz" };
    rerender();

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("read_remote_rate_limits", { host: "chiliz", configDir: null }));
    await waitFor(() => expect(result.current.machine).toBe("chiliz"));
  });

  it("reads the quota of the focused pane's account, and usage across every account", async () => {
    activeWorkspaceMock.current = { remoteHost: "chiliz" };
    profilesMock.current = [
      { id: "p-1", label: "Socios", configDir: "/home/u/.claude-socios" },
      { id: "p-2", label: "Other", configDir: "/home/u/.claude-other" },
    ];
    activeAccountMock.current = "p-1";
    mockInvoke();
    renderHook(() => useUsageWarning());
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("read_remote_rate_limits", { host: "chiliz", configDir: "/home/u/.claude-socios" }),
    );
    expect(invoke).toHaveBeenCalledWith("read_remote_usage", {
      host: "chiliz",
      configDirs: ["/home/u/.claude-socios", "/home/u/.claude-other"],
    });
  });
});

describe("useUsageWarning — refresh triggers", () => {  it("re-polls rate limits every 60s", async () => {
    vi.useFakeTimers();
    mockInvoke({
      rateLimits: { status: "available", fiveHour: { percent: 10, resetsAt: null }, sevenDay: null },
    });
    renderHook(() => useUsageWarning());
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("read_local_rate_limits", { configDir: null }));
    invoke.mockClear();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(invoke).toHaveBeenCalledWith("read_local_rate_limits", { configDir: null });
    expect(invoke).not.toHaveBeenCalledWith("read_local_usage", expect.anything());
  });

  it("re-polls local usage every 5 minutes", async () => {
    vi.useFakeTimers();
    mockInvoke({ localUsage: { days: [day(RECENTLY, 100), day(TODAY, 10)] } });
    renderHook(() => useUsageWarning());
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("read_local_usage", { configDirs: [] }));
    invoke.mockClear();

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(invoke).toHaveBeenCalledWith("read_local_usage", { configDirs: [] });
  });

  it("re-fetches rate limits when the window regains focus", async () => {
    mockInvoke();
    renderHook(() => useUsageWarning());
    await waitFor(() => expect(focusHandler).toBeDefined());
    invoke.mockClear();

    focusHandler!(true);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("read_local_rate_limits", { configDir: null }));
  });

  it("does not re-fetch when the window loses focus", async () => {
    mockInvoke();
    renderHook(() => useUsageWarning());
    await waitFor(() => expect(focusHandler).toBeDefined());
    invoke.mockClear();

    focusHandler!(false);
    await Promise.resolve();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("re-fetches rate limits after an agent session exits", async () => {
    mockInvoke();
    renderHook(() => useUsageWarning());
    await waitFor(() => expect(exitHandler).toBeDefined());
    invoke.mockClear();

    exitHandler!();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("read_local_rate_limits", { configDir: null }));
  });

  it("unsubscribes the PTY-exit listener on unmount", async () => {
    mockInvoke();
    const { unmount } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(exitHandler).toBeDefined());

    unmount();
    expect(mockUnlistenExit).toHaveBeenCalled();
  });

  it("stops polling once unmounted", async () => {
    vi.useFakeTimers();
    mockInvoke();
    const { unmount } = renderHook(() => useUsageWarning());
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());

    unmount();
    invoke.mockClear();

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("ignores a quota response that resolves after a newer request was already issued", async () => {
    let resolveFirst!: (status: RateLimitStatus) => void;
    let calls = 0;
    invoke.mockImplementation((cmd: string) => {
      if (cmd !== "read_local_rate_limits") return Promise.resolve({ days: [], files: [] });
      calls += 1;
      if (calls === 1) return new Promise((resolve) => { resolveFirst = resolve; });
      return Promise.resolve({
        status: "available",
        fiveHour: { percent: 5, resetsAt: null },
        sevenDay: null,
      });
    });

    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(focusHandler).toBeDefined());

    // A second, faster request (triggered by focus) is issued and resolves
    // before the first (still-pending mount fetch) does.
    focusHandler!(true);
    await waitFor(() => expect(result.current.source).toBe("quota"));
    expect(result.current.source === "quota" && result.current.percent).toBe(5);

    // The first (slower) request finally resolves with stale data — it must
    // not overwrite the newer, already-applied result.
    resolveFirst({ status: "available", fiveHour: { percent: 99, resetsAt: null }, sevenDay: null });
    await Promise.resolve();
    await Promise.resolve();
    expect(result.current.source === "quota" && result.current.percent).toBe(5);
  });

  it("ignores a usage response that resolves after a newer request was already issued", async () => {
    let resolveFirst!: (stats: unknown) => void;
    let calls = 0;
    invoke.mockImplementation((cmd: string) => {
      if (cmd !== "read_local_usage") return Promise.resolve(UNAVAILABLE);
      calls += 1;
      if (calls === 1) return new Promise((resolve) => { resolveFirst = resolve; });
      return Promise.resolve({ days: [day(RECENTLY, 100), day(TODAY, 90)] }); // crosses the approaching threshold
    });

    vi.useFakeTimers();
    const { result } = renderHook(() => useUsageWarning());
    await vi.waitFor(() => expect(resolveFirst).toBeDefined());

    // A second, faster request (the 5-minute poll tick) is issued and
    // resolves before the first (still-pending mount fetch) does.
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await vi.waitFor(() => expect(result.current.level).toBe("approaching"));

    // The first (slower) request finally resolves with stale (non-warning)
    // data — it must not overwrite the newer, already-applied result.
    resolveFirst({ days: [day(RECENTLY, 100), day(TODAY, 10)] });
    await Promise.resolve();
    await Promise.resolve();
    expect(result.current.level).toBe("approaching");
  });
});

describe("quotaIndicator", () => {
  it("returns null when unavailable", () => {
    expect(quotaIndicator(UNAVAILABLE)).toBeNull();
  });

  it("returns null when available but no window has a percent", () => {
    const status: RateLimitStatus = {
      status: "available",
      fiveHour: { percent: null, resetsAt: null },
      sevenDay: null,
    };
    expect(quotaIndicator(status)).toBeNull();
  });

  it("labels which window is tightest", () => {
    const status: RateLimitStatus = {
      status: "available",
      fiveHour: { percent: 30, resetsAt: null },
      sevenDay: { percent: 80, resetsAt: null },
    };
    const indicator = quotaIndicator(status);
    expect(indicator?.source).toBe("quota");
    expect(indicator && indicator.source === "quota" && indicator.window).toBe("7d");
    expect(indicator?.level).toBe("approaching");
  });

  it("reports exhausted at 95+", () => {
    const status: RateLimitStatus = { status: "available", fiveHour: { percent: 96, resetsAt: null }, sevenDay: null };
    expect(quotaIndicator(status)?.level).toBe("exhausted");
  });

  it("reports ok under the approaching threshold", () => {
    const status: RateLimitStatus = { status: "available", fiveHour: { percent: 50, resetsAt: null }, sevenDay: null };
    expect(quotaIndicator(status)?.level).toBe("ok");
  });
});
