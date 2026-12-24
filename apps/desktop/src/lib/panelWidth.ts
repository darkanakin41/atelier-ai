import {
  COLLAPSED_SIDEBAR_WIDTH,
  MIN_PANE_AREA_WIDTH,
  SIDEBAR_AUTO_COLLAPSE_BELOW,
  SIDEBAR_WIDTH_MIN,
} from "./responsiveLayout";

export const PANEL_WIDTH_MIN = 220;
export const PANEL_WIDTH_DEFAULT = 430;
export const REVIEW_WIDTH_RATIO = 0.5;
export const REVIEW_WIDTH_MIN = 520;

export function getPanelWidthMax(windowWidth: number = window.innerWidth): number {
  return Math.floor(windowWidth / 2);
}

export function clampPanelWidth(width: number, max: number = getPanelWidthMax()): number {
  return Math.min(max, Math.max(PANEL_WIDTH_MIN, Math.round(width)));
}

export function getReviewPanelWidth(
  windowWidth: number = window.innerWidth,
  max: number = getPanelWidthMax(windowWidth),
): number {
  return clampPanelWidth(Math.max(REVIEW_WIDTH_MIN, windowWidth * REVIEW_WIDTH_RATIO), max);
}

/** The width a review beside the panes opens at: never less than the panel already has. */
export function getReviewEntryWidth(current: number, saved: number | null, windowWidth: number, max: number): number {
  return Math.max(current, clampPanelWidth(saved ?? getReviewPanelWidth(windowWidth, max), max));
}

export function getReviewPanelMax(
  windowWidth: number,
  sidebarWidth: number,
  sidebarCollapsed: boolean,
): number {
  const collapsed = sidebarCollapsed || windowWidth < SIDEBAR_AUTO_COLLAPSE_BELOW;
  const sidebar = collapsed
    ? COLLAPSED_SIDEBAR_WIDTH
    : Math.min(sidebarWidth, Math.max(SIDEBAR_WIDTH_MIN, windowWidth - MIN_PANE_AREA_WIDTH));
  const available = windowWidth - sidebar - MIN_PANE_AREA_WIDTH;
  return Math.max(PANEL_WIDTH_MIN, Math.min(getPanelWidthMax(windowWidth), available));
}

export type PanelReviewPreference = {
  autoEnter: boolean;
  reviewWidth: number | null;
  restoreWidth: number | null;
};

const REVIEW_PREFERENCE_KEY = "atelier.panelReview.v1";

const DEFAULT_REVIEW_PREFERENCE: PanelReviewPreference = {
  autoEnter: true,
  reviewWidth: null,
  restoreWidth: null,
};

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  return typeof localStorage === "undefined" ? null : localStorage;
}

function readAll(storage: StorageLike | null): Record<string, Partial<PanelReviewPreference>> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(REVIEW_PREFERENCE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, Partial<PanelReviewPreference>>) : {};
  } catch {
    return {};
  }
}

export function readPanelReviewPreference(
  workspaceId: string,
  storage?: StorageLike | null,
): PanelReviewPreference {
  const entry = readAll(resolveStorage(storage))[workspaceId];
  if (!entry || typeof entry !== "object") return DEFAULT_REVIEW_PREFERENCE;
  return {
    autoEnter: typeof entry.autoEnter === "boolean" ? entry.autoEnter : true,
    reviewWidth: typeof entry.reviewWidth === "number" ? entry.reviewWidth : null,
    restoreWidth: typeof entry.restoreWidth === "number" ? entry.restoreWidth : null,
  };
}

export function writePanelReviewPreference(
  workspaceId: string,
  patch: Partial<PanelReviewPreference>,
  storage?: StorageLike | null,
): void {
  const resolved = resolveStorage(storage);
  if (!resolved) return;
  try {
    const all = readAll(resolved);
    all[workspaceId] = { ...all[workspaceId], ...patch };
    resolved.setItem(REVIEW_PREFERENCE_KEY, JSON.stringify(all));
  } catch {
    // A failing localStorage write (private mode, quota) only loses the
    // preference — the in-memory review mode still works for this session.
  }
}
