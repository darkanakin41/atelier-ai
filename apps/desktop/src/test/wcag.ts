// Independent WCAG contrast, deliberately not sharing the implementation under test.
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.replace("#", ""), 16);
    const [r, g, b2] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b2;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Mirrors index.css's `--card: color-mix(in srgb, var(--theme-bg) 94%, var(--theme-fg))`.
export function mix(a: string, b: string, weightA: number): string {
  const ch = (hex: string) => {
    const n = parseInt(hex.replace("#", ""), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const [ra, ga, ba] = ch(a);
  const [rb, gb, bb] = ch(b);
  const blend = (x: number, y: number) => Math.round(x * weightA + y * (1 - weightA));
  return (
    "#" +
    [blend(ra, rb), blend(ga, gb), blend(ba, bb)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  );
}
