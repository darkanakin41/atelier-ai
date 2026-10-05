import { invoke } from "@tauri-apps/api/core";

// A list-returning command can resolve to null (e.g. a unit/None reply or a
// mocked IPC layer); every caller treats the result as an array, so coerce it
// here once instead of crashing the panel on `.length`.
export async function invokeList<T>(cmd: string, args?: Record<string, unknown>): Promise<T[]> {
  return (await invoke<T[] | null>(cmd, args)) ?? [];
}
