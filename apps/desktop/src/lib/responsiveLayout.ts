export const COLLAPSED_SIDEBAR_WIDTH = 48;
export const SIDEBAR_WIDTH_MIN = 140;
export const SIDEBAR_AUTO_COLLAPSE_BELOW = 900;
// Roughly the width at which a single agent pane still reaches Terminal's
// MIN_PANE_COLS (60) at the default font size, so it isn't watermarked.
export const MIN_PANE_AREA_WIDTH = 500;

export type PanelMode = "hidden" | "docked" | "overlay";

export interface ResponsiveLayoutInput {
  // null until the layout container has been measured — treated as "wide".
  containerWidth: number | null;
  sidebarWidth: number;
  panelWidth: number;
  // The user's persisted preferences.
  sidebarCollapsed: boolean;
  panelCollapsed: boolean;
  // Session-only overrides set by toggling while the layout is narrow; they
  // never touch the persisted preferences above.
  sidebarPeek: boolean;
  panelPeek: boolean;
}

export interface ResponsiveLayout {
  narrow: boolean;
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  // Whether the panel fits beside the panes without squeezing them below
  // MIN_PANE_AREA_WIDTH — when it doesn't, it can only be shown as an overlay.
  panelFits: boolean;
  panelMode: PanelMode;
}

export function resolveResponsiveLayout(input: ResponsiveLayoutInput): ResponsiveLayout {
  const width = input.containerWidth ?? Number.POSITIVE_INFINITY;
  const narrow = width < SIDEBAR_AUTO_COLLAPSE_BELOW;
  const sidebarCollapsed = narrow ? !input.sidebarPeek : input.sidebarCollapsed;
  const sidebarWidth = sidebarCollapsed
    ? COLLAPSED_SIDEBAR_WIDTH
    : Math.min(input.sidebarWidth, Math.max(SIDEBAR_WIDTH_MIN, width - MIN_PANE_AREA_WIDTH));
  const panelFits = width - sidebarWidth - input.panelWidth >= MIN_PANE_AREA_WIDTH;
  const panelMode: PanelMode = panelFits
    ? input.panelCollapsed ? "hidden" : "docked"
    : input.panelPeek ? "overlay" : "hidden";
  return { narrow, sidebarCollapsed, sidebarWidth, panelFits, panelMode };
}
