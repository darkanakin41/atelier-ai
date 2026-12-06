export const MIN_UI_SCALE = 85;
export const MAX_UI_SCALE = 150;
export const DEFAULT_UI_SCALE = 100;

const BASE_ROOT_FONT_SIZE = 16;

export function clampUiScale(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_UI_SCALE;
  return Math.min(MAX_UI_SCALE, Math.max(MIN_UI_SCALE, value));
}

export function uiScaleToRootFontSize(scale: number): number {
  return (BASE_ROOT_FONT_SIZE * clampUiScale(scale)) / 100;
}

/** Applies the persisted UI scale by setting the rem-relative root font size. */
export function applyUiScale(scale: number, root: HTMLElement = document.documentElement): void {
  root.style.fontSize = `${uiScaleToRootFontSize(scale)}px`;
}
