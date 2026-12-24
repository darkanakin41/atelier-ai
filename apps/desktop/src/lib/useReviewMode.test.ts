import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: unknown) => unknown) => sel({ openRequest: 0, layouts: {} }),
}));

import { readPanelReviewPreference, writePanelReviewPreference } from "@/lib/panelWidth";
import { useReviewMode } from "@/lib/useReviewMode";
import { useSettings } from "@/store/settings";

// Covering the panes, Escape, focus and the way in and out are tested on WorkspacePanel.
describe("useReviewMode", () => {
  const panelWidth = () => useSettings.getState().layout.panelWidth;
  const renderReview = (panel: number) => {
    useSettings.setState({ layout: { ...useSettings.getState().layout, panelWidth: panel } });
    return renderHook(
      ({ activeTab, width }) =>
        useReviewMode({ workspaceId: "ws-1", activeTab, width, fullWindowReview: false, overlay: false }),
      { initialProps: { activeTab: "diff", width: panel } },
    );
  };

  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", { value: 1600, configurable: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true });
  });

  it("restores the width from before the review when the app was closed during one", () => {
    writePanelReviewPreference("ws-1", { reviewWidth: 700, restoreWidth: 430 });
    const { result } = renderReview(700);
    expect(result.current.reviewMode).toBe(true);
    act(() => result.current.toggleReview());
    expect(panelWidth()).toBe(430);
    expect(readPanelReviewPreference("ws-1").autoEnter).toBe(false);
  });

  it("opens the next review at the width that the last one was resized to", () => {
    const { result, rerender } = renderReview(430);
    rerender({ activeTab: "diff", width: 780 });
    act(() => void useSettings.getState().updateLayout({ panelWidth: 650 }));
    rerender({ activeTab: "diff", width: 650 });
    expect(readPanelReviewPreference("ws-1").reviewWidth).toBe(650);

    act(() => result.current.toggleReview());
    expect(panelWidth()).toBe(430);
    act(() => result.current.toggleReview());
    expect(panelWidth()).toBe(650);
  });

  it("remembers the width of a panel that is resized outside a review", () => {
    vi.useFakeTimers();
    const { rerender } = renderReview(430);
    rerender({ activeTab: "files", width: 500 });
    vi.advanceTimersByTime(250);
    expect(readPanelReviewPreference("ws-1").restoreWidth).toBe(500);
  });
});
