import type { LazyStore } from "@tauri-apps/plugin-store";
import { setPersisted } from "@/lib/lazyStorePersist";

export async function addAndPersist<T>(
  store: LazyStore,
  key: string,
  added: T,
  getCurrent: () => T[],
  setState: (items: T[]) => void,
): Promise<void> {
  const next = [...getCurrent(), added];
  setState(next);
  try {
    await setPersisted(store, key, next);
  } catch (e) {
    // Drop the item from the current state (another action may have landed
    // meanwhile) and re-sync the LazyStore cache, so a retry can't leave a
    // duplicate and a later save() can't flush the failed add to disk.
    const restored = getCurrent().filter((item) => item !== added);
    setState(restored);
    await store.set(key, restored).catch(() => {});
    throw e;
  }
}
