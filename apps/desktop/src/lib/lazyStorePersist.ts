import type { LazyStore } from "@tauri-apps/plugin-store";

export async function getPersisted<T>(store: LazyStore, key: string, fallback: T): Promise<T> {
  return (await store.get<T>(key)) ?? fallback;
}

export async function setPersisted<T>(store: LazyStore, key: string, value: T): Promise<void> {
  await store.set(key, value);
  await store.save();
}
