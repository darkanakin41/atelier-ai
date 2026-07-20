import { LazyStore } from "@tauri-apps/plugin-store";

// Shared across every store that persists to config.json (backend, machine,
// activityDigest, …) — one LazyStore per backing file, not one per consumer,
// since separate instances would each keep their own in-memory cache and could
// clobber each other's writes via concurrent save() calls.
export const configStore = new LazyStore("config.json");
