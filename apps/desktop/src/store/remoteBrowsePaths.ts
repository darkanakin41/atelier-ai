import { createKeyedBoundedListStore } from "@/lib/keyedBoundedListStore";

const MAX_PER_HOST = 5;

export const useRemoteBrowsePaths = createKeyedBoundedListStore<string, "paths", "record">({
  entriesField: "paths",
  addMethod: "record",
  fileName: "remote-browse-paths.json",
  storageKey: "paths",
  max: MAX_PER_HOST,
  dedupeKey: (path) => path,
});
