import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";

const mockStore = vi.hoisted(() => ({
  load: vi.fn(),
  probe: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: typeof mockStore) => unknown) => sel(mockStore),
}));

const mockSettings = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: typeof mockSettings) => unknown) => sel(mockSettings),
}));

const mockClaudeAccounts = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/claudeAccounts", () => ({
  useClaudeAccounts: (sel: (s: typeof mockClaudeAccounts) => unknown) => sel(mockClaudeAccounts),
}));

const mockBackend = vi.hoisted(() => ({
  load: vi.fn(() => Promise.resolve()),
  url: "http://localhost:3000",
}));
vi.mock("@/store/backend", () => ({
  DEFAULT_URL: "http://localhost:3000",
  useBackend: (sel: (s: typeof mockBackend) => unknown) => sel(mockBackend),
}));

const mockMachine = vi.hoisted(() => ({
  machineId: null as string | null,
  load: vi.fn(),
  clearPairing: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/store/machine", () => ({
  useMachine: Object.assign(
    (sel: (s: typeof mockMachine) => unknown) => sel(mockMachine),
    { getState: () => mockMachine },
  ),
}));

const mockMachines = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/machines", () => ({
  useMachines: (sel: (s: typeof mockMachines) => unknown) => sel(mockMachines),
}));

const mockAgentAvailability = vi.hoisted(() => ({ checkAvailability: vi.fn() }));
vi.mock("@/store/agentAvailability", () => ({
  useAgentAvailability: (sel: (s: typeof mockAgentAvailability) => unknown) => sel(mockAgentAvailability),
}));

const mockRecentFiles = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/recentFiles", () => ({
  useRecentFiles: (sel: (s: typeof mockRecentFiles) => unknown) => sel(mockRecentFiles),
}));

const mockSessionMru = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/sessionMru", () => ({
  useSessionMru: (sel: (s: typeof mockSessionMru) => unknown) => sel(mockSessionMru),
}));

const mockSshHosts = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: typeof mockSshHosts) => unknown) => sel(mockSshHosts),
}));

vi.mock("@/lib/MachineControlClient", () => ({
  machineControlClient: {
    connect: vi.fn(),
    close: vi.fn(),
    onLaunch: undefined,
    onNotFound: undefined,
  },
}));

const mockHighlight = vi.hoisted(() => ({ getHljs: vi.fn(() => Promise.resolve()) }));
vi.mock("@/lib/highlight", () => ({ getHljs: mockHighlight.getHljs }));

vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }));

import { useAppBootstrap } from "@/lib/useAppBootstrap";

describe("useAppBootstrap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("loads backend, then workspaces, on mount", async () => {
    renderHook(() => useAppBootstrap());
    expect(mockBackend.load).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(mockStore.load).toHaveBeenCalledOnce());
  });

  it("loads settings, machine, machines, recent files, and checks agent availability on mount", () => {
    renderHook(() => useAppBootstrap());
    expect(mockSettings.load).toHaveBeenCalledOnce();
    expect(mockClaudeAccounts.load).toHaveBeenCalledOnce();
    expect(mockMachine.load).toHaveBeenCalledOnce();
    expect(mockMachines.load).toHaveBeenCalledOnce();
    expect(mockRecentFiles.load).toHaveBeenCalledOnce();
    expect(mockSessionMru.load).toHaveBeenCalledOnce();
    expect(mockSshHosts.load).toHaveBeenCalledOnce();
    expect(mockAgentAvailability.checkAvailability).toHaveBeenCalledOnce();
  });

  it("warms up highlight.js after the 1.5s timeout", () => {
    renderHook(() => useAppBootstrap());
    expect(mockHighlight.getHljs).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1500);
    expect(mockHighlight.getHljs).toHaveBeenCalledOnce();
  });

  it("probes every 30s via interval", () => {
    renderHook(() => useAppBootstrap());
    expect(mockStore.probe).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    expect(mockStore.probe).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30_000);
    expect(mockStore.probe).toHaveBeenCalledTimes(2);
  });

  it("clears the highlight.js timeout and probe interval on unmount", () => {
    const { unmount } = renderHook(() => useAppBootstrap());
    unmount();
    vi.advanceTimersByTime(60_000);
    expect(mockHighlight.getHljs).not.toHaveBeenCalled();
    expect(mockStore.probe).not.toHaveBeenCalled();
  });
});
