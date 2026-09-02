import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockUpdateLayout, mockGetState } = vi.hoisted(() => ({
  mockUpdateLayout: vi.fn(),
  mockGetState: vi.fn(),
}));

vi.mock("@/store/settings", () => ({
  useSettings: { getState: mockGetState },
}));

const { revealWorkspacePanelTab } = await import("./workspacePanelTab");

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

  it("also scopes the panel's active root when a root is given", () => {
    revealWorkspacePanelTab("ws-1", "files", "/repo");
    expect(mockUpdateLayout).toHaveBeenCalledWith({
      panelCollapsedByWorkspace: { "ws-other": true, "ws-1": false },
      panelActiveTabByWorkspace: { "ws-other": "diff", "ws-1": "files" },
      panelActiveRootByWorkspace: { "ws-other": "/other", "ws-1": "/repo" },
    });
  });
});
