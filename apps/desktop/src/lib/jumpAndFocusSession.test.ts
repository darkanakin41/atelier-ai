import { describe, it, expect, vi, beforeEach } from "vitest";

const mockJumpToSession = vi.hoisted(() => vi.fn());
const mockLayouts = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: { getState: () => ({ layouts: mockLayouts.current, jumpToSession: mockJumpToSession }) },
}));

const mockFocusPane = vi.hoisted(() => vi.fn());
vi.mock("@/lib/paneFocusRegistry", () => ({ focusPaneOnceUncovered: mockFocusPane }));

const { jumpAndFocusSession } = await import("./jumpAndFocusSession");

const leaf = (sessionId: string) => ({ type: "leaf", session: { sessionId } });

describe("jumpAndFocusSession", () => {
  beforeEach(() => {
    mockJumpToSession.mockReset();
    mockFocusPane.mockReset();
    mockLayouts.current = { ws1: { root: leaf("s1") } };
  });

  it("jumps to the session and focuses its pane", () => {
    expect(jumpAndFocusSession("ws1", "s1")).toBe(true);
    expect(mockJumpToSession).toHaveBeenCalledWith("ws1", "s1");
    expect(mockFocusPane).toHaveBeenCalledWith("s1");
  });

  it("is a no-op when the session no longer exists", () => {
    expect(jumpAndFocusSession("ws1", "gone")).toBe(false);
    expect(mockJumpToSession).not.toHaveBeenCalled();
    expect(mockFocusPane).not.toHaveBeenCalled();
  });

  it("is a no-op when the workspace no longer exists", () => {
    expect(jumpAndFocusSession("ws-gone", "s1")).toBe(false);
    expect(mockJumpToSession).not.toHaveBeenCalled();
    expect(mockFocusPane).not.toHaveBeenCalled();
  });
});
