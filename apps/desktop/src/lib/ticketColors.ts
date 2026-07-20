import type { CSSProperties } from "react";

// FNV-1a hash → a stable hue, so a given label always gets the same chip color.
function hueOf(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % 360;
}

const chip = (hue: number): CSSProperties => ({
  backgroundColor: `hsl(${hue} 50% 50% / 0.18)`,
  color: `hsl(${hue} 70% 75%)`,
});

// Deterministic per-name label color (not the real GitLab label color).
export function labelColor(name: string): CSSProperties {
  return chip(hueOf(name));
}
