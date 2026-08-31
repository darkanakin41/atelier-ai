import { ENV_KEY_PATTERN } from "@/lib/agents";

export type EnvRow = { key: string; value: string };

export function rowsFromEnv(env: Record<string, string> | undefined): EnvRow[] {
  return Object.entries(env ?? {}).map(([key, value]) => ({ key, value }));
}

export function envFromRows(rows: EnvRow[]): Record<string, string> {
  return Object.fromEntries(rows.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value]));
}

// A remote workspace injects env as shell `export` statements (see
// agents.ts's remoteEnvExports), which silently drops any key that isn't a
// valid POSIX shell identifier. Surfaced here so the editor can warn instead
// of the var just vanishing on next remote launch (issue #422 part 3).
export function invalidEnvKeys(rows: EnvRow[]): string[] {
  return rows.map((r) => r.key.trim()).filter((key) => key && !ENV_KEY_PATTERN.test(key));
}
