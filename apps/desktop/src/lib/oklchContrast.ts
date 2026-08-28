// OKLCH -> linear sRGB -> WCAG contrast ratio. Shared by index.css's authored-
// token contrast tests and anything that needs to verify a generated OKLCH
// color (e.g. a hash-derived hue) actually clears a contrast target, since
// OKLCH's perceptual uniformity is the whole reason those colors are
// generated in this space rather than HSL (#392).
export function oklchToLinear(css: string): [number, number, number] {
  const m = /oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(css);
  if (!m) throw new Error(`unparsed oklch: ${css}`);
  const [L, C, H] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s,
  ];
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));

export function luminance(css: string): number {
  const [r, g, b] = oklchToLinear(css).map(clamp);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
