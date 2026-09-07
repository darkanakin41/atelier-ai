import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useWorkspaceScopedLayoutField } from "@/lib/useWorkspaceScopedLayoutField";
import { useSettings } from "@/store/settings";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

describe("useWorkspaceScopedLayoutField", () => {
  beforeEach(() => {
    useSettings.setState({
      layout: {
        sidebarWidth: 320,
        panelWidth: 320,
        sidebarCollapsed: false,
        collapsedSidebarGroups: [],
        mainView: { kind: "workspace" },
        panelCollapsedByWorkspace: {},
        panelActiveTabByWorkspace: {},
        panelActiveRootByWorkspace: {},
        gitPanelSectionsCollapsedByWorkspace: {},
        recentFilesCollapsed: false,
        lastSettingsTab: "general",
      },
    });
  });

  it("returns the default value when the workspace has no stored entry", () => {
    const { result } = renderHook(() =>
      useWorkspaceScopedLayoutField("panelCollapsedByWorkspace", "ws-1", true),
    );
    expect(result.current[0]).toBe(true);
  });

  it("returns the default value when workspaceId is undefined", () => {
    const { result } = renderHook(() =>
      useWorkspaceScopedLayoutField("panelCollapsedByWorkspace", undefined, true),
    );
    expect(result.current[0]).toBe(true);
  });

  it("sets a plain value scoped to the given workspace", () => {
    const { result } = renderHook(() =>
      useWorkspaceScopedLayoutField("panelCollapsedByWorkspace", "ws-1", true),
    );
    act(() => result.current[1](false));
    expect(result.current[0]).toBe(false);
    expect(useSettings.getState().layout.panelCollapsedByWorkspace).toEqual({ "ws-1": false });
  });

  it("sets a value via a functional updater reading the current value", () => {
    const { result } = renderHook(() =>
      useWorkspaceScopedLayoutField("panelCollapsedByWorkspace", "ws-1", true),
    );
    act(() => result.current[1]((prev) => !prev));
    expect(result.current[0]).toBe(false);
  });

  it("does not leak one workspace's value into another", () => {
    useSettings.setState({
      layout: { ...useSettings.getState().layout, panelCollapsedByWorkspace: { "ws-1": false } },
    });
    const { result: ws1 } = renderHook(() =>
      useWorkspaceScopedLayoutField("panelCollapsedByWorkspace", "ws-1", true),
    );
    const { result: ws2 } = renderHook(() =>
      useWorkspaceScopedLayoutField("panelCollapsedByWorkspace", "ws-2", true),
    );
    expect(ws1.current[0]).toBe(false);
    expect(ws2.current[0]).toBe(true);
  });

  it("is a no-op when setting a value with no workspaceId", () => {
    const { result } = renderHook(() =>
      useWorkspaceScopedLayoutField("panelCollapsedByWorkspace", undefined, true),
    );
    act(() => result.current[1](false));
    expect(useSettings.getState().layout.panelCollapsedByWorkspace).toEqual({});
  });

  it("works with the string-valued panelActiveTabByWorkspace field", () => {
    const { result } = renderHook(() =>
      useWorkspaceScopedLayoutField("panelActiveTabByWorkspace", "ws-1", "tools"),
    );
    expect(result.current[0]).toBe("tools");
    act(() => result.current[1]("files"));
    expect(result.current[0]).toBe("files");
    expect(useSettings.getState().layout.panelActiveTabByWorkspace).toEqual({ "ws-1": "files" });
  });
});
