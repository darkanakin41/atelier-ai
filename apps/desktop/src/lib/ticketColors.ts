import type { CSSProperties } from "react";
import { quantizeHue } from "@/lib/quantizeHue";

// FNV-1a hash → a stable hue, so a given label always gets the same chip color.
function hueOf(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return quantizeHue(hash);
}

// OKLCH, not HSL: perceptual lightness is uniform across hue at a fixed L, so
// legibility no longer swings 2x by hue the way it did at fixed HSL lightness
// (#392).
const chip = (hue: number): CSSProperties => ({
  backgroundColor: `oklch(0.45 0.11 ${hue}deg / 0.18)`,
  color: `oklch(0.85 0.10 ${hue}deg)`,
});

// Deterministic per-name label color (not the real tracker label color).
export function labelColor(name: string): CSSProperties {
  return chip(hueOf(name));
}
