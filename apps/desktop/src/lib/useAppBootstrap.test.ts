import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";

const mockStore = vi.hoisted(() => ({
  load: vi.fn(),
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

const mockAgentAvailability = vi.hoisted(() => ({ checkAvailability: vi.fn() }));
vi.mock("@/store/agentAvailability", () => ({
  useAgentAvailability: (sel: (s: typeof mockAgentAvailability) => unknown) => sel(mockAgentAvailability),
}));

const mockRecentFiles = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/recentFiles", () => ({
  useRecentFiles: (sel: (s: typeof mockRecentFiles) => unknown) => sel(mockRecentFiles),
}));

const mockDiffReviews = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/diffReviews", () => ({
  useDiffReviews: (sel: (s: typeof mockDiffReviews) => unknown) => sel(mockDiffReviews),
}));

const mockProjectChecks = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/projectChecks", () => ({
  useProjectChecks: (sel: (s: typeof mockProjectChecks) => unknown) => sel(mockProjectChecks),
}));

const mockSessionMru = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/sessionMru", () => ({
  useSessionMru: (sel: (s: typeof mockSessionMru) => unknown) => sel(mockSessionMru),
}));

const mockSshHosts = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: typeof mockSshHosts) => unknown) => sel(mockSshHosts),
}));

const mockRemoteBrowsePaths = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/remoteBrowsePaths", () => ({
  useRemoteBrowsePaths: (sel: (s: typeof mockRemoteBrowsePaths) => unknown) => sel(mockRemoteBrowsePaths),
}));

const mockSnippets = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/snippets", () => ({
  useSnippets: (sel: (s: typeof mockSnippets) => unknown) => sel(mockSnippets),
}));

const mockMachineProfiles = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/store/machineProfiles", () => ({
  useMachineProfiles: (sel: (s: typeof mockMachineProfiles) => unknown) => sel(mockMachineProfiles),
}));

const mockHighlight = vi.hoisted(() => ({ getHljs: vi.fn(() => Promise.resolve()) }));
vi.mock("@/lib/highlight", () => ({ getHljs: mockHighlight.getHljs }));

import { useAppBootstrap } from "@/lib/useAppBootstrap";

describe("useAppBootstrap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("loads workspaces on mount", () => {
    renderHook(() => useAppBootstrap());
    expect(mockStore.load).toHaveBeenCalledOnce();
  });

  it("loads settings, claude accounts, ssh hosts, machine profiles, recent files, diff reviews, and checks agent availability on mount", () => {
    renderHook(() => useAppBootstrap());
    expect(mockSettings.load).toHaveBeenCalledOnce();
    expect(mockClaudeAccounts.load).toHaveBeenCalledOnce();
    expect(mockRecentFiles.load).toHaveBeenCalledOnce();
    expect(mockDiffReviews.load).toHaveBeenCalledOnce();
    expect(mockProjectChecks.load).toHaveBeenCalledOnce();
    expect(mockSessionMru.load).toHaveBeenCalledOnce();
    expect(mockSshHosts.load).toHaveBeenCalledOnce();
    expect(mockMachineProfiles.load).toHaveBeenCalledOnce();
    expect(mockRemoteBrowsePaths.load).toHaveBeenCalledOnce();
    expect(mockSnippets.load).toHaveBeenCalledOnce();
    expect(mockAgentAvailability.checkAvailability).toHaveBeenCalledOnce();
  });

  it("warms up highlight.js after the 1.5s timeout", () => {
    renderHook(() => useAppBootstrap());
    expect(mockHighlight.getHljs).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1500);
    expect(mockHighlight.getHljs).toHaveBeenCalledOnce();
  });

  it("clears the highlight.js timeout on unmount", () => {
    const { unmount } = renderHook(() => useAppBootstrap());
    unmount();
    vi.advanceTimersByTime(60_000);
    expect(mockHighlight.getHljs).not.toHaveBeenCalled();
  });
});
