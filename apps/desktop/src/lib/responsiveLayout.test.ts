import { describe, it, expect } from "vitest";
import {
  COLLAPSED_SIDEBAR_WIDTH,
  MIN_PANE_AREA_WIDTH,
  SIDEBAR_AUTO_COLLAPSE_BELOW,
  SIDEBAR_WIDTH_MIN,
  resolveResponsiveLayout,
  type ResponsiveLayoutInput,
} from "./responsiveLayout";

const base: ResponsiveLayoutInput = {
  containerWidth: 1280,
  sidebarWidth: 320,
  panelWidth: 320,
  sidebarCollapsed: false,
  panelCollapsed: false,
  sidebarPeek: false,
  panelPeek: false,
};

describe("resolveResponsiveLayout", () => {
  it("treats an unmeasured container as wide and honours preferences", () => {
    expect(resolveResponsiveLayout({ ...base, containerWidth: null })).toEqual({
      narrow: false,
      sidebarCollapsed: false,
      sidebarWidth: 320,
      panelFits: true,
      panelMode: "docked",
    });
  });

  it("keeps the persisted sidebar and panel collapse when wide", () => {
    const r = resolveResponsiveLayout({ ...base, sidebarCollapsed: true, panelCollapsed: true });
    expect(r.sidebarCollapsed).toBe(true);
    expect(r.sidebarWidth).toBe(COLLAPSED_SIDEBAR_WIDTH);
    expect(r.panelMode).toBe("hidden");
  });

  it("ignores peek overrides when wide", () => {
    const r = resolveResponsiveLayout({ ...base, sidebarCollapsed: true, sidebarPeek: true, panelCollapsed: true, panelPeek: true });
    expect(r.sidebarCollapsed).toBe(true);
    expect(r.panelMode).toBe("hidden");
  });

  it("auto-collapses the sidebar below the breakpoint even when the preference is expanded", () => {
    const r = resolveResponsiveLayout({ ...base, containerWidth: 800 });
    expect(r.narrow).toBe(true);
    expect(r.sidebarCollapsed).toBe(true);
    expect(r.sidebarWidth).toBe(COLLAPSED_SIDEBAR_WIDTH);
  });

  it("expands the sidebar when narrow only while peeking", () => {
    const r = resolveResponsiveLayout({ ...base, containerWidth: 800, sidebarCollapsed: true, sidebarPeek: true });
    expect(r.sidebarCollapsed).toBe(false);
  });

  it("caps a peeking sidebar so the pane area keeps its minimum width", () => {
    const r = resolveResponsiveLayout({ ...base, containerWidth: 800, sidebarWidth: 400, sidebarPeek: true });
    expect(r.sidebarWidth).toBe(800 - MIN_PANE_AREA_WIDTH);
  });

  it("never caps a peeking sidebar below its own minimum width", () => {
    const r = resolveResponsiveLayout({ ...base, containerWidth: 400, sidebarPeek: true });
    expect(r.sidebarWidth).toBe(SIDEBAR_WIDTH_MIN);
  });

  it("docks the panel when it fits beside the minimum pane area", () => {
    const r = resolveResponsiveLayout({ ...base, containerWidth: 880 });
    expect(r.panelFits).toBe(true);
    expect(r.panelMode).toBe("docked");
  });

  it("hides the panel when docking it would squeeze the panes", () => {
    const r = resolveResponsiveLayout({ ...base, containerWidth: 600 });
    expect(r.panelFits).toBe(false);
    expect(r.panelMode).toBe("hidden");
  });

  it("shows a panel that doesn't fit as an overlay while peeking, regardless of preference", () => {
    expect(resolveResponsiveLayout({ ...base, containerWidth: 600, panelPeek: true }).panelMode).toBe("overlay");
    expect(resolveResponsiveLayout({ ...base, containerWidth: 600, panelCollapsed: true, panelPeek: true }).panelMode).toBe("overlay");
  });

  it("accounts for an expanded sidebar when deciding whether the panel fits", () => {
    expect(resolveResponsiveLayout({ ...base, containerWidth: 1140 }).panelFits).toBe(true);
    expect(resolveResponsiveLayout({ ...base, containerWidth: 1130 }).panelFits).toBe(false);
  });
  it("collapses the sidebar strictly below the breakpoint", () => {
    expect(resolveResponsiveLayout({ ...base, containerWidth: SIDEBAR_AUTO_COLLAPSE_BELOW - 1 }).narrow).toBe(true);
    expect(resolveResponsiveLayout({ ...base, containerWidth: SIDEBAR_AUTO_COLLAPSE_BELOW }).narrow).toBe(false);
  });

  it("docks the panel when exactly the minimum pane area is left", () => {
    const fitsAt = COLLAPSED_SIDEBAR_WIDTH + base.panelWidth + MIN_PANE_AREA_WIDTH;
    expect(resolveResponsiveLayout({ ...base, containerWidth: fitsAt }).panelFits).toBe(true);
    expect(resolveResponsiveLayout({ ...base, containerWidth: fitsAt - 1 }).panelFits).toBe(false);
  });
});
