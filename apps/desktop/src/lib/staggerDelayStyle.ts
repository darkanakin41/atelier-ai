import type { CSSProperties } from "react";

export function staggerDelayStyle(index: number, ms: number, reducedMotion: boolean): CSSProperties | undefined {
  return reducedMotion ? undefined : { animationDelay: `${index * ms}ms` };
}
