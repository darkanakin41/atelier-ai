import { DEFAULT_TERMINAL_FONT_SIZE } from "@/lib/terminalThemes";
import type { FontZoomAction } from "@/lib/terminalInput";

export const MIN_TERMINAL_FONT_SIZE = 10;
export const MAX_TERMINAL_FONT_SIZE = 20;

export function clampTerminalFontSize(size: number): number {
  return Math.min(MAX_TERMINAL_FONT_SIZE, Math.max(MIN_TERMINAL_FONT_SIZE, size));
}

export function zoomTerminalFontSize(current: number, action: FontZoomAction): number {
  if (action === "reset") return DEFAULT_TERMINAL_FONT_SIZE;
  return clampTerminalFontSize(current + (action === "in" ? 1 : -1));
}

export const DEFAULT_TERMINAL_SCROLLBACK = 10_000;
export const TERMINAL_SCROLLBACK_OPTIONS = [1_000, 5_000, 10_000, 25_000, 50_000, 100_000];
