export const COLLAPSED_SIDEBAR_WIDTH = 48;
export const SIDEBAR_WIDTH_MIN = 140;
export const SIDEBAR_AUTO_COLLAPSE_BELOW = 900;
// Roughly the width at which a single agent pane still reaches Terminal's
// MIN_PANE_COLS (60) at the default font size, so it isn't watermarked.
export const MIN_PANE_AREA_WIDTH = 500;
// Below this, a review beside the panes leaves too few columns for the code.
export const REVIEW_FULL_WINDOW_BELOW = 1500;
// In pixels, unlike a Tailwind size, which would follow the UI scale and no
// longer match the width that resolveFullWindowReview counts for a handle.
export const RESIZE_HANDLE_WIDTH = 12;

type PanelMode = "hidden" | "docked" | "overlay";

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

interface ResponsiveLayout {
  narrow: boolean;
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  // Whether the panel fits beside the panes without squeezing them below
  // MIN_PANE_AREA_WIDTH — when it doesn't, it can only be shown as an overlay.
  panelFits: boolean;
  panelMode: PanelMode;
}

function sidebarWidthFor(collapsed: boolean, preferred: number, width: number): number {
  if (collapsed) return COLLAPSED_SIDEBAR_WIDTH;
  return Math.min(preferred, Math.max(SIDEBAR_WIDTH_MIN, width - MIN_PANE_AREA_WIDTH));
}

export function resolveResponsiveLayout(input: ResponsiveLayoutInput): ResponsiveLayout {
  const width = input.containerWidth ?? Number.POSITIVE_INFINITY;
  const narrow = width < SIDEBAR_AUTO_COLLAPSE_BELOW;
  const sidebarCollapsed = narrow ? !input.sidebarPeek : input.sidebarCollapsed;
  const sidebarWidth = sidebarWidthFor(sidebarCollapsed, input.sidebarWidth, width);
  const panelFits = width - sidebarWidth - input.panelWidth >= MIN_PANE_AREA_WIDTH;
  const panelMode: PanelMode = panelFits
    ? input.panelCollapsed ? "hidden" : "docked"
    : input.panelPeek ? "overlay" : "hidden";
  return { narrow, sidebarCollapsed, sidebarWidth, panelFits, panelMode };
}

/**
 * `layout` while a review covers the panes: the sidebar is its rail, which can be
 * peeked as in a narrow window. The covered panes keep `paneAreaWidth`, the width
 * they get back afterwards, so no terminal is resized by a review.
 */
export function resolveFullWindowReview(
  input: ResponsiveLayoutInput & { containerWidth: number },
  layout: ResponsiveLayout,
  hidesPanel: boolean,
): ResponsiveLayout & { paneAreaWidth: number } {
  const sidebarCollapsed = !input.sidebarPeek;
  const panelDocks = layout.panelMode === "docked" && !hidesPanel;
  return {
    ...layout,
    narrow: true,
    sidebarCollapsed,
    sidebarWidth: sidebarWidthFor(sidebarCollapsed, input.sidebarWidth, input.containerWidth),
    // A window that changes size during a review must not take the review away.
    panelMode: layout.panelMode === "hidden" && (!input.panelCollapsed || input.panelPeek) ? "docked" : layout.panelMode,
    paneAreaWidth:
      input.containerWidth -
      layout.sidebarWidth -
      (layout.sidebarCollapsed ? 0 : RESIZE_HANDLE_WIDTH) -
      (panelDocks ? input.panelWidth + RESIZE_HANDLE_WIDTH : 0),
  };
}
