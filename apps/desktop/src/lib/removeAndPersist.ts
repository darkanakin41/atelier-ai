import type { LazyStore } from "@tauri-apps/plugin-store";
import { setPersisted } from "@/lib/lazyStorePersist";

export async function removeAndPersist<T>(
  store: LazyStore,
  key: string,
  removed: T | undefined,
  next: T[],
  getCurrent: () => T[],
  setState: (items: T[]) => void,
): Promise<void> {
  setState(next);
  try {
    await setPersisted(store, key, next);
  } catch (e) {
    // Restore into the current (not the pre-remove snapshot) state, in case
    // another action completed while this persist was in flight — and
    // re-sync the LazyStore's cache so a later save() from another action
    // can't silently flush this failed removal to disk.
    const restored = removed ? [...getCurrent(), removed] : getCurrent();
    setState(restored);
    await store.set(key, restored).catch(() => {});
    throw e;
  }
}
