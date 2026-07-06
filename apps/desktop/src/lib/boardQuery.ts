export function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function buildQuery(
  value: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...value, ...patch };
  for (const key of Object.keys(next)) {
    const v = next[key];
    if (v === "" || v === undefined || (Array.isArray(v) && v.length === 0)) delete next[key];
  }
  return next;
}

export function parseLabels(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export const boardFieldClass = "h-7 font-mono text-[10px]";
export const boardLabelClass = "font-mono text-[9px] uppercase tracking-[0.15em] text-muted-foreground/60";
