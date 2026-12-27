import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockUpdateLayout, mockGetState } = vi.hoisted(() => ({
  mockUpdateLayout: vi.fn(),
  mockGetState: vi.fn(),
}));

vi.mock("@/store/settings", () => ({
  useSettings: { getState: mockGetState },
}));

const { PANEL_REVEAL_EVENT, revealWorkspacePanelTab, takeReviewRequest } = await import("./workspacePanelTab");

beforeEach(() => {
  mockUpdateLayout.mockReset();
  mockGetState.mockReset();
  mockGetState.mockReturnValue({
    layout: {
      panelCollapsedByWorkspace: { "ws-other": true },
      panelActiveTabByWorkspace: { "ws-other": "diff" },
      panelActiveRootByWorkspace: { "ws-other": "/other" },
    },
    updateLayout: mockUpdateLayout,
  });
});

describe("revealWorkspacePanelTab", () => {
  it("un-collapses the panel and switches the workspace's active tab, without touching other workspaces", () => {
    revealWorkspacePanelTab("ws-1", "files");
    expect(mockUpdateLayout).toHaveBeenCalledWith({
      panelCollapsedByWorkspace: { "ws-other": true, "ws-1": false },
      panelActiveTabByWorkspace: { "ws-other": "diff", "ws-1": "files" },
    });
  });

  it("announces the reveal, so a panel that doesn't fit can open as an overlay", () => {
    const listener = vi.fn();
    window.addEventListener(PANEL_REVEAL_EVENT, listener);
    revealWorkspacePanelTab("ws-1", "files");
    window.removeEventListener(PANEL_REVEAL_EVENT, listener);
    expect(listener.mock.lastCall![0].detail).toEqual({ workspaceId: "ws-1", tab: "files" });
  });

  it("also scopes the panel's active root when a root is given", () => {
    revealWorkspacePanelTab("ws-1", "files", "/repo");
    expect(mockUpdateLayout).toHaveBeenCalledWith({
      panelCollapsedByWorkspace: { "ws-other": true, "ws-1": false },
      panelActiveTabByWorkspace: { "ws-other": "diff", "ws-1": "files" },
      panelActiveRootByWorkspace: { "ws-other": "/other", "ws-1": "/repo" },
    });
  });
});

describe("takeReviewRequest", () => {
  it("hands out a reveal of the changes once, to its own workspace, with whether the panel was hidden", () => {
    revealWorkspacePanelTab("ws-other", "diff");
    expect(takeReviewRequest("ws-1")).toBeNull();
    expect(takeReviewRequest("ws-other")).toEqual({ workspaceId: "ws-other", panelWasHidden: true });
    expect(takeReviewRequest("ws-other")).toBeNull();
  });

  it("knows a panel that was already open", () => {
    mockGetState.mockReturnValue({
      layout: { panelCollapsedByWorkspace: { "ws-1": false }, panelActiveTabByWorkspace: {}, panelActiveRootByWorkspace: {} },
      updateLayout: mockUpdateLayout,
    });
    revealWorkspacePanelTab("ws-1", "diff");
    expect(takeReviewRequest("ws-1")).toEqual({ workspaceId: "ws-1", panelWasHidden: false });
  });

  it("is not made by another tab", () => {
    revealWorkspacePanelTab("ws-1", "git");
    expect(takeReviewRequest("ws-1")).toBeNull();
  });
});
