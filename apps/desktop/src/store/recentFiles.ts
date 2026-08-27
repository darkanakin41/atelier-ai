import { createKeyedBoundedListStore } from "@/lib/keyedBoundedListStore";

export type RecentFile = { name: string; path: string };

const MAX_PER_WORKSPACE = 8;

export const useRecentFiles = createKeyedBoundedListStore<RecentFile, "files", "add">({
  entriesField: "files",
  addMethod: "add",
  fileName: "recent-files.json",
  storageKey: "files",
  max: MAX_PER_WORKSPACE,
  dedupeKey: (f) => f.path,
});
